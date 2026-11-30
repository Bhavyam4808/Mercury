import { query } from "../config/db.js";

export type UserRole = "ADMIN" | "OWNER" | "TEAM_MANAGEMENT" | "PARTICIPANT";

export interface AuthUserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  owner_number: number | null;
  is_active: boolean;
}

export interface TeamMembership {
  teamId: string;
  membershipRole: string;
}

let hasTeamMembersTable: boolean | null = null;

async function checkTeamMembersTableExists(): Promise<boolean> {
  if (hasTeamMembersTable !== null) return hasTeamMembersTable;
  try {
    const { rows } = await query<{ reg: string | null }>(
      "SELECT to_regclass('public.team_members')::text AS reg"
    );
    hasTeamMembersTable = Boolean(rows[0]?.reg);
  } catch {
    hasTeamMembersTable = false;
  }
  return hasTeamMembersTable;
}

export function resetAuthRepoSchemaCache(): void {
  hasTeamMembersTable = null;
}

export async function findUserById(userId: string): Promise<AuthUserRow | null> {
  const { rows } = await query<AuthUserRow>(
    "SELECT id, name, email, role, owner_number, is_active FROM users WHERE id = $1",
    [userId]
  );
  return rows[0] ?? null;
}

export async function findUserByEmail(email: string): Promise<(AuthUserRow & { password_hash: string }) | null> {
  const { rows } = await query<AuthUserRow & { password_hash: string }>(
    "SELECT id, name, email, password_hash, role, owner_number, is_active FROM users WHERE email = $1",
    [email.toLowerCase()]
  );
  return rows[0] ?? null;
}

export async function updateUserRole(userId: string, role: UserRole): Promise<AuthUserRow | null> {
  const { rows } = await query<AuthUserRow>(
    `UPDATE users SET role = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING id, name, email, role, owner_number, is_active`,
    [role, userId]
  );
  return rows[0] ?? null;
}

/**
 * Derives active team membership strictly from PostgreSQL.
 * Uses `team_members` when present (see docs/server/DB_HANDOFF.md),
 * or falls back to legacy `owner_number` mapping for OWNER bidding accounts.
 */
export async function getActiveTeamMembership(user: AuthUserRow): Promise<TeamMembership | null> {
  if (await checkTeamMembersTableExists()) {
    const { rows } = await query<{ team_id: string; membership_role: string }>(
      `SELECT team_id, membership_role
       FROM team_members
       WHERE user_id = $1 AND is_active = TRUE
       LIMIT 1`,
      [user.id]
    );
    if (rows[0]) {
      return {
        teamId: rows[0].team_id,
        membershipRole: rows[0].membership_role,
      };
    }
    return null;
  }

  // Legacy schema fallback: an active OWNER with owner_number represents their own team
  if (user.role === "OWNER" && user.owner_number !== null) {
    return {
      teamId: user.id,
      membershipRole: "OWNER_MANAGER",
    };
  }

  return null;
}
