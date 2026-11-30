import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 9: Admin Data APIs (Users, Teams, Players, Audit Logs)", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let userManagerId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();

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

    app = createApp();
  });

  afterAll(async () => {
    resetAuthRepoSchemaCache();
    await disconnectDB();
  });

  beforeEach(async () => {
    await query("DELETE FROM team_members");
    await query("DELETE FROM audit_logs");
    await query("DELETE FROM wallet_transactions");
    await query("DELETE FROM bids");
    await query("DELETE FROM auctions");
    await query("DELETE FROM platform_stats");
    await query("DELETE FROM owner_wallets");
    await query("DELETE FROM participant_profiles");
    await query("DELETE FROM event_settings");
    await query("DELETE FROM users");

    const hash = await bcrypt.hash("Pass1234!", 10);
    await query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@data.local', $1, 'ADMIN')",
      [hash]
    );
    await query(
      "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@data.local', $1, 'OWNER', 1)",
      [hash]
    );
    userManagerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Manager One', 'mgr@data.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@data.local");
    ownerCookie = await login("owner@data.local");
  });

  it("manages users with filtering, pagination, and role enforcement", async () => {
    const listRes = await request(app)
      .get("/api/v1/users?role=TEAM_MANAGEMENT&page=1&limit=10")
      .set("Cookie", adminCookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items).toHaveLength(1);
    expect(listRes.body.data.items[0].email).toBe("mgr@data.local");

    // Owner cannot list or patch users
    expect((await request(app).get("/api/v1/users").set("Cookie", ownerCookie)).status).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/users/${userManagerId}`)
          .set("Cookie", ownerCookie)
          .send({ name: "Hack" })
      ).status
    ).toBe(403);

    // Admin updates user name (audited)
    const patchRes = await request(app)
      .patch(`/api/v1/users/${userManagerId}`)
      .set("Cookie", adminCookie)
      .send({ name: "Manager Updated" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.user.name).toBe("Manager Updated");

    // Validation failure on bad UUID
    const badId = await request(app).get("/api/v1/users/not-a-uuid").set("Cookie", adminCookie);
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe("INVALID_INPUT");
  });

  it("manages teams and enforces one active team per member", async () => {
    const t1Res = await request(app)
      .post("/api/v1/teams")
      .set("Cookie", adminCookie)
      .send({ name: "Team A", email: "teama@data.local", initialBalance: 2000 });
    expect(t1Res.status).toBe(201);
    const t1Id = t1Res.body.data.team.id as string;

    const t2Res = await request(app)
      .post("/api/v1/teams")
      .set("Cookie", adminCookie)
      .send({ name: "Team B", email: "teamb@data.local", initialBalance: 2000 });
    const t2Id = t2Res.body.data.team.id as string;

    // Assign manager to Team A
    const addRes = await request(app)
      .post(`/api/v1/teams/${t1Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "MANAGER" });
    expect(addRes.status).toBe(201);

    // Assigning same user to Team B is blocked (one active team per user)
    const dupAdd = await request(app)
      .post(`/api/v1/teams/${t2Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "MANAGER" });
    expect(dupAdd.status).toBe(409);

    // Remove from Team A, then assign to Team B succeeds
    const remRes = await request(app)
      .delete(`/api/v1/teams/${t1Id}/members/${userManagerId}`)
      .set("Cookie", adminCookie);
    expect(remRes.status).toBe(200);

    const addB = await request(app)
      .post(`/api/v1/teams/${t2Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "CAPTAIN" });
    expect(addB.status).toBe(201);

    // Owner cannot create/edit teams
    expect(
      (
        await request(app)
          .post("/api/v1/teams")
          .set("Cookie", ownerCookie)
          .send({ name: "X", email: "x@data.local" })
      ).status
    ).toBe(403);
  });

  it("manages players, filters/pagination, avatar file validation, and safe delete rules", async () => {
    const p1Res = await request(app)
      .post("/api/v1/players")
      .set("Cookie", adminCookie)
      .send({ name: "Coder One", email: "c1@data.local", codeforcesHandle: "c1_cf", profileVerified: true });
    expect(p1Res.status).toBe(201);
    const p1Id = p1Res.body.data.player.id as string;

    const p2Res = await request(app)
      .post("/api/v1/players")
      .set("Cookie", adminCookie)
      .send({ name: "Coder Two", email: "c2@data.local", profileVerified: false });
    const p2Id = p2Res.body.data.player.id as string;

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, current_rating, sync_status)
       VALUES ($1, 'CODEFORCES', 'c1_cf', 2100, 'SYNCED')`,
      [p1Id]
    );

    // Filter by platform & minRating & eligible
    const filtered = await request(app)
      .get("/api/v1/players?platform=CODEFORCES&minRating=2000&eligible=true")
      .set("Cookie", ownerCookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items).toHaveLength(1);
    expect(filtered.body.data.items[0].id).toBe(p1Id);

    // Non-image avatar upload rejected
    const badAvatar = await request(app)
      .post(`/api/v1/players/${p1Id}/avatar`)
      .set("Cookie", adminCookie)
      .attach("avatar", Buffer.from("not an image"), {
        filename: "test.txt",
        contentType: "text/plain",
      });
    expect(badAvatar.status).toBe(400);

    // Player 2 has NO auction history -> hard delete
    const hardDel = await request(app)
      .delete(`/api/v1/players/${p2Id}`)
      .set("Cookie", adminCookie);
    expect(hardDel.status).toBe(200);
    expect(hardDel.body.data).toEqual({ deleted: true, softDeleted: false });

    // Player 1 gets an auction -> soft delete
    await query(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds)
       VALUES ($1, 'COMPLETED', 500, 0, 100, 10)`,
      [p1Id]
    );
    const softDel = await request(app)
      .delete(`/api/v1/players/${p1Id}`)
      .set("Cookie", adminCookie);
    expect(softDel.status).toBe(200);
    expect(softDel.body.data).toEqual({ deleted: true, softDeleted: true });

    const p1After = await request(app).get(`/api/v1/players/${p1Id}`).set("Cookie", adminCookie);
    expect(p1After.body.data.player.auctionStatus).toBe("WITHDRAWN");
    expect(p1After.body.data.player.profileVerified).toBe(false);

    // Paginated audit logs
    const audits = await request(app)
      .get("/api/v1/admin/audit-logs?page=1&limit=5")
      .set("Cookie", adminCookie);
    expect(audits.status).toBe(200);
    expect(audits.body.data.items.length).toBeLessThanOrEqual(5);
    expect(audits.body.data.total).toBeGreaterThanOrEqual(4);
  });
});
