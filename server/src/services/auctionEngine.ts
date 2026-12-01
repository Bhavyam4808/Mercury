import { query, withTransaction, type DbClient } from "../config/db.js";
import { AppError } from "../middleware/error.js";
import { getEventSettings, recordAudit } from "./settingsService.js";
import { reserveBidEscrow, settleWinningBid } from "./walletService.js";
import { emitAuctionEvent } from "../socket.js";

export type AuctionActivityType =
  | "AUCTION_STARTED"
  | "PLAYER_PRESENTED"
  | "BID_PLACED"
  | "BID_COUNTDOWN"
  | "PLAYER_SOLD"
  | "PLAYER_UNSOLD"
  | "AUCTION_PAUSED"
  | "AUCTION_RESUMED"
  | "AUCTION_CANCELLED"
  | "AUCTION_COMPLETED";

export async function recordAuctionActivity(
  params: {
    auctionId?: string | null;
    participantId?: string | null;
    ownerId?: string | null;
    activityType: AuctionActivityType;
    message: string;
    metadata?: Record<string, unknown>;
  },
  client?: DbClient
): Promise<void> {
  const exec = client ?? { query };
  await exec.query(
    `INSERT INTO auction_activity (auction_id, participant_id, owner_id, activity_type, message, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      params.auctionId ?? null,
      params.participantId ?? null,
      params.ownerId ?? null,
      params.activityType,
      params.message,
      JSON.stringify(params.metadata ?? {}),
    ]
  );
}

const countdownEmitted = new Map<string, string>();

export interface AuctionRow {
  id: string;
  participant_id: string;
  status: "CREATED" | "SCHEDULED" | "LIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";
  starting_bid: number;
  current_bid: number;
  current_bidder_id: string | null;
  minimum_increment: number;
  duration_seconds: number;
  started_at: string | null;
  ends_at: string | null;
  paused_remaining_ms: number | null;
  winner_id: string | null;
  final_price: number | null;
  queue_order: number;
}

export interface BidRow {
  id: string;
  auction_id: string;
  participant_id: string;
  owner_id: string;
  amount: number;
  bid_sequence: number;
  timestamp: string;
  status: string;
  idempotency_key: string;
}

export async function placeBid(params: {
  auctionId: string;
  ownerId: string;
  amount: number;
  idempotencyKey: string;
}) {
  const { auctionId, ownerId, amount, idempotencyKey } = params;
  if (!idempotencyKey || idempotencyKey.trim().length < 4) {
    throw new AppError("Valid idempotencyKey is required", 400);
  }

  const settings = await getEventSettings();
  if (!settings.auctionEnabled) {
    throw new AppError("Auctions are currently disabled by admin", 403);
  }

  const txResult = await withTransaction(async (tx) => {
    const auctionRes = await tx.query<AuctionRow>(
      "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
      [auctionId]
    );
    const auction = auctionRes.rows[0];
    if (!auction) throw new AppError("Auction not found", 404);

    const existingRes = await tx.query<BidRow>(
      "SELECT * FROM bids WHERE auction_id = $1 AND owner_id = $2 AND idempotency_key = $3",
      [auctionId, ownerId, idempotencyKey]
    );
    if (existingRes.rows[0]) {
      return {
        auction,
        bid: existingRes.rows[0],
        previousBidderId: null as string | null,
        deduplicated: true,
      };
    }

    if (auction.status !== "LIVE") {
      throw new AppError(`Auction is ${auction.status}, bidding is closed`, 400);
    }

    const now = new Date();
    if (!auction.ends_at || now >= new Date(auction.ends_at)) {
      throw new AppError("Auction deadline has expired", 400);
    }

    const partRes = await tx.query<{ auction_status: string }>(
      "SELECT auction_status FROM participant_profiles WHERE id = $1",
      [auction.participant_id]
    );
    const participant = partRes.rows[0];
    if (!participant || participant.auction_status === "SOLD" || participant.auction_status === "WITHDRAWN") {
      throw new AppError("Participant is not eligible for bidding", 400);
    }

    const walletRes = await tx.query<{ acquired_count: number }>(
      "SELECT acquired_count FROM owner_wallets WHERE owner_id = $1 FOR UPDATE",
      [ownerId]
    );
    const wallet = walletRes.rows[0];
    if (!wallet) {
      throw new AppError("Owner wallet not found", 404);
    }

    const activeLeadRes = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM auctions WHERE status IN ('LIVE', 'PAUSED') AND current_bidder_id = $1 AND id <> $2",
      [ownerId, auction.id]
    );
    const committedRosterCount = wallet.acquired_count + Number(activeLeadRes.rows[0]?.count ?? 0);
    if (committedRosterCount >= settings.maxParticipantsPerOwner) {
      throw new AppError(
        `Team limit reached (${settings.maxParticipantsPerOwner} participants per owner)`,
        400
      );
    }

    const minRequired =
      auction.current_bidder_id === null
        ? auction.starting_bid
        : auction.current_bid + auction.minimum_increment;

    if (amount < minRequired) {
      throw new AppError(`Bid must be at least ${minRequired} KP`, 400);
    }

    const previousBidderId = auction.current_bidder_id;
    const previousBidAmount = auction.current_bid;

    if (previousBidderId) {
      await tx.query(
        "UPDATE bids SET status = 'OUTBID' WHERE auction_id = $1 AND status = 'ACCEPTED'",
        [auction.id]
      );
    }

    const seqRes = await tx.query<{ next_seq: number }>(
      "SELECT (COALESCE(MAX(bid_sequence), 0) + 1)::int AS next_seq FROM bids WHERE auction_id = $1",
      [auction.id]
    );
    const bidSequence = seqRes.rows[0].next_seq;

    const bidRes = await tx.query<BidRow>(
      `INSERT INTO bids (auction_id, participant_id, owner_id, amount, bid_sequence, status, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', $6)
       RETURNING *`,
      [auction.id, auction.participant_id, ownerId, amount, bidSequence, idempotencyKey]
    );
    const bid = bidRes.rows[0];

    await reserveBidEscrow({
      tx,
      ownerId,
      bidAmount: amount,
      previousBidderId,
      previousBidAmount,
      participantId: auction.participant_id,
      auctionId: auction.id,
      bidId: bid.id,
    });

    const resetSeconds =
      auction.duration_seconds > 0 ? auction.duration_seconds : settings.auctionDurationSeconds;
    const nextEndsAt = new Date(Date.now() + resetSeconds * 1000);

    const updatedAuctionRes = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET current_bid = $1, current_bidder_id = $2, ends_at = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [amount, ownerId, nextEndsAt.toISOString(), auction.id]
    );

    await recordAuctionActivity(
      {
        auctionId: auction.id,
        participantId: auction.participant_id,
        ownerId,
        activityType: "BID_PLACED",
        message: `Bid #${bidSequence}: ${amount} KP`,
        metadata: { bidId: bid.id, bidSequence, amount, endsAt: nextEndsAt.toISOString() },
      },
      tx
    );

    return {
      auction: updatedAuctionRes.rows[0],
      bid,
      previousBidderId,
      deduplicated: false,
    };
  });

  if (txResult.deduplicated) {
    return { auction: txResult.auction, bid: txResult.bid, deduplicated: true };
  }

  countdownEmitted.delete(txResult.auction.id);

  const { rows: bidderRows } = await query<{ name: string; owner_number: number | null }>(
    "SELECT name, owner_number FROM users WHERE id = $1",
    [ownerId]
  );
  const bidder = bidderRows[0];

  emitAuctionEvent("auction:bid", {
    auctionId: txResult.auction.id,
    participantId: txResult.auction.participant_id,
    currentBid: txResult.auction.current_bid,
    currentBidderId: ownerId,
    currentBidderName: bidder?.name ?? "Owner",
    currentBidderNumber: bidder?.owner_number ?? null,
    endsAt: txResult.auction.ends_at,
    bid: {
      id: txResult.bid.id,
      bidSequence: txResult.bid.bid_sequence,
      amount: txResult.bid.amount,
      ownerId,
      ownerName: bidder?.name ?? "Owner",
      ownerNumber: bidder?.owner_number ?? null,
      timestamp: txResult.bid.timestamp,
    },
  });

  emitAuctionEvent("activity:event", {
    type: "BID_PLACED",
    message: `${bidder?.name ?? "Owner"} bid ${amount} KP`,
    auctionId: txResult.auction.id,
    timestamp: new Date().toISOString(),
  });

  if (txResult.previousBidderId && txResult.previousBidderId !== ownerId) {
    emitAuctionEvent("wallet:update", { ownerId: txResult.previousBidderId });
  }
  emitAuctionEvent("wallet:update", { ownerId });
  emitAuctionEvent("leaderboard:update", {});

  return { auction: txResult.auction, bid: txResult.bid, deduplicated: false };
}

