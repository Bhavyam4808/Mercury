import { query, withTransaction } from "../config/db.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { addSeconds, getAuthoritativeServerTime } from "../utils/time.js";
import { isValidIdempotencyKey } from "../utils/idempotency.js";
import { getEventSettings } from "./settingsService.js";
import { reserveBidEscrow } from "./wallet.service.js";
import { emitAuctionEvent, emitToAuctionRoom } from "../socket.js";
import type { AuthUserRow, TeamMembership } from "../repositories/authRepository.js";
import { lockAuctionById, type AuctionRow } from "../repositories/auctionRepository.js";
import { lockWalletsInOrder } from "../repositories/walletRepository.js";

export interface BidRow {
  id: string;
  auction_id: string;
  participant_id: string;
  owner_id: string;
  amount: number;
  bid_sequence?: number;
  timestamp: string;
  status: string;
  idempotency_key: string;
}

export interface PlaceBidInput {
  auctionId: string;
  actor: AuthUserRow;
  teamMembership: TeamMembership | null;
  amountKp: number;
  idempotencyKey: string;
  allowLegacyOwnerRole?: boolean;
}

export interface PlaceBidResult {
  auction: AuctionRow;
  bid: BidRow;
  bidSequence: number;
  teamId: string;
  teamName: string;
  teamNumber: number | null;
  previousBidderId: string | null;
  serverTime: string;
  deduplicated: boolean;
}

/**
 * Single authoritative atomic bidding path used by both REST (/api/v1 & legacy)
 * and Socket.IO handlers. Never trusts client timestamps, roles, or team IDs.
 */
