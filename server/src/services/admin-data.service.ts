import bcrypt from "bcryptjs";
import { query, withTransaction } from "../config/db.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { writeAuditLog } from "../repositories/auditRepository.js";
import { createInitialWallet } from "./wallet.service.js";
import { getEventSettings } from "./settingsService.js";
import type { UserRole } from "../repositories/authRepository.js";

async function hasTeamMembersTable(): Promise<boolean> {
  const { rows } = await query<{ reg: string | null }>(
    "SELECT to_regclass('public.team_members')::text AS reg"
  );
  return Boolean(rows[0]?.reg);
}

// ---------------- USERS ----------------

export async function listUsersPaginated(params: {
  limit: number;
  offset: number;
  role?: UserRole;
  isActive?: boolean;
  search?: string;
}) {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params.role) {
    args.push(params.role);
    conditions.push(`role = $${args.length}`);
  }
  if (typeof params.isActive === "boolean") {
    args.push(params.isActive);
    conditions.push(`is_active = $${args.length}`);
  }
  if (params.search && params.search.trim()) {
    args.push(`%${params.search.trim()}%`);
    const idx = args.length;
    conditions.push(`(name ILIKE $${idx} OR email ILIKE $${idx})`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limitIdx = args.length + 1;
  const offsetIdx = args.length + 2;

  const [itemsRes, countRes] = await Promise.all([
    query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      owner_number: number | null;
      is_active: boolean;
      created_at: string;
    }>(
      `SELECT id, name, email, role, owner_number, is_active, created_at
       FROM users ${where}
       ORDER BY created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...args, params.limit, params.offset]
    ),
    query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users ${where}`, args),
  ]);

  return {
    items: itemsRes.rows,
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function updateUserProfileByAdmin(
  userId: string,
  updates: { name?: string; isActive?: boolean },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const existingRes = await query<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    is_active: boolean;
  }>("SELECT id, name, email, role, is_active FROM users WHERE id = $1", [userId]);
  const existing = existingRes.rows[0];
  if (!existing) throw new AppError("User not found", 404, ERROR_CODES.NOT_FOUND);

  const { rows } = await query<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    is_active: boolean;
  }>(
    `UPDATE users
     SET name = COALESCE($1, name),
         is_active = COALESCE($2, is_active),
         updated_at = NOW()
     WHERE id = $3
     RETURNING id, name, email, role, is_active`,
    [updates.name ?? null, updates.isActive ?? null, userId]
  );

  await writeAuditLog({
    action: "USER_UPDATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "User",
    entityId: userId,
    previousValue: { name: existing.name, isActive: existing.is_active },
    newValue: { name: rows[0].name, isActive: rows[0].is_active },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return rows[0];
}

// ---------------- TEAMS & MEMBERS ----------------

export async function createTeamAccount(
  input: {
    name: string;
    email: string;
    password?: string;
    ownerNumber?: number;
    initialBalance?: number;
  },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const settings = await getEventSettings();
  const passwordHash = await bcrypt.hash(input.password ?? "TeamPass123!", 10);
  const initialKp = input.initialBalance ?? settings.initialOwnerKP;

  const created = await withTransaction(async (tx) => {
    const userRes = await tx.query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      owner_number: number | null;
      is_active: boolean;
    }>(
      `INSERT INTO users (name, email, password_hash, role, owner_number, is_active)
       VALUES ($1, $2, $3, 'OWNER', $4, TRUE)
       RETURNING id, name, email, role, owner_number, is_active`,
      [input.name, input.email, passwordHash, input.ownerNumber ?? null]
    );
    const team = userRes.rows[0];
    const wallet = await createInitialWallet(team.id, initialKp, actorId, tx);
    return { team, wallet };
  });

  await writeAuditLog({
    action: "TEAM_CREATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Team",
    entityId: created.team.id,
    newValue: { name: created.team.name, initialKp },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return created;
}

export async function listTeamsForActor(params: {
  actorRole: UserRole;
  actorTeamId: string | null;
  limit: number;
  offset: number;
}) {
  if (params.actorRole === "TEAM_MANAGEMENT") {
    if (!params.actorTeamId) return { items: [], total: 0 };
    const { rows } = await query(
      `SELECT u.id, u.name, u.email, u.owner_number, u.is_active,
              w.initial_balance, w.balance, w.reserved_balance, w.total_spent, w.acquired_count
       FROM users u
       LEFT JOIN owner_wallets w ON w.owner_id = u.id
       WHERE u.id = $1`,
      [params.actorTeamId]
    );
    return { items: rows, total: rows.length };
  }

  const [itemsRes, countRes] = await Promise.all([
    query(
      `SELECT u.id, u.name, u.email, u.owner_number, u.is_active,
              w.initial_balance, w.balance, w.reserved_balance, w.total_spent, w.acquired_count
       FROM users u
       LEFT JOIN owner_wallets w ON w.owner_id = u.id
       WHERE u.role IN ('OWNER', 'TEAM_MANAGEMENT')
       ORDER BY u.owner_number ASC NULLS LAST, u.name ASC
       LIMIT $1 OFFSET $2`,
      [params.limit, params.offset]
    ),
    query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE role IN ('OWNER', 'TEAM_MANAGEMENT')"
    ),
  ]);

  return {
    items: itemsRes.rows,
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function getTeamDetailsById(teamId: string) {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role, u.owner_number, u.is_active,
            w.initial_balance, w.balance, w.reserved_balance, w.total_spent, w.acquired_count
     FROM users u
     LEFT JOIN owner_wallets w ON w.owner_id = u.id
     WHERE u.id = $1`,
    [teamId]
  );
  if (!rows[0]) throw new AppError("Team not found", 404, ERROR_CODES.NOT_FOUND);
  return rows[0];
}

export async function updateTeamAccount(
  teamId: string,
  updates: { name?: string; isActive?: boolean },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const existing = await getTeamDetailsById(teamId);
  const { rows } = await query(
    `UPDATE users
     SET name = COALESCE($1, name),
         is_active = COALESCE($2, is_active),
         updated_at = NOW()
     WHERE id = $3
     RETURNING id, name, email, role, owner_number, is_active`,
    [updates.name ?? null, updates.isActive ?? null, teamId]
  );

  await writeAuditLog({
    action: "TEAM_UPDATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "Team",
    entityId: teamId,
    previousValue: { name: existing.name, isActive: existing.is_active },
    newValue: { name: rows[0].name, isActive: rows[0].is_active },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return rows[0];
}

export async function listTeamMembers(teamId: string) {
  await getTeamDetailsById(teamId);
  if (!(await hasTeamMembersTable())) {
    const { rows } = await query(
      "SELECT id AS user_id, name, email, role, is_active FROM users WHERE id = $1",
      [teamId]
    );
    return rows.map((r) => ({
      teamId,
      userId: r.user_id,
      name: r.name,
      email: r.email,
      membershipRole: "MANAGER",
      isActive: r.is_active,
    }));
  }

  const { rows } = await query(
    `SELECT tm.team_id, tm.user_id, tm.membership_role, tm.is_active, tm.joined_at,
            u.name, u.email, u.role
     FROM team_members tm
     JOIN users u ON u.id = tm.user_id
     WHERE tm.team_id = $1 AND tm.is_active = TRUE
     ORDER BY tm.joined_at ASC`,
    [teamId]
  );
  return rows;
}

export async function addTeamMember(
  teamId: string,
  input: { userId: string; membershipRole: string },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  await getTeamDetailsById(teamId);
  if (!(await hasTeamMembersTable())) {
    throw new AppError(
      "team_members table is not migrated yet; see docs/server/DB_HANDOFF.md",
      503,
      ERROR_CODES.INTERNAL_ERROR
    );
  }

  const userRes = await query<{ id: string; is_active: boolean }>(
    "SELECT id, is_active FROM users WHERE id = $1",
    [input.userId]
  );
  if (!userRes.rows[0] || !userRes.rows[0].is_active) {
    throw new AppError("Target user not found or inactive", 404, ERROR_CODES.NOT_FOUND);
  }

  // Enforce one active team per user
  const existingMem = await query<{ team_id: string }>(
    "SELECT team_id FROM team_members WHERE user_id = $1 AND is_active = TRUE",
    [input.userId]
  );
  if (existingMem.rows[0] && existingMem.rows[0].team_id !== teamId) {
    throw new AppError(
      "User is already assigned to another active team",
      409,
      ERROR_CODES.CONFLICT
    );
  }

  const { rows } = await query(
    `INSERT INTO team_members (team_id, user_id, membership_role, is_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (team_id, user_id) DO UPDATE
       SET membership_role = EXCLUDED.membership_role, is_active = TRUE
     RETURNING *`,
    [teamId, input.userId, input.membershipRole]
  );

  await writeAuditLog({
    action: "TEAM_MEMBER_ADDED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "TeamMember",
    entityId: `${teamId}:${input.userId}`,
    newValue: { teamId, userId: input.userId, membershipRole: input.membershipRole },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return rows[0];
}

export async function removeTeamMember(
  teamId: string,
  userId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  if (!(await hasTeamMembersTable())) {
    throw new AppError(
      "team_members table is not migrated yet; see docs/server/DB_HANDOFF.md",
      503,
      ERROR_CODES.INTERNAL_ERROR
    );
  }

  const { rows } = await query(
    "DELETE FROM team_members WHERE team_id = $1 AND user_id = $2 RETURNING *",
    [teamId, userId]
  );
  if (!rows[0]) {
    throw new AppError("Team member not found", 404, ERROR_CODES.NOT_FOUND);
  }

  await writeAuditLog({
    action: "TEAM_MEMBER_REMOVED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "TeamMember",
    entityId: `${teamId}:${userId}`,
    previousValue: { isActive: true },
    newValue: { isActive: false },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return rows[0];
}

// ---------------- PLAYERS ----------------

export async function createPlayerProfile(
  input: {
    name: string;
    email: string;
    password?: string;
    bio?: string;
    codeforcesHandle?: string;
    codechefHandle?: string;
    leetcodeHandle?: string;
    githubUsername?: string;
    profileVerified?: boolean;
  },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const passwordHash = await bcrypt.hash(input.password ?? "KaizenPlayer123!", 10);

  const created = await withTransaction(async (tx) => {
    const userRes = await tx.query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'PARTICIPANT', TRUE)
       RETURNING id`,
      [input.name, input.email, passwordHash]
    );
    const countRes = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM participant_profiles"
    );
    const playerCode = `KZ-${String(Number(countRes.rows[0]?.count ?? 0) + 1).padStart(3, "0")}`;

    const profRes = await tx.query(
      `INSERT INTO participant_profiles (
         user_id, participant_id, display_name, bio,
         codeforces_handle, codechef_handle, leetcode_handle, github_username, profile_verified
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        userRes.rows[0].id,
        playerCode,
        input.name,
        input.bio ?? "",
        input.codeforcesHandle ?? "",
        input.codechefHandle ?? "",
        input.leetcodeHandle ?? "",
        input.githubUsername ?? "",
        input.profileVerified ?? true,
      ]
    );
    return profRes.rows[0];
  });

  await writeAuditLog({
    action: "PLAYER_CREATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "ParticipantProfile",
    entityId: String(created.id),
    newValue: { playerCode: created.participant_id, displayName: created.display_name },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return created;
}

export async function listPlayersPaginated(params: {
  limit: number;
  offset: number;
  search?: string;
  status?: string;
  eligible?: boolean;
  platform?: string;
  minRating?: number;
}) {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params.status) {
    args.push(params.status);
    conditions.push(`p.auction_status = $${args.length}`);
  }
  if (typeof params.eligible === "boolean") {
    args.push(params.eligible);
    conditions.push(`p.profile_verified = $${args.length}`);
  }
  if (params.search && params.search.trim()) {
    args.push(`%${params.search.trim()}%`);
    const idx = args.length;
    conditions.push(
      `(p.display_name ILIKE $${idx} OR p.participant_id ILIKE $${idx} OR p.codeforces_handle ILIKE $${idx} OR p.leetcode_handle ILIKE $${idx})`
    );
  }
  if (params.platform) {
    args.push(params.platform);
    const pIdx = args.length;
    if (typeof params.minRating === "number") {
      args.push(params.minRating);
      const rIdx = args.length;
      conditions.push(
        `EXISTS (SELECT 1 FROM platform_stats ps WHERE ps.participant_id = p.id AND ps.platform = $${pIdx} AND ps.current_rating >= $${rIdx})`
      );
    } else {
      conditions.push(
        `EXISTS (SELECT 1 FROM platform_stats ps WHERE ps.participant_id = p.id AND ps.platform = $${pIdx} AND ps.handle <> '')`
      );
    }
  } else if (typeof params.minRating === "number") {
    args.push(params.minRating);
    conditions.push(
      `EXISTS (SELECT 1 FROM platform_stats ps WHERE ps.participant_id = p.id AND ps.current_rating >= $${args.length})`
    );
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limitIdx = args.length + 1;
  const offsetIdx = args.length + 2;

  const [itemsRes, countRes] = await Promise.all([
    query(
      `SELECT p.*
       FROM participant_profiles p
       ${where}
       ORDER BY p.participant_id ASC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...args, params.limit, params.offset]
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM participant_profiles p ${where}`,
      args
    ),
  ]);

  return {
    items: itemsRes.rows,
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function updatePlayerByAdmin(
  playerId: string,
  updates: {
    displayName?: string;
    bio?: string;
    codeforcesHandle?: string;
    codechefHandle?: string;
    leetcodeHandle?: string;
    githubUsername?: string;
    profileVerified?: boolean;
    auctionStatus?: "AVAILABLE" | "WITHDRAWN" | "UNSOLD";
  },
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
) {
  const existingRes = await query("SELECT * FROM participant_profiles WHERE id = $1", [playerId]);
  const existing = existingRes.rows[0];
  if (!existing) throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);

  if (existing.auction_status === "SOLD" && updates.auctionStatus) {
    throw new AppError(
      "Cannot change auction status of an already SOLD player",
      409,
      ERROR_CODES.INVALID_AUCTION_STATE
    );
  }

  const { rows } = await query(
    `UPDATE participant_profiles
     SET display_name = COALESCE($1, display_name),
         bio = COALESCE($2, bio),
         codeforces_handle = COALESCE($3, codeforces_handle),
         codechef_handle = COALESCE($4, codechef_handle),
         leetcode_handle = COALESCE($5, leetcode_handle),
         github_username = COALESCE($6, github_username),
         profile_verified = COALESCE($7, profile_verified),
         auction_status = COALESCE($8, auction_status),
         updated_at = NOW()
     WHERE id = $9
     RETURNING *`,
    [
      updates.displayName ?? null,
      updates.bio ?? null,
      updates.codeforcesHandle ?? null,
      updates.codechefHandle ?? null,
      updates.leetcodeHandle ?? null,
      updates.githubUsername ?? null,
      updates.profileVerified ?? null,
      updates.auctionStatus ?? null,
      playerId,
    ]
  );

  await writeAuditLog({
    action: "PLAYER_UPDATED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "ParticipantProfile",
    entityId: playerId,
    previousValue: {
      profileVerified: existing.profile_verified,
      auctionStatus: existing.auction_status,
    },
    newValue: {
      profileVerified: rows[0].profile_verified,
      auctionStatus: rows[0].auction_status,
    },
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return rows[0];
}

/**
 * Hard-deletes a player ONLY when they have zero auction or bid history.
 * Otherwise soft-deletes by marking WITHDRAWN, unverified, and inactive.
 */
export async function deletePlayerSafely(
  playerId: string,
  actorId: string,
  meta?: { actorRole?: string; ipAddress?: string; userAgent?: string }
): Promise<{ deleted: boolean; softDeleted: boolean }> {
  const result = await withTransaction(async (tx) => {
    const pRes = await tx.query<{ id: string; user_id: string; auction_status: string }>(
      "SELECT id, user_id, auction_status FROM participant_profiles WHERE id = $1 FOR UPDATE",
      [playerId]
    );
    const player = pRes.rows[0];
    if (!player) throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);

    const historyRes = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM auctions WHERE participant_id = $1",
      [playerId]
    );
    const hasHistory =
      Number(historyRes.rows[0]?.count ?? 0) > 0 || player.auction_status === "SOLD";

    if (hasHistory) {
      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'WITHDRAWN', profile_verified = FALSE, updated_at = NOW()
         WHERE id = $1`,
        [playerId]
      );
      await tx.query("UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1", [
        player.user_id,
      ]);
      return { deleted: true, softDeleted: true };
    }

    await tx.query("DELETE FROM participant_profiles WHERE id = $1", [playerId]);
    await tx.query("DELETE FROM users WHERE id = $1", [player.user_id]);
    return { deleted: true, softDeleted: false };
  });

  await writeAuditLog({
    action: result.softDeleted ? "PLAYER_SOFT_DELETED" : "PLAYER_HARD_DELETED",
    actorId,
    actorRole: meta?.actorRole,
    entityType: "ParticipantProfile",
    entityId: playerId,
    newValue: result,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

  return result;
}

export async function listAuditLogsPaginated(limit: number, offset: number) {
  const [itemsRes, countRes] = await Promise.all([
    query(
      `SELECT l.*, u.name AS actor_name, u.email AS actor_email, u.role AS actor_role
       FROM audit_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.timestamp DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    query<{ count: string }>("SELECT COUNT(*)::text AS count FROM audit_logs"),
  ]);

  return {
    items: itemsRes.rows,
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}
