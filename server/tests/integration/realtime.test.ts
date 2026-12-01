import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { io as ioClient, type Socket } from "socket.io-client";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { initSocket } from "../../src/socket.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 7: Socket.IO Realtime Layer & Room Authorization", () => {
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let baseUrl: string;

  let adminId: string;
  let ownerCookie: string;
  let team1Id: string;
  let team1Cookie: string;
  let team2Id: string;
  let team2Cookie: string;
  let playerId: string;
  let auctionId: string;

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
    httpServer = http.createServer(app);
    initSocket(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    resetAuthRepoSchemaCache();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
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
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@rt.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const ownerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@rt.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(ownerId, 5000, adminId);

    team1Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Team Alpha', 't1@rt.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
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
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Team Beta', 't2@rt.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(team2Id, 5000, adminId);
    await query(
      "INSERT INTO team_members (team_id, user_id, membership_role, is_active) VALUES ($1, $1, 'MANAGER', TRUE)",
      [team2Id]
    );

    const pUserId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Player', 'p@rt.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    playerId = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-701', 'Player RT', TRUE, 'AVAILABLE') RETURNING id`,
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

    const adminCookie = await login("admin@rt.local");
    ownerCookie = await login("owner@rt.local");
    team1Cookie = await login("t1@rt.local");
    team2Cookie = await login("t2@rt.local");

    const c = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: playerId, startingBidKp: 500, minimumIncrementKp: 100, durationSeconds: 10 });
    auctionId = c.body.data.auction.id;
    await request(app).post(`/api/v1/auctions/${auctionId}/prepare`).set("Cookie", adminCookie);
    await request(app).post(`/api/v1/auctions/${auctionId}/start`).set("Cookie", ownerCookie);
  });

  function connectSocket(cookie?: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = ioClient(baseUrl, {
        extraHeaders: cookie ? { Cookie: cookie } : undefined,
        transports: ["websocket"],
      });
      s.on("connect", () => resolve(s));
      s.on("connect_error", (err) => {
        s.disconnect();
        reject(err);
      });
    });
  }

  it("rejects unauthenticated socket connections", async () => {
    await expect(connectSocket()).rejects.toThrow(/Authentication required|Unauthorized/i);
  });

  it("enforces room authorization on team:join, owner:join, and auction:join", async () => {
    const s1 = await connectSocket(team1Cookie);
    const sOwner = await connectSocket(ownerCookie);

    try {
      // Team 1 cannot join Team 2's private room
      const badTeamJoin = await new Promise<{ ok: boolean; error?: { code: string } }>((resolve) => {
        s1.emit("team:join", { teamId: team2Id }, resolve);
      });
      expect(badTeamJoin.ok).toBe(false);
      expect(badTeamJoin.error?.code).toBe("FORBIDDEN");

      // Team 1 cannot join owner room
      const badOwnerJoin = await new Promise<{ ok: boolean; error?: { code: string } }>((resolve) => {
        s1.emit("owner:join", { auctionId }, resolve);
      });
      expect(badOwnerJoin.ok).toBe(false);
      expect(badOwnerJoin.error?.code).toBe("FORBIDDEN");

      // Owner can join owner room
      const okOwnerJoin = await new Promise<{ ok: boolean; room?: string }>((resolve) => {
        sOwner.emit("owner:join", { auctionId }, resolve);
      });
      expect(okOwnerJoin.ok).toBe(true);
      expect(okOwnerJoin.room).toBe(`owner:${auctionId}`);

      // Team 1 can join valid auction room and request authoritative state
      const okAuctionJoin = await new Promise<{ ok: boolean; room?: string }>((resolve) => {
        s1.emit("auction:join", { auctionId }, resolve);
      });
      expect(okAuctionJoin.ok).toBe(true);

      const stateRes = await new Promise<{
        ok: boolean;
        data?: { auctionId: string; currentBidKp: number; serverTime: string };
      }>((resolve) => {
        s1.emit("auction:request_state", { auctionId }, resolve);
      });
      expect(stateRes.ok).toBe(true);
      expect(stateRes.data?.auctionId).toBe(auctionId);
      expect(stateRes.data?.currentBidKp).toBe(500);
      expect(stateRes.data?.serverTime).toBeTruthy();
    } finally {
      s1.disconnect();
      sOwner.disconnect();
    }
  });

  it("routes auction:bid_rejected only to bidder and broadcasts auction:bid_accepted with identical deadline to all room clients", async () => {
    const s1 = await connectSocket(team1Cookie);
    const s2 = await connectSocket(team2Cookie);

    try {
      await new Promise((r) => s1.emit("auction:join", { auctionId }, r));
      await new Promise((r) => s2.emit("auction:join", { auctionId }, r));

      let s2ReceivedRejection = false;
      s2.on("auction:bid_rejected", () => {
        s2ReceivedRejection = true;
      });

      const s1Rejected = new Promise<{ error_code: string }>((resolve) => {
        s1.once("auction:bid_rejected", resolve);
      });

      // Team 1 places invalid bid (< 500 starting bid) via socket
      const rejAck = await new Promise<{ ok: boolean; error?: { code: string } }>((resolve) => {
        s1.emit(
          "auction:place_bid",
          { auction_id: auctionId, amount_kp: 200, idempotency_key: "sock-low-1" },
          resolve
        );
      });
      expect(rejAck.ok).toBe(false);
      expect(rejAck.error?.code).toBe("BID_TOO_LOW");
      expect((await s1Rejected).error_code).toBe("BID_TOO_LOW");
      expect(s2ReceivedRejection).toBe(false);

      // Now Team 1 places valid bid -> both s1 and s2 receive auction:bid_accepted with exact same deadline
      const p1Accepted = new Promise<{
        bid_sequence: number;
        amount_kp: number;
        bidding_deadline_at: string;
        server_time: string;
      }>((resolve) => s1.once("auction:bid_accepted", resolve));
      const p2Accepted = new Promise<{
        bid_sequence: number;
        amount_kp: number;
        bidding_deadline_at: string;
        server_time: string;
      }>((resolve) => s2.once("auction:bid_accepted", resolve));

      const okAck = await new Promise<{ ok: boolean }>((resolve) => {
        s1.emit(
          "auction:place_bid",
          { auction_id: auctionId, amount_kp: 500, idempotency_key: "sock-ok-1" },
          resolve
        );
      });
      expect(okAck.ok).toBe(true);

      const [e1, e2] = await Promise.all([p1Accepted, p2Accepted]);
      expect(e1.bid_sequence).toBe(1);
      expect(e1.amount_kp).toBe(500);
      expect(e1.bidding_deadline_at).toBe(e2.bidding_deadline_at);
      expect(e1.server_time).toBe(e2.server_time);
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });
});