export async function placeBid(input: PlaceBidInput): Promise<PlaceBidResult> {
  const { auctionId, actor, teamMembership, amountKp, idempotencyKey, allowLegacyOwnerRole } = input;

  if (!actor.is_active) {
    throw new AppError("Account is inactive", 401, ERROR_CODES.UNAUTHORIZED);
  }

  const isLegacyOwner = Boolean(allowLegacyOwnerRole && actor.role === "OWNER");
  if (actor.role !== "TEAM_MANAGEMENT" && !isLegacyOwner) {
    throw new AppError(
      "Only Team Management accounts may place bids",
      403,
      ERROR_CODES.FORBIDDEN
    );
  }

  if (!teamMembership) {
    throw new AppError(
      "User is not assigned to an active team",
      403,
      ERROR_CODES.TEAM_NOT_ASSIGNED
    );
  }

  if (!isValidIdempotencyKey(idempotencyKey)) {
    throw new AppError("Valid idempotency_key is required", 400, ERROR_CODES.VALIDATION_ERROR);
  }

  if (typeof amountKp !== "number" || !Number.isInteger(amountKp) || amountKp <= 0) {
    throw new AppError(
      "Bid amount must be a positive integer KP value",
      400,
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  const settings = await getEventSettings();
  if (!settings.auctionEnabled) {
    throw new AppError("Auctions are currently disabled by admin", 403, ERROR_CODES.FORBIDDEN);
  }

  const teamId = teamMembership.teamId;

  const txResult = await withTransaction(async (tx) => {
    // 1. Lock auction row first (consistent lock ordering: auction -> wallets)
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) {
      throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
    }

    // 2. Idempotency check INSIDE the transaction under the auction row lock
    const existingRes = await tx.query<BidRow>(
      "SELECT * FROM bids WHERE auction_id = $1 AND owner_id = $2 AND idempotency_key = $3",
      [auctionId, teamId, idempotencyKey]
    );
    if (existingRes.rows[0]) {
      const existingBid = existingRes.rows[0];
      const seqRes = await tx.query<{ seq: string }>(
        "SELECT COUNT(*)::text AS seq FROM bids WHERE auction_id = $1 AND participant_id = $2 AND timestamp <= $3",
        [auctionId, auction.participant_id, existingBid.timestamp]
      );
      const dbNow = await getAuthoritativeServerTime(tx);
      return {
        auction,
        bid: existingBid,
        bidSequence: Math.max(1, Number(seqRes.rows[0]?.seq ?? 1)),
        previousBidderId: null as string | null,
        serverTime: dbNow.toISOString(),
        deduplicated: true,
      };
    }

    // 3. Validate auction state (exact master-spec error codes)
    if (auction.status === "PAUSED") {
      throw new AppError("Auction is currently paused", 400, ERROR_CODES.AUCTION_PAUSED);
    }
    if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
      throw new AppError("Auction has already completed", 400, ERROR_CODES.AUCTION_COMPLETED);
    }
    if (auction.status !== "LIVE") {
      throw new AppError(`Auction is ${auction.status}, bidding is closed`, 400, ERROR_CODES.AUCTION_NOT_LIVE);
    }

    // 4. Validate current LIVE player eligibility
    const partRes = await tx.query<{ auction_status: string; profile_verified: boolean }>(
      "SELECT auction_status, profile_verified FROM participant_profiles WHERE id = $1",
      [auction.participant_id]
    );
    const participant = partRes.rows[0];
    if (
      !participant ||
      !participant.profile_verified ||
      participant.auction_status === "SOLD" ||
      participant.auction_status === "WITHDRAWN"
    ) {
      throw new AppError("Player is not eligible for bidding", 400, ERROR_CODES.PLAYER_NOT_ELIGIBLE);
    }

    // 5. Validate deadline using authoritative DB time
    const dbNow = await getAuthoritativeServerTime(tx);
    if (!auction.ends_at || dbNow >= new Date(auction.ends_at)) {
      throw new AppError("Bidding deadline has expired", 400, ERROR_CODES.BID_DEADLINE_EXPIRED);
    }

    // 6. Lock wallets in deterministic ascending order and validate KP balance
    const previousBidderId = auction.current_bidder_id;
    const previousBidAmount = auction.current_bid;
    const isSameBidder = previousBidderId !== null && previousBidderId === teamId;
    const reserveDelta = isSameBidder ? amountKp - previousBidAmount : amountKp;

    const lockIds = previousBidderId && !isSameBidder ? [teamId, previousBidderId] : [teamId];
    const lockedWallets = await lockWalletsInOrder(tx, lockIds);
    const bidderWallet = lockedWallets.get(teamId);
    if (!bidderWallet) {
      throw new AppError("Team wallet not found", 404, ERROR_CODES.TEAM_NOT_ASSIGNED);
    }
    if (bidderWallet.acquired_count >= settings.maxParticipantsPerOwner) {
      throw new AppError(
        `Team roster limit reached (max ${settings.maxParticipantsPerOwner} players)`,
        400,
        ERROR_CODES.PLAYER_NOT_ELIGIBLE
      );
    }
    if (bidderWallet.balance - bidderWallet.reserved_balance < reserveDelta) {
      throw new AppError(
        "Insufficient available Kaizen Points",
        400,
        ERROR_CODES.INSUFFICIENT_KP
      );
    }

    // 7. Validate minimum increment, custom-amount, and max-bid rules
    const minRequired =
      auction.current_bidder_id === null
        ? auction.starting_bid
        : auction.current_bid + auction.minimum_increment;

    if (amountKp < minRequired) {
      throw new AppError(`Bid must be at least ${minRequired} KP`, 400, ERROR_CODES.BID_TOO_LOW);
    }
    if (!settings.allowCustomBidAmounts && amountKp !== minRequired) {
      throw new AppError(
        `Custom bid amounts are disabled; next valid bid is ${minRequired} KP`,
        400,
        ERROR_CODES.BID_TOO_LOW
      );
    }
    if (settings.maxBidKp !== null && amountKp > settings.maxBidKp) {
      throw new AppError(
        `Bid exceeds maximum allowed bid of ${settings.maxBidKp} KP`,
        400,
        ERROR_CODES.BID_TOO_LOW
      );
    }

    // 8. Compute gap-free per-player bid_sequence and insert immutable bid row
    const seqRes = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM bids WHERE auction_id = $1 AND participant_id = $2",
      [auction.id, auction.participant_id]
    );
    const bidSequence = Number(seqRes.rows[0]?.count ?? 0) + 1;

    const bidRes = await tx.query<BidRow>(
      `INSERT INTO bids (auction_id, participant_id, owner_id, amount, bid_sequence, status, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', $6)
       RETURNING *`,
      [auction.id, auction.participant_id, teamId, amountKp, bidSequence, idempotencyKey]
    );
    const bid = bidRes.rows[0];

    // 9. Reserve escrow and release previous leader's reservation inside same tx
    await reserveBidEscrow({
      tx,
      ownerId: teamId,
      bidAmount: amountKp,
      previousBidderId,
      previousBidAmount,
      participantId: auction.participant_id,
      auctionId: auction.id,
      bidId: bid.id,
      maxParticipantsPerOwner: settings.maxParticipantsPerOwner,
    });

    // 10. Reset deadline to authoritative now + configured duration (10s default)
    const nextEndsAt = addSeconds(dbNow, auction.duration_seconds);
    const updatedAuctionRes = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET current_bid = $1, current_bidder_id = $2, ends_at = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [amountKp, teamId, nextEndsAt.toISOString(), auction.id]
    );

    // 11. Write activity record inside the same transaction
    await tx.query(
      `INSERT INTO audit_logs (action, actor_id, entity_type, entity_id, details)
       VALUES ('BID_PLACED', $1, 'AuctionActivity', $2, $3::jsonb)`,
      [
        actor.id,
        auction.id,
        JSON.stringify({
          bidId: bid.id,
          bidSequence,
          teamId,
          playerId: auction.participant_id,
          amountKp,
          biddingDeadlineAt: nextEndsAt.toISOString(),
        }),
      ]
    );

    return {
      auction: updatedAuctionRes.rows[0],
      bid,
      bidSequence,
      previousBidderId,
      serverTime: dbNow.toISOString(),
      deduplicated: false,
    };
  });

  const { rows: bidderRows } = await query<{ name: string; owner_number: number | null }>(
    "SELECT name, owner_number FROM users WHERE id = $1",
    [teamId]
  );
  const teamName = bidderRows[0]?.name ?? actor.name;
  const teamNumber = bidderRows[0]?.owner_number ?? actor.owner_number;

  // Broadcast AFTER transaction commits — never inside the transaction
  if (!txResult.deduplicated) {
    // Master-spec v1 room events
    emitToAuctionRoom(txResult.auction.id, "auction:bid_accepted", {
      bid_id: txResult.bid.id,
      bid_sequence: txResult.bidSequence,
      team_id: teamId,
      team_name: teamName,
      amount_kp: txResult.bid.amount,
      current_bid_kp: txResult.auction.current_bid,
      bidding_deadline_at: txResult.auction.ends_at,
      server_time: txResult.serverTime,
    });
    emitToAuctionRoom(txResult.auction.id, "auction:activity", {
      activity_id: txResult.bid.id,
      activity_type: "BID_PLACED",
      message: `Bid #${txResult.bidSequence} - ${teamName} placed ${amountKp} KP`,
      metadata: {
        bid_sequence: txResult.bidSequence,
        team_id: teamId,
        amount_kp: amountKp,
      },
      created_at: txResult.serverTime,
    });

    // @deprecated Legacy events preserved for existing client compatibility
    emitAuctionEvent("auction:bid", {
      auctionId: txResult.auction.id,
      participantId: txResult.auction.participant_id,
      currentBid: txResult.auction.current_bid,
      currentBidderId: teamId,
      currentBidderName: teamName,
      currentBidderNumber: teamNumber,
      endsAt: txResult.auction.ends_at,
      extended: false,
      bid: {
        id: txResult.bid.id,
        bidSequence: txResult.bidSequence,
        amount: txResult.bid.amount,
        ownerId: teamId,
        ownerName: teamName,
        ownerNumber: teamNumber,
        timestamp: txResult.bid.timestamp,
      },
    });

    emitAuctionEvent("activity:event", {
      type: "BID_PLACED",
      message: `Bid #${txResult.bidSequence} - ${teamName} placed ${amountKp} KP`,
      auctionId: txResult.auction.id,
      timestamp: txResult.serverTime,
    });

    if (txResult.previousBidderId && txResult.previousBidderId !== teamId) {
      emitAuctionEvent("wallet:update", { ownerId: txResult.previousBidderId });
    }
    emitAuctionEvent("wallet:update", { ownerId: teamId });
    emitAuctionEvent("leaderboard:update", {});
  }

  return {
    auction: txResult.auction,
    bid: txResult.bid,
    bidSequence: txResult.bidSequence,
    teamId,
    teamName,
    teamNumber,
    previousBidderId: txResult.previousBidderId,
    serverTime: txResult.serverTime,
    deduplicated: txResult.deduplicated,
  };
}

export async function listAuctionBidsPaginated(auctionId: string, limit: number, offset: number) {
  const [itemsRes, countRes] = await Promise.all([
    query<{
      id: string;
      auction_id: string;
      participant_id: string;
      owner_id: string;
      amount: number;
      timestamp: string;
      status: string;
      owner_name: string;
      owner_number: number | null;
    }>(
      `SELECT b.*, u.name AS owner_name, u.owner_number
       FROM bids b
       JOIN users u ON u.id = b.owner_id
       WHERE b.auction_id = $1
       ORDER BY b.timestamp ASC, b.id ASC
       LIMIT $2 OFFSET $3`,
      [auctionId, limit, offset]
    ),
    query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bids WHERE auction_id = $1", [
      auctionId,
    ]),
  ]);

  return {
    items: itemsRes.rows.map((b, idx) => ({
      id: b.id,
      auctionId: b.auction_id,
      playerId: b.participant_id,
      teamId: b.owner_id,
      teamName: b.owner_name,
      teamNumber: b.owner_number,
      amountKp: b.amount,
      bidSequence: offset + idx + 1,
      bidTimestamp: b.timestamp,
    })),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}