export async function closeAuction(auctionId: string, actorId: string | null) {
  const txResult = await withTransaction(async (tx) => {
    const auctionRes = await tx.query<AuctionRow>(
      "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
      [auctionId]
    );
    const auction = auctionRes.rows[0];
    if (!auction) throw new AppError("Auction not found", 404);
    if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
      return { auction, soldToName: null as string | null };
    }

    let soldToName: string | null = null;
    if (auction.current_bidder_id && auction.current_bid > 0) {
      const winnerRes = await tx.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [
        auction.current_bidder_id,
      ]);
      soldToName = winnerRes.rows[0]?.name ?? "Owner";

      await settleWinningBid({
        tx,
        winnerId: auction.current_bidder_id,
        finalPrice: auction.current_bid,
        participantId: auction.participant_id,
        auctionId: auction.id,
        actorId: actorId ?? auction.current_bidder_id,
      });

      await tx.query(
        "UPDATE bids SET status = 'WON' WHERE auction_id = $1 AND owner_id = $2 AND status = 'ACCEPTED'",
        [auction.id, auction.current_bidder_id]
      );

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

      await recordAuctionActivity(
        {
          auctionId: auction.id,
          participantId: auction.participant_id,
          ownerId: auction.current_bidder_id,
          activityType: "PLAYER_SOLD",
          message: `Sold to ${soldToName} for ${auction.current_bid} KP`,
          metadata: { finalPrice: auction.current_bid, winnerId: auction.current_bidder_id },
        },
        tx
      );
      return { auction: updated.rows[0], soldToName };
    }

    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'UNSOLD', updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );
    const updated = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'COMPLETED', final_price = 0, paused_remaining_ms = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [auction.id]
    );
    await recordAuctionActivity(
      {
        auctionId: auction.id,
        participantId: auction.participant_id,
        ownerId: null,
        activityType: "PLAYER_UNSOLD",
        message: "Auction ended with no bids (UNSOLD)",
        metadata: { finalPrice: 0 },
      },
      tx
    );
    return { auction: updated.rows[0], soldToName: null };
  });

  countdownEmitted.delete(txResult.auction.id);

  const finalAuction = txResult.auction;
  await recordAudit("AUCTION_CLOSED", actorId, "Auction", finalAuction.id, {
    winnerId: finalAuction.winner_id,
    finalPrice: finalAuction.final_price,
  });

  emitAuctionEvent("auction:closed", {
    auctionId: finalAuction.id,
    participantId: finalAuction.participant_id,
    status: finalAuction.status,
    winnerId: finalAuction.winner_id,
    winnerName: txResult.soldToName,
    finalPrice: finalAuction.final_price,
  });
  emitAuctionEvent("activity:event", {
    type: finalAuction.winner_id ? "PARTICIPANT_ACQUIRED" : "AUCTION_ENDED",
    message: finalAuction.winner_id
      ? `Acquired by ${txResult.soldToName} for ${finalAuction.final_price} KP`
      : "Auction ended with no bids (UNSOLD)",
    auctionId: finalAuction.id,
    timestamp: new Date().toISOString(),
  });
  if (finalAuction.winner_id) {
    emitAuctionEvent("wallet:update", { ownerId: finalAuction.winner_id });
  }
  emitAuctionEvent("leaderboard:update", {});

  return finalAuction;
}

