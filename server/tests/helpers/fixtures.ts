import bcrypt from "bcryptjs";
import request from "supertest";
import type { Express } from "express";
import { query } from "../../src/config/db.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import { createPlayerProfile } from "../../src/services/admin-data.service.js";

export async function provisionTestTeamSchema(): Promise<void> {
  await query("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check");
  await query(
    "ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'OWNER', 'TEAM_MANAGEMENT', 'PARTICIPANT'))"
  );
  await query(`
    CREATE TABLE IF NOT EXISTS team_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      team_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      membership_role TEXT NOT NULL DEFAULT 'MANAGER',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (team_id, user_id)
    )
  `);
  resetAuthRepoSchemaCache();
}

export async function resetTestDatabase(): Promise<void> {
  try {
    await query("DELETE FROM team_members");
  } catch {
    // team_members may not exist in suites that didn't call provisionTestTeamSchema
  }
  await query("DELETE FROM audit_logs");
  await query("DELETE FROM wallet_transactions");
  await query("DELETE FROM bids");
  await query("DELETE FROM auctions");
  await query("DELETE FROM platform_stats");
  await query("DELETE FROM owner_wallets");
  await query("DELETE FROM participant_profiles");
  await query("DELETE FROM event_settings");
  await query("DELETE FROM users");

  await query(
    `INSERT INTO event_settings (key, event_status, auction_enabled, default_starting_bid, minimum_increment, auction_duration_seconds)
     VALUES ('singleton', 'LIVE_AUCTION', TRUE, 500, 100, 10)`
  );
}

export async function seedCoreActors(app: Express) {
  const hash = await bcrypt.hash("Pass1234!", 10);

  const adminId = (
    await query<{ id: string }>(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@fix.local', $1, 'ADMIN') RETURNING id",
      [hash]
    )
  ).rows[0].id;

  const ownerId = (
    await query<{ id: string }>(
      "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@fix.local', $1, 'OWNER', 1) RETURNING id",
      [hash]
    )
  ).rows[0].id;
  await createInitialWallet(ownerId, 5000, adminId);

  const teamId = (
    await query<{ id: string }>(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Team Alpha', 'tm@fix.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
      [hash]
    )
  ).rows[0].id;
  await createInitialWallet(teamId, 5000, adminId);
  await query(
    "INSERT INTO team_members (team_id, user_id, membership_role, is_active) VALUES ($1, $1, 'MANAGER', TRUE)",
    [teamId]
  );

  const player = await createPlayerProfile(
    {
      name: "Fixture Player",
      email: "player@fix.local",
      password: "Pass1234!",
      codeforcesHandle: "fix_cf",
      profileVerified: true,
    },
    adminId
  );

  const login = async (email: string) => {
    const res = await request(app)
      .post("/api/v1/auth/session")
      .send({ email, password: "Pass1234!" });
    return res.headers["set-cookie"][0].split(";")[0];
  };

  return {
    adminId,
    ownerId,
    teamId,
    playerId: String(player.id),
    adminCookie: await login("admin@fix.local"),
    ownerCookie: await login("owner@fix.local"),
    teamCookie: await login("tm@fix.local"),
    participantCookie: await login("player@fix.local"),
  };
}
