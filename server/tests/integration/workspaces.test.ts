import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 8: Owner & Team Workspace APIs", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let team1Cookie: string;
  let team2Cookie: string;

  let adminId: string;
  let ownerId: string;
  let team1Id: string;
  let team2Id: string;
  let player1Id: string;
  let player2Id: string;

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

    await query(
      `INSERT INTO event_settings (key, event_status, auction_enabled, default_starting_bid, minimum_increment, auction_duration_seconds)
       VALUES ('singleton', 'LIVE_AUCTION', TRUE, 500, 100, 10)`
    );

    const hash = await bcrypt.hash("Pass1234!", 10);
    adminId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@ws.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    ownerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@ws.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(ownerId, 5000, adminId);

    team1Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Team Alpha', 't1@ws.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(team1Id, 5000, adminId);
    await query(
      "INSERT INTO team_members (team_id, user_id, membership_role, is_active) VALUES ($1, $1, 'MANAGER', TRUE)",
      [team1Id]
    );

    team2Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Team Beta', 't2@ws.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(team2Id, 5000, adminId);
    await query(
      "INSERT INTO team_members (team_id, user_id, membership_role, is_active) VALUES ($1, $1, 'MANAGER', TRUE)",
      [team2Id]
    );

    const p1u = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P1', 'p1@ws.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;
    const p2u = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P2', 'p2@ws.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    player1Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-801', 'Alpha Star', TRUE, 'AVAILABLE') RETURNING id`,
        [p1u]
      )
    ).rows[0].id;

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, current_rating, total_solved, sync_status)
       VALUES ($1, 'CODEFORCES', 'alpha_star', 1950, 420, 'SYNCED')`,
      [player1Id]
    );

    player2Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-802', 'Beta Star', TRUE, 'AVAILABLE') RETURNING id`,
        [p2u]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@ws.local");
    ownerCookie = await login("owner@ws.local");
    team1Cookie = await login("t1@ws.local");
    team2Cookie = await login("t2@ws.local");
  });

  it("enforces role scoping and blocks cross-team private data access", async () => {
    // Admin and Team Management cannot access /api/v1/owner/*
    expect((await request(app).get("/api/v1/owner/dashboard").set("Cookie", adminCookie)).status).toBe(403);
    expect((await request(app).get("/api/v1/owner/dashboard").set("Cookie", team1Cookie)).status).toBe(403);
    expect((await request(app).get("/api/v1/owner/auction-activity").set("Cookie", team1Cookie)).status).toBe(403);
    expect((await request(app).get("/api/v1/owner/transactions").set("Cookie", adminCookie)).status).toBe(403);

    // Owner and Admin cannot access /api/v1/team/*
    expect((await request(app).get("/api/v1/team/workspace").set("Cookie", ownerCookie)).status).toBe(403);
    expect((await request(app).get("/api/v1/team/workspace").set("Cookie", adminCookie)).status).toBe(403);

    // Team 1 cannot access Team 2's private wallet or transactions
    const crossWallet = await request(app)
      .get(`/api/v1/teams/${team2Id}/wallet`)
      .set("Cookie", team1Cookie);
    expect(crossWallet.status).toBe(403);
    expect(crossWallet.body.error.code).toBe("FORBIDDEN");

    const crossTx = await request(app)
      .get(`/api/v1/teams/${team2Id}/transactions`)
      .set("Cookie", team1Cookie);
    expect(crossTx.status).toBe(403);

    // Passing ?teamId=team2Id to /api/v1/team/workspace still returns Team 1's own data
    const ws = await request(app)
      .get(`/api/v1/team/workspace?teamId=${team2Id}`)
      .set("Cookie", team1Cookie);
    expect(ws.status).toBe(200);
    expect(ws.body.data.team.id).toBe(team1Id);
    expect(ws.body.data.wallet.teamId).toBe(team1Id);
  });

  it("returns accurate Owner dashboard, Team workspace, pagination, and results after simulated auction", async () => {
    const a1 = (
      await request(app)
        .post("/api/v1/auctions")
        .set("Cookie", adminCookie)
        .send({ participantId: player1Id, startingBidKp: 500, minimumIncrementKp: 100, queueOrder: 1 })
    ).body.data.auction.id as string;

    const a2 = (
      await request(app)
        .post("/api/v1/auctions")
        .set("Cookie", adminCookie)
        .send({ participantId: player2Id, startingBidKp: 500, minimumIncrementKp: 100, queueOrder: 2 })
    ).body.data.auction.id as string;

    await request(app).post(`/api/v1/auctions/${a1}/prepare`).set("Cookie", adminCookie);
    await request(app).post(`/api/v1/auctions/${a2}/prepare`).set("Cookie", adminCookie);

    // Start a1, Team 1 wins at 800 KP, end a1
    await request(app).post(`/api/v1/auctions/${a1}/start`).set("Cookie", ownerCookie);
    await request(app)
      .post(`/api/v1/auctions/${a1}/bids`)
      .set("Cookie", team1Cookie)
      .send({ amount_kp: 800, idempotency_key: "ws-bid-1" });
    await request(app).post(`/api/v1/auctions/${a1}/end`).set("Cookie", ownerCookie);

    // Start a2, no bids -> end -> UNSOLD
    await request(app).post(`/api/v1/auctions/${a2}/start`).set("Cookie", ownerCookie);
    await request(app).post(`/api/v1/auctions/${a2}/end`).set("Cookie", ownerCookie);

    // Owner dashboard
    const dash = await request(app).get("/api/v1/owner/dashboard").set("Cookie", ownerCookie);
    expect(dash.status).toBe(200);
    expect(dash.body.data.overview).toEqual({
      totalPlayers: 2,
      soldPlayers: 1,
      unsoldPlayers: 1,
      remainingPlayers: 0,
    });
    expect(dash.body.data.assignments).toHaveLength(1);
    expect(dash.body.data.assignments[0].final_price_kp).toBe(800);

    // Paginated owner activity & filtered transactions
    const act = await request(app)
      .get("/api/v1/owner/auction-activity?page=1&limit=2")
      .set("Cookie", ownerCookie);
    expect(act.status).toBe(200);
    expect(act.body.data.items.length).toBeLessThanOrEqual(2);
    expect(act.body.data.total).toBeGreaterThanOrEqual(4);

    const tx = await request(app)
      .get(`/api/v1/owner/transactions?teamId=${team1Id}&type=AUCTION_SETTLEMENT`)
      .set("Cookie", ownerCookie);
    expect(tx.status).toBe(200);
    expect(tx.body.data.items).toHaveLength(1);
    expect(tx.body.data.items[0].amountKp).toBe(-800);

    // Team 1 workspace, players, transactions, statistics
    const t1Ws = await request(app).get("/api/v1/team/workspace").set("Cookie", team1Cookie);
    expect(t1Ws.status).toBe(200);
    expect(t1Ws.body.data.wallet.availableKp).toBe(4200);
    expect(t1Ws.body.data.wallet.spentKp).toBe(800);
    expect(t1Ws.body.data.purchasedPlayers).toHaveLength(1);

    const t1Players = await request(app).get("/api/v1/team/players").set("Cookie", team1Cookie);
    expect(t1Players.status).toBe(200);
    expect(t1Players.body.data.items[0].playerCode).toBe("KZ-801");

    const t1Tx = await request(app).get("/api/v1/team/transactions?page=1&limit=5").set("Cookie", team1Cookie);
    expect(t1Tx.status).toBe(200);
    expect(t1Tx.body.data.total).toBe(3); // INITIAL_ALLOCATION, BID_DEDUCTION, AUCTION_SETTLEMENT

    const t1Stats = await request(app).get("/api/v1/team/statistics").set("Cookie", team1Cookie);
    expect(t1Stats.status).toBe(200);
    expect(t1Stats.body.data.totalPlayersPurchased).toBe(1);
    expect(t1Stats.body.data.averagePurchasePriceKp).toBe(800);
    expect(t1Stats.body.data.averageCodeforcesRating).toBe(1950);
    expect(t1Stats.body.data.totalSolvedAcrossPlatforms).toBe(420);

    // Team 2 still has 0 players and 5000 KP
    const t2Stats = await request(app).get("/api/v1/team/statistics").set("Cookie", team2Cookie);
    expect(t2Stats.body.data.totalPlayersPurchased).toBe(0);
    expect(t2Stats.body.data.wallet.availableKp).toBe(5000);

    // Auction results endpoints
    const r1 = await request(app).get(`/api/v1/auctions/${a1}/results`).set("Cookie", team1Cookie);
    const r2 = await request(app).get(`/api/v1/auctions/${a2}/results`).set("Cookie", team1Cookie);
    expect(r1.body.data.outcome).toBe("SOLD");
    expect(r1.body.data.finalPriceKp).toBe(800);
    expect(r2.body.data.outcome).toBe("UNSOLD");
  });
});
