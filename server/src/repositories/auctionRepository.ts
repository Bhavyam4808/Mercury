import { query, type DbClient } from "../config/db.js";
import { writeAuditLog } from "./auditRepository.js";

export type DbAuctionStatus =
  | "CREATED"
  | "SCHEDULED"
  | "LIVE"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED";

export type V1AuctionStatus =
  | "DRAFT"
  | "READY"
  | "LIVE"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED";

export interface AuctionRow {
  id: string;
  participant_id: string;
  status: DbAuctionStatus;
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
  created_at?: string;
  updated_at?: string;
}

export function toV1Status(dbStatus: DbAuctionStatus): V1AuctionStatus {
  if (dbStatus === "CREATED") return "DRAFT";
  if (dbStatus === "SCHEDULED") return "READY";
  return dbStatus;
}

export function toDbStatus(v1Status: V1AuctionStatus): DbAuctionStatus {
  if (v1Status === "DRAFT") return "CREATED";
  if (v1Status === "READY") return "SCHEDULED";
  return v1Status;
}

export async function lockAuctionById(
  tx: DbClient,
  auctionId: string
): Promise<AuctionRow | null> {
  const { rows } = await tx.query<AuctionRow>(
    "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
    [auctionId]
  );
  return rows[0] ?? null;
}

export async function lockNextReadyAuction(tx: DbClient): Promise<AuctionRow | null> {
  const { rows } = await tx.query<AuctionRow>(
    "SELECT * FROM auctions WHERE status IN ('CREATED', 'SCHEDULED') ORDER BY queue_order ASC, created_at ASC LIMIT 1 FOR UPDATE"
  );
  return rows[0] ?? null;
}

export async function lockActiveAuction(tx: DbClient, statusFilter?: "LIVE" | "PAUSED"): Promise<AuctionRow | null> {
  const sql = statusFilter
    ? "SELECT * FROM auctions WHERE status = $1 ORDER BY queue_order ASC LIMIT 1 FOR UPDATE"
    : "SELECT * FROM auctions WHERE status IN ('LIVE', 'PAUSED') ORDER BY queue_order ASC LIMIT 1 FOR UPDATE";
  const params = statusFilter ? [statusFilter] : [];
  const { rows } = await tx.query<AuctionRow>(sql, params);
  return rows[0] ?? null;
}

export async function recordAuctionActivity(params: {
  auctionId: string;
  activityType: string;
  message: string;
  actorId: string | null;
  playerId?: string | null;
  teamId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await writeAuditLog({
    action: params.activityType,
    actorId: params.actorId,
    entityType: "AuctionActivity",
    entityId: params.auctionId,
    details: {
      message: params.message,
      playerId: params.playerId ?? null,
      teamId: params.teamId ?? null,
      ...(params.metadata ?? {}),
    },
  });
}

export async function getStoredParticipantWithStats(participantId: string) {
  const { rows: pRows } = await query<{
    id: string;
    participant_id: string;
    display_name: string;
    avatar: string;
    bio: string;
    codeforces_handle: string;
    codechef_handle: string;
    leetcode_handle: string;
    github_username: string;
    profile_verified: boolean;
    auction_status: string;
    owner_id: string | null;
    acquired_price: number;
  }>("SELECT * FROM participant_profiles WHERE id = $1", [participantId]);

  const participant = pRows[0];
  if (!participant) return null;

  const { rows: statsRows } = await query(
    "SELECT * FROM platform_stats WHERE participant_id = $1",
    [participantId]
  );

  return {
    id: participant.id,
    participantId: participant.participant_id,
    displayName: participant.display_name,
    avatar: participant.avatar,
    bio: participant.bio,
    codeforcesHandle: participant.codeforces_handle,
    codechefHandle: participant.codechef_handle,
    leetcodeHandle: participant.leetcode_handle,
    githubUsername: participant.github_username,
    profileVerified: participant.profile_verified,
    auctionStatus: participant.auction_status,
    ownerId: participant.owner_id,
    acquiredPrice: participant.acquired_price,
    platformProfiles: statsRows.map((s) => ({
      id: s.id,
      platform: s.platform,
      handle: s.handle,
      currentRating: s.current_rating,
      highestRating: s.highest_rating,
      rank: s.rank,
      totalSolved: s.total_solved,
      contestCount: s.contest_count,
      lastSyncedAt: s.last_synced_at,
      syncStatus: s.sync_status,
    })),
  };
}
