import { query } from "../config/db.js";
import { getAuthoritativeServerTime } from "../utils/time.js";
import { getStoredParticipantWithStats, toV1Status, type AuctionRow } from "./auctionRepository.js";
import { getTeamTransactionsPaginated, getTeamWalletSummary } from "../services/wallet.service.js";

export async function getOwnerDashboardData() {
  const [countsRes, activeRes, teamsRes, assignmentsRes, activityRes, serverTime] = await Promise.all([
    query<{
      total: string;
      sold: string;
      unsold: string;
      remaining: string;
    }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE auction_status = 'SOLD')::text AS sold,
              COUNT(*) FILTER (WHERE auction_status = 'UNSOLD')::text AS unsold,
              COUNT(*) FILTER (WHERE auction_status IN ('AVAILABLE', 'LIVE'))::text AS remaining
       FROM participant_profiles`
    ),
    query<AuctionRow & { bidder_name: string | null }>(
      `SELECT a.*, u.name AS bidder_name
       FROM auctions a
       LEFT JOIN users u ON u.id = a.current_bidder_id
       WHERE a.status IN ('LIVE', 'PAUSED')
       ORDER BY a.queue_order ASC
       LIMIT 1`
    ),
    query<{
      team_id: string;
      team_name: string;
      owner_number: number | null;
      initial_balance: number;
      balance: number;
      reserved_balance: number;
      total_spent: number;
      acquired_count: number;
    }>(
      `SELECT u.id AS team_id, u.name AS team_name, u.owner_number,
              w.initial_balance, w.balance, w.reserved_balance, w.total_spent, w.acquired_count
       FROM owner_wallets w
       JOIN users u ON u.id = w.owner_id
       ORDER BY u.owner_number ASC NULLS LAST, u.name ASC`
    ),
    query<{
      player_id: string;
      player_code: string;
      player_name: string;
      team_id: string;
      team_name: string;
      final_price_kp: number;
      assigned_at: string;
    }>(
      `SELECT p.id AS player_id, p.participant_id AS player_code, p.display_name AS player_name,
              u.id AS team_id, u.name AS team_name, p.acquired_price AS final_price_kp,
              p.updated_at AS assigned_at
       FROM participant_profiles p
       JOIN users u ON u.id = p.owner_id
       WHERE p.auction_status = 'SOLD'
       ORDER BY p.updated_at DESC
       LIMIT 50`
    ),
    query<{
      id: string;
      action: string;
      entity_id: string;
      details: Record<string, unknown>;
      timestamp: string;
    }>(
      `SELECT id, action, entity_id, details, timestamp
       FROM audit_logs
       WHERE entity_type = 'AuctionActivity'
       ORDER BY timestamp DESC
       LIMIT 25`
    ),
    getAuthoritativeServerTime(),
  ]);

  const active = activeRes.rows[0] ?? null;
  const currentPlayer = active ? await getStoredParticipantWithStats(active.participant_id) : null;
  const counts = countsRes.rows[0];

  return {
    overview: {
      totalPlayers: Number(counts?.total ?? 0),
      soldPlayers: Number(counts?.sold ?? 0),
      unsoldPlayers: Number(counts?.unsold ?? 0),
      remainingPlayers: Number(counts?.remaining ?? 0),
    },
    currentAuction: active
      ? {
          auctionId: active.id,
          status: toV1Status(active.status),
          currentPlayer,
          currentBidKp: active.current_bid,
          highestTeam: active.current_bidder_id
            ? { id: active.current_bidder_id, name: active.bidder_name ?? "" }
            : null,
          biddingDeadlineAt: active.ends_at,
          pausedRemainingMs: active.paused_remaining_ms,
        }
      : null,
    teams: teamsRes.rows.map((t) => ({
      teamId: t.team_id,
      teamName: t.team_name,
      ownerNumber: t.owner_number,
      initialKp: t.initial_balance,
      balanceKp: t.balance,
      reservedKp: t.reserved_balance,
      availableKp: t.balance - t.reserved_balance,
      spentKp: t.total_spent,
      acquiredCount: t.acquired_count,
    })),
    recentActivity: activityRes.rows.map((a) => ({
      id: a.id,
      activityType: a.action,
      auctionId: a.entity_id,
      message: typeof a.details?.message === "string" ? a.details.message : a.action,
      metadata: a.details,
      createdAt: a.timestamp,
    })),
    assignments: assignmentsRes.rows,
    serverTime: serverTime.toISOString(),
  };
}

export async function listOwnerAuctionActivityPaginated(limit: number, offset: number) {
  const [itemsRes, countRes] = await Promise.all([
    query<{
      id: string;
      action: string;
      entity_id: string;
      actor_id: string | null;
      details: Record<string, unknown>;
      timestamp: string;
    }>(
      `SELECT id, action, entity_id, actor_id, details, timestamp
       FROM audit_logs
       WHERE entity_type = 'AuctionActivity'
       ORDER BY timestamp DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM audit_logs WHERE entity_type = 'AuctionActivity'"
    ),
  ]);

  return {
    items: itemsRes.rows.map((a) => ({
      id: a.id,
      activityType: a.action,
      auctionId: a.entity_id,
      actorId: a.actor_id,
      message: typeof a.details?.message === "string" ? a.details.message : a.action,
      metadata: a.details,
      createdAt: a.timestamp,
    })),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function listOwnerTransactionsPaginated(params: {
  limit: number;
  offset: number;
  teamId?: string;
  type?: string;
}) {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params.teamId) {
    args.push(params.teamId);
    conditions.push(`wt.owner_id = $${args.length}`);
  }
  if (params.type) {
    args.push(params.type);
    conditions.push(`wt.type = $${args.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limitIdx = args.length + 1;
  const offsetIdx = args.length + 2;

  const [itemsRes, countRes] = await Promise.all([
    query<{
      id: string;
      owner_id: string;
      team_name: string;
      type: string;
      amount: number;
      previous_balance: number;
      new_balance: number;
      reason: string;
      timestamp: string;
      participant_name: string | null;
      participant_code: string | null;
    }>(
      `SELECT wt.id, wt.owner_id, u.name AS team_name, wt.type, wt.amount,
              wt.previous_balance, wt.new_balance, wt.reason, wt.timestamp,
              p.display_name AS participant_name, p.participant_id AS participant_code
       FROM wallet_transactions wt
       JOIN users u ON u.id = wt.owner_id
       LEFT JOIN participant_profiles p ON p.id = wt.participant_id
       ${where}
       ORDER BY wt.timestamp DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...args, params.limit, params.offset]
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM wallet_transactions wt ${where}`,
      args
    ),
  ]);

  return {
    items: itemsRes.rows.map((r) => ({
      id: r.id,
      teamId: r.owner_id,
      teamName: r.team_name,
      type: r.type,
      amountKp: r.amount,
      balanceBeforeKp: r.previous_balance,
      balanceAfterKp: r.new_balance,
      reason: r.reason,
      createdAt: r.timestamp,
      player: r.participant_name
        ? { displayName: r.participant_name, playerCode: r.participant_code }
        : null,
    })),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function getTeamWorkspaceData(teamId: string) {
  const [teamRes, wallet, playersRes, activeRes, activityRes, serverTime] = await Promise.all([
    query<{ id: string; name: string; email: string; role: string }>(
      "SELECT id, name, email, role FROM users WHERE id = $1",
      [teamId]
    ),
    getTeamWalletSummary(teamId),
    query<{
      id: string;
      participant_id: string;
      display_name: string;
      avatar: string;
      acquired_price: number;
      updated_at: string;
    }>(
      `SELECT id, participant_id, display_name, avatar, acquired_price, updated_at
       FROM participant_profiles
       WHERE owner_id = $1 AND auction_status = 'SOLD'
       ORDER BY updated_at DESC`,
      [teamId]
    ),
    query<AuctionRow>(
      "SELECT * FROM auctions WHERE status IN ('LIVE', 'PAUSED') ORDER BY queue_order ASC LIMIT 1"
    ),
    query<{
      id: string;
      action: string;
      entity_id: string;
      details: Record<string, unknown>;
      timestamp: string;
    }>(
      `SELECT id, action, entity_id, details, timestamp
       FROM audit_logs
       WHERE entity_type = 'AuctionActivity'
         AND (details->>'teamId' = $1::text OR actor_id = $1::uuid)
       ORDER BY timestamp DESC
       LIMIT 20`,
      [teamId]
    ),
    getAuthoritativeServerTime(),
  ]);

  const active = activeRes.rows[0] ?? null;
  const currentPlayer = active ? await getStoredParticipantWithStats(active.participant_id) : null;

  return {
    team: teamRes.rows[0] ?? { id: teamId, name: "Team", email: "", role: "TEAM_MANAGEMENT" },
    wallet,
    purchasedPlayers: playersRes.rows.map((p) => ({
      id: p.id,
      playerCode: p.participant_id,
      displayName: p.display_name,
      avatar: p.avatar,
      acquiredPriceKp: p.acquired_price,
      acquiredAt: p.updated_at,
    })),
    currentAuction: active
      ? {
          auctionId: active.id,
          status: toV1Status(active.status),
          currentPlayer,
          currentBidKp: active.current_bid,
          biddingDeadlineAt: active.ends_at,
        }
      : null,
    recentActivity: activityRes.rows.map((a) => ({
      id: a.id,
      activityType: a.action,
      auctionId: a.entity_id,
      message: typeof a.details?.message === "string" ? a.details.message : a.action,
      createdAt: a.timestamp,
    })),
    serverTime: serverTime.toISOString(),
  };
}

export async function getTeamPlayersPaginated(teamId: string, limit: number, offset: number) {
  const [itemsRes, countRes] = await Promise.all([
    query<{
      id: string;
      participant_id: string;
      display_name: string;
      avatar: string;
      acquired_price: number;
      codeforces_handle: string;
      codechef_handle: string;
      leetcode_handle: string;
      updated_at: string;
    }>(
      `SELECT id, participant_id, display_name, avatar, acquired_price,
              codeforces_handle, codechef_handle, leetcode_handle, updated_at
       FROM participant_profiles
       WHERE owner_id = $1 AND auction_status = 'SOLD'
       ORDER BY updated_at DESC
       LIMIT $2 OFFSET $3`,
      [teamId, limit, offset]
    ),
    query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM participant_profiles WHERE owner_id = $1 AND auction_status = 'SOLD'",
      [teamId]
    ),
  ]);

  return {
    items: itemsRes.rows.map((p) => ({
      id: p.id,
      playerCode: p.participant_id,
      displayName: p.display_name,
      avatar: p.avatar,
      acquiredPriceKp: p.acquired_price,
      codeforcesHandle: p.codeforces_handle,
      codechefHandle: p.codechef_handle,
      leetcodeHandle: p.leetcode_handle,
      acquiredAt: p.updated_at,
    })),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function getTeamStatisticsData(teamId: string) {
  const [wallet, aggRes, statsRes] = await Promise.all([
    getTeamWalletSummary(teamId),
    query<{
      player_count: string;
      avg_price: string | null;
      max_price: string | null;
    }>(
      `SELECT COUNT(*)::text AS player_count,
              ROUND(AVG(acquired_price))::text AS avg_price,
              MAX(acquired_price)::text AS max_price
       FROM participant_profiles
       WHERE owner_id = $1 AND auction_status = 'SOLD'`,
      [teamId]
    ),
    query<{
      platform: string;
      current_rating: number | null;
      total_solved: number | null;
    }>(
      `SELECT ps.platform, ps.current_rating, ps.total_solved
       FROM platform_stats ps
       JOIN participant_profiles p ON p.id = ps.participant_id
       WHERE p.owner_id = $1 AND p.auction_status = 'SOLD'`,
      [teamId]
    ),
  ]);

  let cfSum = 0;
  let cfCount = 0;
  let totalSolvedAcrossPlatforms = 0;
  for (const s of statsRes.rows) {
    if (s.platform === "CODEFORCES" && s.current_rating) {
      cfSum += s.current_rating;
      cfCount += 1;
    }
    totalSolvedAcrossPlatforms += s.total_solved ?? 0;
  }

  const agg = aggRes.rows[0];
  return {
    teamId,
    wallet,
    totalPlayersPurchased: Number(agg?.player_count ?? 0),
    averagePurchasePriceKp: agg?.avg_price ? Number(agg.avg_price) : 0,
    highestPurchasePriceKp: agg?.max_price ? Number(agg.max_price) : 0,
    averageCodeforcesRating: cfCount > 0 ? Math.round(cfSum / cfCount) : null,
    totalSolvedAcrossPlatforms,
  };
}

export async function getTeamTransactionsForWorkspace(teamId: string, limit: number, offset: number) {
  return getTeamTransactionsPaginated(teamId, limit, offset);
}
