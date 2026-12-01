import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 5: Atomic Bidding Service & 20+ Concurrent Bidders", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let adminId: string;
  let playerId: string;
  let auctionId: string;

  const teams: Array<{ id: string; userId: string; cookie: string }> = [];

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();

    // Provision TEAM_MANAGEMENT role + team_members in the in-memory test DB (matches DB_HANDOFF.md)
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
    teams.length = 0;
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
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@bid.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    await query(
      "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@bid.local', $1, 'OWNER', 1)",
      [hash]
    );

    const pUserId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Player', 'player@bid.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    playerId = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-501', 'Player Bid', TRUE, 'AVAILABLE') RETURNING id`,
        [pUserId]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@bid.local");
    ownerCookie = await login("owner@bid.local");

    // Create 22 TEAM_MANAGEMENT users, each with their own wallet
    for (let i = 1; i <= 22; i++) {
      const uId = (
        await query<{ id: string }>(
          `INSERT INTO users (name, email, password_hash, role)
           VALUES ($1, $2, $3, 'TEAM_MANAGEMENT') RETURNING id`,
          [`Team ${i}`, `team${i}@bid.local`, hash]
        )
      ).rows[0].id;
      await createInitialWallet(uId, i === 22 ? 400 : 5000, adminId);
      await query(
        "INSERT INTO team_members (team_id, user_id, membership_role, is_active) VALUES ($1, $1, 'MANAGER', TRUE)",
        [uId]
      );
      const cookie = await login(`team${i}@bid.local`);
      teams.push({ id: uId, userId: uId, cookie });
    }

    // Create, prepare, and start auction
    const createRes = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: playerId, startingBidKp: 500, minimumIncrementKp: 100, durationSeconds: 10 });
    expect(createRes.status).toBe(201);
    auctionId = createRes.body.data.auction.id;

    // Give owner a wallet so prepare precondition passes
    const ownerRow = await query<{ id: string }>("SELECT id FROM users WHERE email = 'owner@bid.local'");
    await createInitialWallet(ownerRow.rows[0].id, 1000, adminId);

    const prepRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/prepare`)
      .set("Cookie", adminCookie);
    expect(prepRes.status).toBe(200);

    const startRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/start`)
      .set("Cookie", ownerCookie);
    expect(startRes.status).toBe(200);
  });

  it("handles 22 simultaneous bidders with gap-free sequences, no negative balances, and exact highest bid", async () => {
    // 21 teams with 5000 KP bid concurrently at staggered/competing amounts
    const bidders = teams.slice(0, 21);
    const responses = await Promise.all(
      bidders.map((t, idx) =>
        request(app)
          .post(`/api/v1/auctions/${auctionId}/bids`)
          .set("Cookie", t.cookie)
          .send({
            amount_kp: 500 + (idx % 5) * 100,
            idempotency_key: `concurrent-${t.id}-${idx}`,
          })
      )
    );

    const accepted = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status === 400);
    expect(accepted.length).toBeGreaterThanOrEqual(1);
    expect(accepted.length + rejected.length).toBe(21);

    // Every accepted bid must have a unique, gap-free bidSequence 1..accepted.length
    const sequences = accepted.map((r) => r.body.data.bid.bidSequence as number).sort((a, b) => a - b);
    expect(sequences).toEqual(Array.from({ length: accepted.length }, (_, i) => i + 1));

    // Every accepted bid amount must be strictly increasing (at most 1 accepted bid per amount)
    const amounts = accepted.map((r) => r.body.data.bid.amountKp as number);
    expect(new Set(amounts).size).toBe(amounts.length);

    // Verify wallet invariants across all 22 teams: no negative balances, total reserved === current_bid
    const { rows: wallets } = await query<{ balance: number; reserved_balance: number }>(
      "SELECT balance, reserved_balance FROM owner_wallets"
    );
    for (const w of wallets) {
      expect(w.balance).toBeGreaterThanOrEqual(0);
      expect(w.reserved_balance).toBeGreaterThanOrEqual(0);
      expect(w.reserved_balance).toBeLessThanOrEqual(w.balance);
    }

    const { rows: aRows } = await query<{ current_bid: number }>(
      "SELECT current_bid FROM auctions WHERE id = $1",
      [auctionId]
    );
    const totalReserved = wallets.reduce((sum, w) => sum + w.reserved_balance, 0);
    expect(totalReserved).toBe(aRows[0].current_bid);
    expect(aRows[0].current_bid).toBe(Math.max(...amounts));
  });

  it("enforces exact error codes, idempotency, immutable bids, 10s deadline reset, and role/team guards", async () => {
    const team1 = teams[0];
    const team2 = teams[1];
    const poorTeam = teams[21]; // 400 KP

    // Owner and Admin cannot bid on v1
    const ownerBid = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", ownerCookie)
      .send({ amount_kp: 500, idempotency_key: "owner-try-1" });
    expect(ownerBid.status).toBe(403);
    expect(ownerBid.body.error.code).toBe("FORBIDDEN");

    const adminBid = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", adminCookie)
      .send({ amount_kp: 500, idempotency_key: "admin-try-1" });
    expect(adminBid.status).toBe(403);

    // Another team's ID in the body is rejected
    const spoofTeam = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ teamId: team2.id, amount_kp: 500, idempotency_key: "spoof-1" });
    expect(spoofTeam.status).toBe(403);

    // Insufficient KP -> INSUFFICIENT_KP
    const poorRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", poorTeam.cookie)
      .send({ amount_kp: 500, idempotency_key: "poor-1" });
    expect(poorRes.status).toBe(400);
    expect(poorRes.body.error.code).toBe("INSUFFICIENT_KP");

    // Below starting bid -> BID_TOO_LOW
    const lowRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 400, idempotency_key: "low-1" });
    expect(lowRes.status).toBe(400);
    expect(lowRes.body.error.code).toBe("BID_TOO_LOW");

    // Valid first bid -> accepted, bidSequence = 1, deadline reset to +10s
    const bid1 = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 500, idempotency_key: "valid-1" });
    expect(bid1.status).toBe(201);
    expect(bid1.body.data.bid.bidSequence).toBe(1);
    const deadlineAfterBid1 = bid1.body.data.auction.biddingDeadlineAt;

    // Duplicate idempotency_key -> returns original bid, no deadline reset, no double reserve
    const dupBid1 = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 500, idempotency_key: "valid-1" });
    expect(dupBid1.status).toBe(200);
    expect(dupBid1.body.data.deduplicated).toBe(true);
    expect(dupBid1.body.data.auction.biddingDeadlineAt).toBe(deadlineAfterBid1);

    // Team 2 outbids at 600 KP -> bidSequence = 2, bids rows remain immutable ('ACCEPTED')
    const bid2 = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team2.cookie)
      .send({ amount_kp: 600, idempotency_key: "valid-2" });
    expect(bid2.status).toBe(201);
    expect(bid2.body.data.bid.bidSequence).toBe(2);

    const { rows: bidRows } = await query<{ status: string }>(
      "SELECT status FROM bids WHERE auction_id = $1",
      [auctionId]
    );
    expect(bidRows.every((b) => b.status === "ACCEPTED")).toBe(true);

    // Pause -> AUCTION_PAUSED
    await request(app).post(`/api/v1/auctions/${auctionId}/pause`).set("Cookie", ownerCookie);
    const pausedBid = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 700, idempotency_key: "paused-1" });
    expect(pausedBid.status).toBe(400);
    expect(pausedBid.body.error.code).toBe("AUCTION_PAUSED");

    // Resume -> expire deadline -> BID_DEADLINE_EXPIRED
    await request(app).post(`/api/v1/auctions/${auctionId}/resume`).set("Cookie", ownerCookie);
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 2000).toISOString(),
      auctionId,
    ]);
    const expiredBid = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 700, idempotency_key: "expired-1" });
    expect(expiredBid.status).toBe(400);
    expect(expiredBid.body.error.code).toBe("BID_DEADLINE_EXPIRED");

    // End auction -> AUCTION_COMPLETED
    await request(app).post(`/api/v1/auctions/${auctionId}/end`).set("Cookie", ownerCookie);
    const completedBid = await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set("Cookie", team1.cookie)
      .send({ amount_kp: 700, idempotency_key: "completed-1" });
    expect(completedBid.status).toBe(400);
    expect(completedBid.body.error.code).toBe("AUCTION_COMPLETED");
  });

  it("maintains invariants across 3 repeated rounds of 21 simultaneous bidders", async () => {
    const bidders = teams.slice(0, 21);
    let runningBase = 500;

    for (let round = 1; round <= 3; round++) {
      const roundResponses = await Promise.all(
        bidders.map((t, idx) =>
          request(app)
            .post(`/api/v1/auctions/${auctionId}/bids`)
            .set("Cookie", t.cookie)
            .send({
              amount_kp: runningBase + (idx % 4) * 100,
              idempotency_key: `round-${round}-${t.id}`,
            })
        )
      );
      const accepted = roundResponses.filter((r) => r.status === 201);
      expect(accepted.length).toBeGreaterThanOrEqual(1);
      const maxThisRound = Math.max(...accepted.map((r) => r.body.data.bid.amountKp as number));
      runningBase = maxThisRound + 100;
    }

    const { rows: allBids } = await query<{ amount: number }>(
      "SELECT amount FROM bids WHERE auction_id = $1 ORDER BY timestamp ASC, id ASC",
      [auctionId]
    );
    for (let i = 1; i < allBids.length; i++) {
      expect(allBids[i].amount).toBeGreaterThan(allBids[i - 1].amount);
    }

    const { rows: wallets } = await query<{ balance: number; reserved_balance: number }>(
      "SELECT balance, reserved_balance FROM owner_wallets"
    );
    const totalReserved = wallets.reduce((s, w) => s + w.reserved_balance, 0);
    const { rows: aRows } = await query<{ current_bid: number }>(
      "SELECT current_bid FROM auctions WHERE id = $1",
      [auctionId]
    );
    expect(totalReserved).toBe(aRows[0].current_bid);
  });
});
