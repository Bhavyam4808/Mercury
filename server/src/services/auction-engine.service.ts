import { query, withTransaction } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { addSeconds, getAuthoritativeServerTime } from "../utils/time.js";
import { getEventSettings, recordAudit } from "./settingsService.js";
import { reserveBidEscrow, settleWinningBid } from "./wallet.service.js";
import { emitAuctionEvent } from "../socket.js";
import { writeAuditLog } from "../repositories/auditRepository.js";
import { insertWalletTransaction, lockWalletsInOrder } from "../repositories/walletRepository.js";
import {
  getStoredParticipantWithStats,
  lockActiveAuction,
  lockAuctionById,
  lockNextReadyAuction,
  recordAuctionActivity,
  toDbStatus,
  toV1Status,
  type AuctionRow,
  type V1AuctionStatus,
} from "../repositories/auctionRepository.js";

export type { AuctionRow, V1AuctionStatus };

export interface BidRow {
  id: string;
  auction_id: string;
  participant_id: string;
  owner_id: string;
  amount: number;
  timestamp: string;
  status: string;
  idempotency_key: string;
}

export const ALLOWED_AUCTION_TRANSITIONS: Record<V1AuctionStatus, readonly V1AuctionStatus[]> = {
  DRAFT: ["READY", "CANCELLED"],
  READY: ["LIVE", "CANCELLED"],
  LIVE: ["PAUSED", "COMPLETED", "CANCELLED"],
  PAUSED: ["LIVE", "COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function assertValidAuctionTransition(from: V1AuctionStatus, to: V1AuctionStatus): void {
  const allowed = ALLOWED_AUCTION_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError(
      `Invalid auction state transition from ${from} to ${to}`,
      409,
      ERROR_CODES.INVALID_AUCTION_STATE
    );
  }
}

export function mapAuctionToV1(a: AuctionRow) {
  return {
    id: a.id,
    participantId: a.participant_id,
    status: toV1Status(a.status),
    startingBidKp: a.starting_bid,
    currentBidKp: a.current_bid,
    currentBidderId: a.current_bidder_id,
    minimumIncrementKp: a.minimum_increment,
    durationSeconds: a.duration_seconds,
    startedAt: a.started_at,
    biddingDeadlineAt: a.ends_at,
    pausedRemainingMs: a.paused_remaining_ms,
    winnerId: a.winner_id,
    finalPriceKp: a.final_price,
    queueOrder: a.queue_order,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
  };
}

