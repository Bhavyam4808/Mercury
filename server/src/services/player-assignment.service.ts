import { withTransaction, type DbClient } from "../config/db.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { getAuthoritativeServerTime } from "../utils/time.js";
import { settleWinningBid } from "./wallet.service.js";
import { writeAuditLog } from "../repositories/auditRepository.js";
import {
  lockAuctionById,
  recordAuctionActivity,
  type AuctionRow,
} from "../repositories/auctionRepository.js";
import { getAuctionEventPublisher } from "../realtime/event-publisher.js";

export interface FinalizePlayerResult {
  auction: AuctionRow;
  outcome: "SOLD" | "UNSOLD" | "NO_OP";
  winnerId: string | null;
  winnerName: string | null;
  finalPriceKp: number | null;
  changed: boolean;
}

/**
 * Executes player finalization inside an existing transaction where the caller
 * may have already claimed the auction row via `FOR UPDATE SKIP LOCKED`.
 */
export async function finalizeAuctionPlayerInTx(
  tx: DbClient,
  auctionId: string,
  options?: { onlyIfExpired?: boolean; actorId?: string | null }
): Promise<FinalizePlayerResult> {
  const onlyIfExpired = options?.onlyIfExpired ?? false;
  const actorId = options?.actorId ?? null;

  const auction = await lockAuctionById(tx, auctionId);
  if (!auction) {
    throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
  }

  if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
    return {
      auction,
      outcome: "NO_OP",
      winnerId: auction.winner_id,
      winnerName: null,
      finalPriceKp: auction.final_price,
      changed: false,
    };
  }

  const dbNow = await getAuthoritativeServerTime(tx);
  if (onlyIfExpired) {
    if (auction.status !== "LIVE" || !auction.ends_at || dbNow < new Date(auction.ends_at)) {
      return {
        auction,
        outcome: "NO_OP",
        winnerId: null,
        winnerName: null,
        finalPriceKp: null,
        changed: false,
      };
    }
  }

  const partRes = await tx.query<{
    id: string;
    auction_status: string;
    owner_id: string | null;
  }>(
    "SELECT id, auction_status, owner_id FROM participant_profiles WHERE id = $1 FOR UPDATE",
    [auction.participant_id]
  );
  const participant = partRes.rows[0];
  if (!participant) {
    throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
  }

  if (auction.current_bidder_id && auction.current_bid > 0) {
    if (participant.auction_status === "SOLD" && participant.owner_id) {
      throw new AppError(
        "Player is already sold and assigned to a team",
        409,
        ERROR_CODES.CONFLICT
      );
    }

    const winnerRes = await tx.query<{ name: string }>(
      "SELECT name FROM users WHERE id = $1",
      [auction.current_bidder_id]
    );
    const winnerName = winnerRes.rows[0]?.name ?? "Team";

    await settleWinningBid({
      tx,
      winnerId: auction.current_bidder_id,
      finalPrice: auction.current_bid,
      participantId: auction.participant_id,
      auctionId: auction.id,
      actorId: actorId ?? auction.current_bidder_id,
    });

    await tx.query(
      `UPDATE participant_profiles
       SET auction_status = 'SOLD', owner_id = $1, acquired_price = $2, updated_at = NOW()
       WHERE id = $3`,
      [auction.current_bidder_id, auction.current_bid, auction.participant_id]
    );

    const updated = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'COMPLETED', winner_id = $1, final_price = $2, paused_remaining_ms = NULL, updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [auction.current_bidder_id, auction.current_bid, auction.id]
    );

    return {
      auction: updated.rows[0],
      outcome: "SOLD",
      winnerId: auction.current_bidder_id,
      winnerName,
      finalPriceKp: auction.current_bid,
      changed: true,
    };
  }

  // No valid bid: mark UNSOLD, 0 KP deducted, no owner assigned
  await tx.query(
    `UPDATE participant_profiles
     SET auction_status = 'UNSOLD', owner_id = NULL, acquired_price = 0, updated_at = NOW()
     WHERE id = $1`,
    [auction.participant_id]
  );

  const updated = await tx.query<AuctionRow>(
    `UPDATE auctions
     SET status = 'COMPLETED', winner_id = NULL, final_price = NULL, paused_remaining_ms = NULL, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [auction.id]
  );

  return {
    auction: updated.rows[0],
    outcome: "UNSOLD",
    winnerId: null,
    winnerName: null,
    finalPriceKp: 0,
    changed: true,
  };
}

export async function publishFinalizationEffects(
  result: FinalizePlayerResult,
  actorId: string | null
): Promise<void> {
  if (!result.changed) return;

  const finalAuction = result.auction;
  await writeAuditLog({
    action: "AUCTION_CLOSED",
    actorId,
    entityType: "Auction",
    entityId: finalAuction.id,
    newValue: {
      outcome: result.outcome,
      winnerId: finalAuction.winner_id,
      finalPriceKp: finalAuction.final_price,
    },
  });

  await recordAuctionActivity({
    auctionId: finalAuction.id,
    activityType: result.outcome === "SOLD" ? "PLAYER_SOLD" : "PLAYER_UNSOLD",
    message:
      result.outcome === "SOLD"
        ? `Player sold to ${result.winnerName} for ${finalAuction.final_price} KP`
        : "Player marked UNSOLD (no bids)",
    actorId,
    playerId: finalAuction.participant_id,
    teamId: finalAuction.winner_id,
  });

  const publisher = getAuctionEventPublisher();
  const nowIso = new Date().toISOString();

  // Master-spec v1 room events
  if (result.outcome === "SOLD") {
    publisher.publishToAuction?.(finalAuction.id, "auction:player_sold", {
      player_id: finalAuction.participant_id,
      player_name: result.winnerName ?? "Player",
      winning_team_id: finalAuction.winner_id,
      winning_team_name: result.winnerName,
      final_price_kp: finalAuction.final_price,
      winning_bid_id: null,
    });
  } else {
    publisher.publishToAuction?.(finalAuction.id, "auction:player_unsold", {
      player_id: finalAuction.participant_id,
      player_name: "Player",
    });
  }
  publisher.publishToAuction?.(finalAuction.id, "auction:activity", {
    activity_id: finalAuction.id,
    activity_type: result.outcome === "SOLD" ? "PLAYER_SOLD" : "PLAYER_UNSOLD",
    message:
      result.outcome === "SOLD"
        ? `Player sold to ${result.winnerName} for ${finalAuction.final_price} KP`
        : "Player marked UNSOLD (no bids)",
    metadata: {
      player_id: finalAuction.participant_id,
      winning_team_id: finalAuction.winner_id,
      final_price_kp: finalAuction.final_price,
    },
    created_at: nowIso,
  });

  // @deprecated Legacy events preserved for existing client compatibility
  publisher.publish("auction:closed", {
    auctionId: finalAuction.id,
    participantId: finalAuction.participant_id,
    status: finalAuction.status,
    winnerId: finalAuction.winner_id,
    winnerName: result.winnerName,
    finalPrice: finalAuction.final_price,
  });
  publisher.publish("activity:event", {
    type: result.outcome === "SOLD" ? "PARTICIPANT_ACQUIRED" : "AUCTION_ENDED",
    message:
      result.outcome === "SOLD"
        ? `Acquired by ${result.winnerName} for ${finalAuction.final_price} KP`
        : "Auction ended with no bids (UNSOLD)",
    auctionId: finalAuction.id,
    timestamp: new Date().toISOString(),
  });
  if (finalAuction.winner_id) {
    publisher.publish("wallet:update", { ownerId: finalAuction.winner_id });
  }
  publisher.publish("leaderboard:update", {});
}

export async function finalizeAuctionPlayer(
  auctionId: string,
  actorId: string | null,
  options?: { onlyIfExpired?: boolean }
): Promise<FinalizePlayerResult> {
  const txResult = await withTransaction((tx) =>
    finalizeAuctionPlayerInTx(tx, auctionId, {
      onlyIfExpired: options?.onlyIfExpired,
      actorId,
    })
  );
  await publishFinalizationEffects(txResult, actorId);
  return txResult;
}