export async function processAuctionTicks(): Promise<void> {
  const { rows: liveRows } = await query<{ id: string; ends_at: string | null }>(
    "SELECT id, ends_at FROM auctions WHERE status = 'LIVE'"
  );
  const nowMs = Date.now();
  for (const a of liveRows) {
    if (!a.ends_at) continue;
    const endsAtMs = new Date(a.ends_at).getTime();
    const remainingMs = endsAtMs - nowMs;
    if (remainingMs <= 0) {
      emitAuctionEvent("auction:countdown", {
        auctionId: a.id,
        event: "COUNTDOWN_EXPIRED",
        remainingSeconds: 0,
        biddingDeadlineAt: a.ends_at,
        serverTime: new Date().toISOString(),
      });
      await closeAuction(a.id, null);
    } else if (remainingMs <= 3000) {
      const remSec = Math.ceil(remainingMs / 1000);
      const token = `${a.ends_at}:${remSec}`;
      if (countdownEmitted.get(a.id) !== token) {
        countdownEmitted.set(a.id, token);
        emitAuctionEvent("auction:countdown", {
          auctionId: a.id,
          event: `COUNTDOWN_${remSec}`,
          remainingSeconds: remSec,
          biddingDeadlineAt: a.ends_at,
          serverTime: new Date().toISOString(),
        });
      }
    }
  }
}

export function startAuctionDeadlineTicker(): NodeJS.Timeout {
  let ticking = false;
  const runTick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await processAuctionTicks();
    } catch (err) {
      console.error("Auction ticker error:", err);
    } finally {
      ticking = false;
    }
  };

  void runTick();
  return setInterval(runTick, 500);
}