export async function createAuctionSession(params: {
  participantId: string;
  startingBidKp?: number;
  minimumIncrementKp?: number;
  durationSeconds?: number;
  queueOrder?: number;
  actorId: string;
  actorRole?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const settings = await getEventSettings();
  const startingBid = params.startingBidKp ?? settings.defaultStartingBid;
  const minimumIncrement = params.minimumIncrementKp ?? settings.minimumIncrement;
  const durationSeconds = params.durationSeconds ?? env.auctionDefaultDurationSeconds;

  const created = await withTransaction(async (tx) => {
    const pRes = await tx.query<{
      id: string;
      profile_verified: boolean;
      auction_status: string;
    }>("SELECT id, profile_verified, auction_status FROM participant_profiles WHERE id = $1", [
      params.participantId,
    ]);
    const participant = pRes.rows[0];
    if (!participant) {
      throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
    }
    if (!participant.profile_verified) {
      throw new AppError("Player profile is not verified", 400, ERROR_CODES.PLAYER_NOT_ELIGIBLE);
    }
    if (participant.auction_status === "SOLD" || participant.auction_status === "WITHDRAWN") {
      throw new AppError(
        `Player is not eligible (status: ${participant.auction_status})`,
        400,
        ERROR_CODES.PLAYER_NOT_ELIGIBLE
      );
    }

    const existing = await tx.query<{ id: string }>(
      "SELECT id FROM auctions WHERE participant_id = $1 AND status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED')",
      [params.participantId]
    );
    if (existing.rows.length > 0) {
      throw new AppError("Player is already in an active or queued auction", 409, ERROR_CODES.CONFLICT);
    }

    const countRes = await tx.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM auctions");
    const queueOrder = params.queueOrder ?? Number(countRes.rows[0]?.count ?? 0) + 1;

    const { rows } = await tx.query<AuctionRow>(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
       VALUES ($1, $2, $3, 0, $4, $5, $6)
       RETURNING *`,
      [
        params.participantId,
        toDbStatus("DRAFT"),
        startingBid,
        minimumIncrement,
        durationSeconds,
        queueOrder,
      ]
    );
    return rows[0];
  });

  await writeAuditLog({
    action: "AUCTION_CREATED",
    actorId: params.actorId,
    actorRole: params.actorRole,
    entityType: "Auction",
    entityId: created.id,
    newValue: mapAuctionToV1(created),
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  return mapAuctionToV1(created);
}

export async function listAuctionsV1(limit: number, offset: number) {
  const [itemsRes, countRes] = await Promise.all([
    query<AuctionRow>(
      "SELECT * FROM auctions ORDER BY queue_order ASC, created_at ASC LIMIT $1 OFFSET $2",
      [limit, offset]
    ),
    query<{ count: string }>("SELECT COUNT(*)::text AS count FROM auctions"),
  ]);
  return {
    items: itemsRes.rows.map(mapAuctionToV1),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function getAuctionByIdV1(auctionId: string) {
  const { rows } = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
  if (!rows[0]) {
    throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
  }
  return mapAuctionToV1(rows[0]);
}

export async function updateAuctionConfigV1(
  auctionId: string,
  updates: {
    startingBidKp?: number;
    minimumIncrementKp?: number;
    durationSeconds?: number;
    queueOrder?: number;
  },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const updated = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) {
      throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
    }
    const v1Status = toV1Status(auction.status);
    if (v1Status !== "DRAFT" && v1Status !== "READY") {
      throw new AppError(
        `Cannot update auction configuration in state ${v1Status}`,
        409,
        ERROR_CODES.INVALID_AUCTION_STATE
      );
    }

    const { rows } = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET starting_bid = COALESCE($1, starting_bid),
           minimum_increment = COALESCE($2, minimum_increment),
           duration_seconds = COALESCE($3, duration_seconds),
           queue_order = COALESCE($4, queue_order),
           updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [
        updates.startingBidKp ?? null,
        updates.minimumIncrementKp ?? null,
        updates.durationSeconds ?? null,
        updates.queueOrder ?? null,
        auctionId,
      ]
    );
    return { before: auction, after: rows[0] };
  });

  await writeAuditLog({
    action: "AUCTION_UPDATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: auctionId,
    previousValue: mapAuctionToV1(updated.before),
    newValue: mapAuctionToV1(updated.after),
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return mapAuctionToV1(updated.after);
}

export async function assignPlayerToAuctionV1(
  auctionId: string,
  playerId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const updated = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

    const v1Status = toV1Status(auction.status);
    if (v1Status !== "DRAFT" && v1Status !== "READY") {
      throw new AppError(
        `Cannot modify queue player in state ${v1Status}`,
        409,
        ERROR_CODES.INVALID_AUCTION_STATE
      );
    }

    const pRes = await tx.query<{
      id: string;
      profile_verified: boolean;
      auction_status: string;
    }>("SELECT id, profile_verified, auction_status FROM participant_profiles WHERE id = $1", [
      playerId,
    ]);
    const player = pRes.rows[0];
    if (!player) throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
    if (!player.profile_verified || player.auction_status === "SOLD" || player.auction_status === "WITHDRAWN") {
      throw new AppError("Player is not eligible for auction", 400, ERROR_CODES.PLAYER_NOT_ELIGIBLE);
    }

    const dup = await tx.query<{ id: string }>(
      "SELECT id FROM auctions WHERE participant_id = $1 AND id <> $2 AND status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED')",
      [playerId, auctionId]
    );
    if (dup.rows.length > 0) {
      throw new AppError("Player is already assigned to another active/queued auction", 409, ERROR_CODES.CONFLICT);
    }

    const { rows } = await tx.query<AuctionRow>(
      "UPDATE auctions SET participant_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [playerId, auctionId]
    );
    return rows[0];
  });

  await writeAuditLog({
    action: "AUCTION_PLAYER_ASSIGNED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: auctionId,
    newValue: { participantId: playerId },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return mapAuctionToV1(updated);
}

export async function reorderAuctionQueueV1(
  items: Array<{ auctionId: string; queueOrder: number }>,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const updated = await withTransaction(async (tx) => {
    const results: AuctionRow[] = [];
    for (const item of items) {
      const auction = await lockAuctionById(tx, item.auctionId);
      if (!auction) {
        throw new AppError(`Auction ${item.auctionId} not found`, 404, ERROR_CODES.NOT_FOUND);
      }
      const v1Status = toV1Status(auction.status);
      if (v1Status !== "DRAFT" && v1Status !== "READY") {
        throw new AppError(
          `Cannot reorder auction ${item.auctionId} in state ${v1Status}`,
          409,
          ERROR_CODES.INVALID_AUCTION_STATE
        );
      }
      const { rows } = await tx.query<AuctionRow>(
        "UPDATE auctions SET queue_order = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [item.queueOrder, item.auctionId]
      );
      results.push(rows[0]);
    }
    return results;
  });

  await writeAuditLog({
    action: "AUCTION_QUEUE_REORDERED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "AuctionQueue",
    entityId: items[0]?.auctionId ?? "queue",
    newValue: items,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return updated.map(mapAuctionToV1);
}

/**
 * Validates all auction preconditions and transitions DRAFT -> READY.
 */
export async function prepareAuctionV1(
  auctionId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const prepared = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

    const currentStatus = toV1Status(auction.status);
    if (currentStatus !== "READY") {
      assertValidAuctionTransition(currentStatus, "READY");
    }

    if (auction.starting_bid < 0 || auction.minimum_increment < 1 || auction.duration_seconds < 5) {
      throw new AppError(
        "Invalid auction configuration (starting_bid, minimum_increment, or duration_seconds)",
        400,
        ERROR_CODES.VALIDATION_ERROR
      );
    }

    const pRes = await tx.query<{
      id: string;
      profile_verified: boolean;
      auction_status: string;
    }>("SELECT id, profile_verified, auction_status FROM participant_profiles WHERE id = $1", [
      auction.participant_id,
    ]);
    const player = pRes.rows[0];
    if (!player) {
      throw new AppError("Queued player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
    }
    if (!player.profile_verified || player.auction_status === "SOLD" || player.auction_status === "WITHDRAWN") {
      throw new AppError(
        "Queued player is not verified or not eligible for auction",
        400,
        ERROR_CODES.PLAYER_NOT_ELIGIBLE
      );
    }

    const ownersRes = await tx.query<{ id: string }>(
      "SELECT id FROM users WHERE role = 'OWNER' AND is_active = TRUE"
    );
    if (ownersRes.rows.length === 0) {
      throw new AppError(
        "At least one active team/owner is required before preparing an auction",
        400,
        ERROR_CODES.TEAM_NOT_ASSIGNED
      );
    }

    const missingWalletsRes = await tx.query<{ id: string }>(
      `SELECT u.id FROM users u
       LEFT JOIN owner_wallets w ON w.owner_id = u.id
       WHERE u.role = 'OWNER' AND u.is_active = TRUE AND w.id IS NULL`
    );
    if (missingWalletsRes.rows.length > 0) {
      throw new AppError(
        "All active teams/owners must have initialized KP wallets before preparing",
        400,
        ERROR_CODES.INSUFFICIENT_KP
      );
    }

    const { rows } = await tx.query<AuctionRow>(
      "UPDATE auctions SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [toDbStatus("READY"), auctionId]
    );
    return rows[0];
  });

  await writeAuditLog({
    action: "AUCTION_PREPARED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: auctionId,
    newValue: { status: "READY" },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return mapAuctionToV1(prepared);
}

export async function getAuctionPlayersV1(auctionId: string) {
  const { rows } = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
  if (!rows[0]) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

  const player = await getStoredParticipantWithStats(rows[0].participant_id);
  return {
    auctionId,
    queueOrder: rows[0].queue_order,
    status: toV1Status(rows[0].status),
    players: player ? [player] : [],
  };
}

export async function getAuctionResultsV1(auctionId: string) {
  const { rows } = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
  const a = rows[0];
  if (!a) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

  const [player, winnerRes] = await Promise.all([
    getStoredParticipantWithStats(a.participant_id),
    a.winner_id
      ? query<{ id: string; name: string; owner_number: number | null }>(
          "SELECT id, name, owner_number FROM users WHERE id = $1",
          [a.winner_id]
        )
      : Promise.resolve({ rows: [] }),
  ]);

  return {
    auction: mapAuctionToV1(a),
    player,
    winner: winnerRes.rows[0] ?? null,
    finalPriceKp: a.final_price,
    outcome: a.winner_id ? "SOLD" : toV1Status(a.status) === "COMPLETED" ? "UNSOLD" : toV1Status(a.status),
  };
}

export async function getCurrentAuctionStateV1(auctionId: string) {
  const { rows } = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
  const a = rows[0];
  if (!a) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

  const [player, bidderRes, serverTime] = await Promise.all([
    getStoredParticipantWithStats(a.participant_id),
    a.current_bidder_id
      ? query<{ id: string; name: string; owner_number: number | null }>(
          "SELECT id, name, owner_number FROM users WHERE id = $1",
          [a.current_bidder_id]
        )
      : Promise.resolve({ rows: [] }),
    getAuthoritativeServerTime(),
  ]);

  return {
    auctionId: a.id,
    status: toV1Status(a.status),
    player,
    startingBidKp: a.starting_bid,
    currentBidKp: a.current_bid,
    highestBidder: bidderRes.rows[0] ?? null,
    biddingDeadlineAt: a.ends_at,
    pausedRemainingMs: a.paused_remaining_ms,
    serverTime: serverTime.toISOString(),
  };
}

export async function startAuction(
  auctionId: string | undefined,
  actorId: string,
  options?: { requireReadyOnly?: boolean; actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const settings = await getEventSettings();
  const txResult = await withTransaction(async (tx) => {
    if (!settings.allowSimultaneousAuctions) {
      const { rows: active } = await tx.query<{ id: string }>(
        "SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED') FOR UPDATE"
      );
      if (active.length > 0) {
        throw new AppError(
          "Another auction is already LIVE or PAUSED",
          409,
          ERROR_CODES.INVALID_AUCTION_STATE
        );
      }
    }

    const auction = auctionId
      ? await lockAuctionById(tx, auctionId)
      : await lockNextReadyAuction(tx);

    if (!auction) throw new AppError("No scheduled auction found to start", 404, ERROR_CODES.NOT_FOUND);

    const v1From = toV1Status(auction.status);
    if (options?.requireReadyOnly) {
      assertValidAuctionTransition(v1From, "LIVE");
    } else if (v1From !== "DRAFT" && v1From !== "READY") {
      assertValidAuctionTransition(v1From, "LIVE");
    }

    const dbNow = await getAuthoritativeServerTime(tx);
    const endsAt = addSeconds(dbNow, auction.duration_seconds);

    const updated = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'LIVE',
           current_bid = starting_bid,
           current_bidder_id = NULL,
           started_at = $1,
           ends_at = $2,
           paused_remaining_ms = NULL,
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [dbNow.toISOString(), endsAt.toISOString(), auction.id]
    );
    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'LIVE', updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );

    return { auction: updated.rows[0], now: dbNow, endsAt };
  });

  await writeAuditLog({
    action: "AUCTION_STARTED",
    actorId,
    actorRole: options?.actorRole,
    entityType: "Auction",
    entityId: txResult.auction.id,
    newValue: { status: "LIVE", endsAt: txResult.endsAt.toISOString() },
    ipAddress: options?.ipAddress,
    userAgent: options?.userAgent,
  });
  await recordAuctionActivity({
    auctionId: txResult.auction.id,
    activityType: "AUCTION_STARTED",
    message: "Live auction started",
    actorId,
    playerId: txResult.auction.participant_id,
  });

  emitAuctionEvent("auction:state", {
    auctionId: txResult.auction.id,
    status: "LIVE",
    endsAt: txResult.endsAt.toISOString(),
  });
  emitAuctionEvent("activity:event", {
    type: "AUCTION_STARTED",
    message: "Live auction started",
    auctionId: txResult.auction.id,
    timestamp: txResult.now.toISOString(),
  });

  return txResult.auction;
}

export async function pauseAuction(
  auctionId: string | undefined,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const txResult = await withTransaction(async (tx) => {
    const auction = auctionId
      ? await lockAuctionById(tx, auctionId)
      : await lockActiveAuction(tx, "LIVE");

    if (!auction) {
      throw new AppError("No LIVE auction found to pause", 404, ERROR_CODES.AUCTION_NOT_LIVE);
    }
    assertValidAuctionTransition(toV1Status(auction.status), "PAUSED");

    const dbNow = await getAuthoritativeServerTime(tx);
    const remainingMs = auction.ends_at
      ? Math.max(1000, new Date(auction.ends_at).getTime() - dbNow.getTime())
      : auction.duration_seconds * 1000;

    const updated = await tx.query<AuctionRow>(
      "UPDATE auctions SET status = 'PAUSED', paused_remaining_ms = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [remainingMs, auction.id]
    );

    return { auction: updated.rows[0], remainingMs, now: dbNow };
  });

  await writeAuditLog({
    action: "AUCTION_PAUSED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: txResult.auction.id,
    newValue: { status: "PAUSED", pausedRemainingMs: txResult.remainingMs },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });
  await recordAuctionActivity({
    auctionId: txResult.auction.id,
    activityType: "AUCTION_PAUSED",
    message: "Auction paused",
    actorId,
    playerId: txResult.auction.participant_id,
  });

  emitAuctionEvent("auction:state", {
    auctionId: txResult.auction.id,
    status: "PAUSED",
    pausedRemainingMs: txResult.remainingMs,
  });
  emitAuctionEvent("activity:event", {
    type: "AUCTION_PAUSED",
    message: "Auction paused by owner",
    auctionId: txResult.auction.id,
    timestamp: txResult.now.toISOString(),
  });

  return txResult.auction;
}

export async function resumeAuction(
  auctionId: string | undefined,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const settings = await getEventSettings();
  const txResult = await withTransaction(async (tx) => {
    const auction = auctionId
      ? await lockAuctionById(tx, auctionId)
      : await lockActiveAuction(tx, "PAUSED");

    if (!auction) {
      throw new AppError("No PAUSED auction found to resume", 404, ERROR_CODES.INVALID_AUCTION_STATE);
    }
    if (toV1Status(auction.status) !== "PAUSED") {
      throw new AppError("Only PAUSED auctions can be resumed", 409, ERROR_CODES.INVALID_AUCTION_STATE);
    }

    if (!settings.allowSimultaneousAuctions) {
      const { rows: liveRows } = await tx.query<{ id: string }>(
        "SELECT id FROM auctions WHERE status = 'LIVE' AND id <> $1 LIMIT 1",
        [auction.id]
      );
      if (liveRows.length > 0) {
        throw new AppError("Another auction is already LIVE", 409, ERROR_CODES.CONFLICT);
      }
    }

    const dbNow = await getAuthoritativeServerTime(tx);
    const remainingMs = auction.paused_remaining_ms ?? auction.duration_seconds * 1000;
    const endsAt = new Date(dbNow.getTime() + remainingMs);

    const updated = await tx.query<AuctionRow>(
      "UPDATE auctions SET status = 'LIVE', ends_at = $1, paused_remaining_ms = NULL, updated_at = NOW() WHERE id = $2 RETURNING *",
      [endsAt.toISOString(), auction.id]
    );

    return { auction: updated.rows[0], endsAt, now: dbNow };
  });

  await writeAuditLog({
    action: "AUCTION_RESUMED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: txResult.auction.id,
    newValue: { status: "LIVE", endsAt: txResult.endsAt.toISOString() },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });
  await recordAuctionActivity({
    auctionId: txResult.auction.id,
    activityType: "AUCTION_RESUMED",
    message: "Auction resumed",
    actorId,
    playerId: txResult.auction.participant_id,
  });

  emitAuctionEvent("auction:state", {
    auctionId: txResult.auction.id,
    status: "LIVE",
    endsAt: txResult.endsAt.toISOString(),
  });
  emitAuctionEvent("activity:event", {
    type: "AUCTION_RESUMED",
    message: "Auction resumed",
    auctionId: txResult.auction.id,
    timestamp: txResult.now.toISOString(),
  });

  return txResult.auction;
}

export async function endAuctionWithPolicy(
  auctionId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const settings = await getEventSettings();
  if (settings.endAuctionPolicy === "SETTLE_ACTIVE_BID") {
    return closeAuction(auctionId, actorId);
  }

  const ended = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
    assertValidAuctionTransition(toV1Status(auction.status), "COMPLETED");

    if (auction.current_bidder_id && auction.current_bid > 0) {
      await lockWalletsInOrder(tx, [auction.current_bidder_id]);
      const wRes = await tx.query<{ balance: number; reserved_balance: number }>(
        `UPDATE owner_wallets SET reserved_balance = reserved_balance - $1, updated_at = NOW()
         WHERE owner_id = $2 AND reserved_balance >= $1 RETURNING balance, reserved_balance`,
        [auction.current_bid, auction.current_bidder_id]
      );
      const w = wRes.rows[0];
      if (w) {
        await insertWalletTransaction(tx, {
          ownerId: auction.current_bidder_id,
          type: "REFUND",
          amount: auction.current_bid,
          previousBalance: w.balance,
          newBalance: w.balance,
          previousReserved: w.reserved_balance + auction.current_bid,
          newReserved: w.reserved_balance,
          participantId: auction.participant_id,
          auctionId: auction.id,
          actorId,
          reason: "Reservation released on auction end policy (REFUND_AND_CANCEL)",
        });
      }
    }

    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'UNSOLD', owner_id = NULL, acquired_price = 0, updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );
    const { rows } = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'COMPLETED', winner_id = NULL, final_price = NULL, paused_remaining_ms = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [auction.id]
    );
    return rows[0];
  });

  await writeAuditLog({
    action: "AUCTION_ENDED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Auction",
    entityId: auctionId,
    details: { policy: settings.endAuctionPolicy },
    newValue: { status: "COMPLETED" },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });
  await recordAuctionActivity({
    auctionId,
    activityType: "AUCTION_COMPLETED",
    message: "Auction ended by owner",
    actorId,
    playerId: ended.participant_id,
  });

  emitAuctionEvent("auction:closed", {
    auctionId: ended.id,
    participantId: ended.participant_id,
    status: "COMPLETED",
    winnerId: null,
    winnerName: null,
    finalPrice: null,
  });
  emitAuctionEvent("leaderboard:update", {});
  return ended;
}

export async function nextPlayerLifecycle(
  currentAuctionId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const { rows: currRows } = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [
    currentAuctionId,
  ]);
  const curr = currRows[0];
  if (!curr) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

  if (curr.status === "LIVE" || curr.status === "PAUSED") {
    await closeAuction(curr.id, actorId);
  }

  const { rows: nextRows } = await query<AuctionRow>(
    "SELECT * FROM auctions WHERE status = 'SCHEDULED' AND id <> $1 ORDER BY queue_order ASC, created_at ASC LIMIT 1",
    [currentAuctionId]
  );
  if (!nextRows[0]) {
    return { nextAuction: null };
  }
  const started = await startAuction(nextRows[0].id, actorId, {
    requireReadyOnly: true,
    ...meta,
  });
  return { nextAuction: mapAuctionToV1(started) };
}

export async function cancelAuction(auctionId: string, actorId: string) {
  const cancelled = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
    assertValidAuctionTransition(toV1Status(auction.status), "CANCELLED");

    if (auction.current_bidder_id && auction.current_bid > 0) {
      await lockWalletsInOrder(tx, [auction.current_bidder_id]);
      const wRes = await tx.query<{ balance: number; reserved_balance: number }>(
        `UPDATE owner_wallets SET reserved_balance = reserved_balance - $1, updated_at = NOW()
         WHERE owner_id = $2 AND reserved_balance >= $1 RETURNING balance, reserved_balance`,
        [auction.current_bid, auction.current_bidder_id]
      );
      const w = wRes.rows[0];
      if (w) {
        await insertWalletTransaction(tx, {
          ownerId: auction.current_bidder_id,
          type: "REFUND",
          amount: auction.current_bid,
          previousBalance: w.balance,
          newBalance: w.balance,
          previousReserved: w.reserved_balance + auction.current_bid,
          newReserved: w.reserved_balance,
          participantId: auction.participant_id,
          auctionId: auction.id,
          actorId,
          reason: "Reservation released due to auction cancellation",
        });
      }
    }

    const upd = await tx.query<AuctionRow>(
      "UPDATE auctions SET status = 'CANCELLED', paused_remaining_ms = NULL, updated_at = NOW() WHERE id = $1 RETURNING *",
      [auction.id]
    );
    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'AVAILABLE', updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );
    return upd.rows[0];
  });

  await recordAudit("AUCTION_CANCELLED", actorId, "Auction", auctionId);
  emitAuctionEvent("auction:state", { auctionId, status: "CANCELLED" });
  emitAuctionEvent("leaderboard:update", {});
  return cancelled;
}

export async function placeBid(params: {
  auctionId: string;
  ownerId: string;
  amount: number;
  idempotencyKey: string;
}) {
  const { auctionId, ownerId, amount, idempotencyKey } = params;
  if (!idempotencyKey || idempotencyKey.trim().length < 4) {
    throw new AppError("Valid idempotencyKey is required", 400, ERROR_CODES.VALIDATION_ERROR);
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new AppError("Bid amount must be a positive integer KP value", 400, ERROR_CODES.VALIDATION_ERROR);
  }

  const settings = await getEventSettings();
  if (!settings.auctionEnabled) {
    throw new AppError("Auctions are currently disabled by admin", 403, ERROR_CODES.FORBIDDEN);
  }

  const existingRes = await query<BidRow>(
    "SELECT * FROM bids WHERE auction_id = $1 AND owner_id = $2 AND idempotency_key = $3",
    [auctionId, ownerId, idempotencyKey]
  );
  if (existingRes.rows[0]) {
    const auctionRes = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
    return { auction: auctionRes.rows[0], bid: existingRes.rows[0], deduplicated: true };
  }

  const txResult = await withTransaction(async (tx) => {
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);

    const txExisting = await tx.query<BidRow>(
      "SELECT * FROM bids WHERE auction_id = $1 AND owner_id = $2 AND idempotency_key = $3",
      [auctionId, ownerId, idempotencyKey]
    );
    if (txExisting.rows[0]) {
      return {
        auction,
        bid: txExisting.rows[0],
        previousBidderId: null as string | null,
        extended: false,
        deduplicated: true,
      };
    }

    if (auction.status !== "LIVE") {
      throw new AppError(`Auction is ${auction.status}, bidding is closed`, 400, ERROR_CODES.AUCTION_NOT_LIVE);
    }

    const now = new Date();
    if (!auction.ends_at || now >= new Date(auction.ends_at)) {
      throw new AppError("Auction deadline has expired", 400, ERROR_CODES.BID_DEADLINE_EXPIRED);
    }

    const partRes = await tx.query<{ auction_status: string }>(
      "SELECT auction_status FROM participant_profiles WHERE id = $1",
      [auction.participant_id]
    );
    const participant = partRes.rows[0];
    if (!participant || participant.auction_status === "SOLD" || participant.auction_status === "WITHDRAWN") {
      throw new AppError("Participant is not eligible for bidding", 400, ERROR_CODES.PLAYER_NOT_ELIGIBLE);
    }

    const minRequired =
      auction.current_bidder_id === null
        ? auction.starting_bid
        : auction.current_bid + auction.minimum_increment;

    if (amount < minRequired) {
      throw new AppError(`Bid must be at least ${minRequired} KP`, 400, ERROR_CODES.BID_TOO_LOW);
    }

    const previousBidderId = auction.current_bidder_id;
    const previousBidAmount = auction.current_bid;

    if (previousBidderId) {
      await tx.query(
        "UPDATE bids SET status = 'OUTBID' WHERE auction_id = $1 AND status = 'ACCEPTED'",
        [auction.id]
      );
    }

    const bidRes = await tx.query<BidRow>(
      `INSERT INTO bids (auction_id, participant_id, owner_id, amount, status, idempotency_key)
       VALUES ($1, $2, $3, $4, 'ACCEPTED', $5)
       RETURNING *`,
      [auction.id, auction.participant_id, ownerId, amount, idempotencyKey]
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
      maxParticipantsPerOwner: settings.maxParticipantsPerOwner,
    });

    let nextEndsAt = new Date(auction.ends_at);
    let extended = false;
    if (settings.antiSnipingSettings.enabled) {
      const remainingMs = nextEndsAt.getTime() - now.getTime();
      if (remainingMs <= settings.antiSnipingSettings.windowSeconds * 1000) {
        nextEndsAt = new Date(
          nextEndsAt.getTime() + settings.antiSnipingSettings.extensionSeconds * 1000
        );
        extended = true;
      }
    }

    const updatedAuctionRes = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET current_bid = $1, current_bidder_id = $2, ends_at = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [amount, ownerId, nextEndsAt.toISOString(), auction.id]
    );

    return {
      auction: updatedAuctionRes.rows[0],
      bid,
      previousBidderId,
      extended,
      deduplicated: false,
    };
  });

  if (txResult.deduplicated) {
    return { auction: txResult.auction, bid: txResult.bid, deduplicated: true };
  }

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
    extended: txResult.extended,
    bid: {
      id: txResult.bid.id,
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
    const auction = await lockAuctionById(tx, auctionId);
    if (!auction) throw new AppError("Auction not found", 404, ERROR_CODES.NOT_FOUND);
    if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
      return { auction, soldToName: null as string | null, changed: false };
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
      return { auction: updated.rows[0], soldToName, changed: true };
    }

    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'UNSOLD', owner_id = NULL, acquired_price = 0, updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );
    const updated = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'COMPLETED', winner_id = NULL, final_price = NULL, paused_remaining_ms = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [auction.id]
    );
    return { auction: updated.rows[0], soldToName: null, changed: true };
  });

  const finalAuction = txResult.auction;
  if (!txResult.changed) return finalAuction;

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

export function startAuctionDeadlineTicker(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const { rows } = await query<{ id: string }>(
        "SELECT id FROM auctions WHERE status = 'LIVE' AND ends_at <= NOW()"
      );
      for (const a of rows) {
        await closeAuction(a.id, null);
      }
    } catch (err) {
      console.error("Auction ticker error:", err);
    }
  }, 1000);
}
