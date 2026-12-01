import http from "node:http";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../src/config/db.js";
import { createApp } from "../src/app.js";
import { initSocket } from "../src/socket.js";
import { createInitialWallet } from "../src/services/walletService.js";

let app: ReturnType<typeof createApp>;
let httpServer: http.Server;
let baseUrl: string;

let adminCookie: string;
let owner1Cookie: string;
let owner2Cookie: string;
let participantCookie: string;

let owner1Id: string;
let owner2Id: string;
let participantProfileId: string;
let auctionId: string;

async function resetAndSeedTestState() {
  await query("DELETE FROM audit_logs");
  await query("DELETE FROM wallet_transactions");
  await query("DELETE FROM bids");
  await query("DELETE FROM auctions");
  await query("DELETE FROM platform_stats");
  await query("DELETE FROM owner_invites");
  await query("DELETE FROM owner_wallets");
  await query("DELETE FROM participant_profiles");
  await query("DELETE FROM event_settings");
  await query("DELETE FROM users");

  await query(
    `INSERT INTO event_settings (key, event_status, auction_enabled, initial_owner_kp, default_starting_bid, minimum_increment, auction_duration_seconds)
     VALUES ('singleton', 'REGISTRATION', TRUE, 5000, 500, 100, 60)`
  );

  const hash = await bcrypt.hash("TestPass123!", 10);
  const adminRes = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@test.local', $1, 'ADMIN') RETURNING id",
    [hash]
  );
  const adminId = adminRes.rows[0].id;

  const o1Res = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner One', 'o1@test.local', $1, 'OWNER', 1) RETURNING id",
    [hash]
  );
  owner1Id = o1Res.rows[0].id;
  await createInitialWallet(owner1Id, 5000, adminId);

  const o2Res = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner Two', 'o2@test.local', $1, 'OWNER', 2) RETURNING id",
    [hash]
  );
  owner2Id = o2Res.rows[0].id;
  await createInitialWallet(owner2Id, 5000, adminId);

  const pUserRes = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Player One', 'p1@test.local', $1, 'PARTICIPANT') RETURNING id",
    [hash]
  );
  const pProfRes = await query<{ id: string }>(
    `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
     VALUES ($1, 'KZ-001', 'Player One', TRUE, 'AVAILABLE') RETURNING id`,
    [pUserRes.rows[0].id]
  );
  participantProfileId = pProfRes.rows[0].id;

  const aRes = await query<{ id: string }>(
    `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
     VALUES ($1, 'SCHEDULED', 500, 0, 100, 60, 1) RETURNING id`,
    [participantProfileId]
  );
  auctionId = aRes.rows[0].id;

  const login = async (email: string) => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "TestPass123!" });
    expect(res.status).toBe(200);
    return res.headers["set-cookie"][0].split(";")[0];
  };

  adminCookie = await login("admin@test.local");
  owner1Cookie = await login("o1@test.local");
  owner2Cookie = await login("o2@test.local");
  participantCookie = await login("p1@test.local");
}

describe("KAIZEN Auction Platform Integration Tests", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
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
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDB();
  });

  beforeEach(async () => {
    await resetAndSeedTestState();
  });

  it("enforces authentication, registration, and role-based authorization", async () => {
    const unauth = await request(app).get("/api/auctions");
    expect(unauth.status).toBe(401);

    const reg = await request(app).post("/api/auth/register").send({
      name: "New Player",
      email: "newp@test.local",
      password: "Password123!",
      codeforcesHandle: "tourist",
    });
    expect(reg.status).toBe(201);
    expect(reg.headers["set-cookie"]).toBeDefined();

    // Participant cannot start auction or bid
    const pStart = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", participantCookie)
      .send({ auctionId });
    expect(pStart.status).toBe(403);

    const pBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", participantCookie)
      .send({ amount: 500, idempotencyKey: "key-1234" });
    expect(pBid.status).toBe(403);

    // Owner cannot access admin endpoints
    const oAdmin = await request(app)
      .get("/api/admin/overview")
      .set("Cookie", owner1Cookie);
    expect(oAdmin.status).toBe(403);
  });

  it("handles bidding, minimum increment, outbid reservation release, idempotency, and settlement", async () => {
    // Cannot bid before auction is LIVE
    const preBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "pre-1" });
    expect(preBid.status).toBe(400);

    // Admin starts auction
    const startRes = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", adminCookie)
      .send({ auctionId });
    expect(startRes.status).toBe(200);

    // Below starting bid rejected
    const lowBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 400, idempotencyKey: "low-1" });
    expect(lowBid.status).toBe(400);

    // Owner 1 bids 500 KP
    const b1 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "o1-bid-1" });
    expect(b1.status).toBe(201);

    // Duplicate idempotencyKey returns 200 without double reservation
    const b1Dup = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "o1-bid-1" });
    expect(b1Dup.status).toBe(200);
    expect(b1Dup.body.deduplicated).toBe(true);

    // Check Owner 1 wallet: 500 reserved, 4500 available
    const w1After = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    expect(w1After.body.wallet.reservedBalance).toBe(500);
    expect(w1After.body.wallet.availableBalance).toBe(4500);

    // Below min increment (500 + 100 = 600) rejected
    const badInc = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 550, idempotencyKey: "o2-bad-inc" });
    expect(badInc.status).toBe(400);

    // Over balance rejected
    const overBal = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 6000, idempotencyKey: "o2-over" });
    expect(overBal.status).toBe(400);

    // Owner 2 outbids at 700 KP
    const b2 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 700, idempotencyKey: "o2-bid-1" });
    expect(b2.status).toBe(201);

    // Owner 1 reservation must be released (0 reserved, 5000 available)
    const w1Released = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    expect(w1Released.body.wallet.reservedBalance).toBe(0);
    expect(w1Released.body.wallet.availableBalance).toBe(5000);

    // Owner 2 has 700 reserved
    const w2Reserved = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2Reserved.body.wallet.reservedBalance).toBe(700);
    expect(w2Reserved.body.wallet.availableBalance).toBe(4300);

    // Admin pauses auction; bid must fail while paused
    await request(app).post("/api/admin/auction/pause").set("Cookie", adminCookie).send({ auctionId });
    const pausedBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 800, idempotencyKey: "o1-paused" });
    expect(pausedBid.status).toBe(400);

    // Resume and close auction
    await request(app).post("/api/admin/auction/resume").set("Cookie", adminCookie).send({ auctionId });
    const closeRes = await request(app)
      .post("/api/admin/auction/close")
      .set("Cookie", adminCookie)
      .send({ auctionId });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.auction.status).toBe("COMPLETED");
    expect(closeRes.body.auction.winner_id).toBe(owner2Id);
    expect(closeRes.body.auction.final_price).toBe(700);

    // Owner 2 wallet settled: balance 4300, reserved 0, totalSpent 700, acquiredCount 1
    const w2Final = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2Final.body.wallet.balance).toBe(4300);
    expect(w2Final.body.wallet.reservedBalance).toBe(0);
    expect(w2Final.body.wallet.totalSpent).toBe(700);
    expect(w2Final.body.wallet.acquiredCount).toBe(1);

    // Team endpoint reflects acquired player
    const teamRes = await request(app).get(`/api/owners/${owner2Id}/team`).set("Cookie", owner2Cookie);
    expect(teamRes.status).toBe(200);
    expect(teamRes.body.roster).toHaveLength(1);
    expect(teamRes.body.roster[0].acquiredPrice).toBe(700);
  });

  it("handles concurrent bids safely without double reservation", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", adminCookie).send({ auctionId });

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner1Cookie)
        .send({ amount: 500, idempotencyKey: "conc-1" }),
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner2Cookie)
        .send({ amount: 500, idempotencyKey: "conc-2" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 400]);

    const w1 = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    const w2 = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w1.body.wallet.reservedBalance + w2.body.wallet.reservedBalance).toBe(500);
  });

  it("rejects bids after auction deadline and triggers anti-sniping extension", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", adminCookie).send({ auctionId });

    // Set ends_at to 5 seconds from now (within 10s anti-sniping window)
    const soon = new Date(Date.now() + 5000).toISOString();
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [soon, auctionId]);

    const bidRes = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "snipe-1" });
    expect(bidRes.status).toBe(201);
    expect(new Date(bidRes.body.auction.ends_at).getTime()).toBeGreaterThan(new Date(soon).getTime());

    // Now expire deadline and verify bid is rejected
    const past = new Date(Date.now() - 2000).toISOString();
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [past, auctionId]);

    const expiredBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 600, idempotencyKey: "expired-1" });
    expect(expiredBid.status).toBe(400);
  });

  it("broadcasts authenticated realtime Socket.IO events on bid", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", adminCookie).send({ auctionId });

    const socket = ioClient(baseUrl, {
      extraHeaders: { Cookie: owner1Cookie },
      transports: ["websocket"],
    });

    const received = new Promise<{ currentBid: number }>((resolve, reject) => {
      socket.on("connect_error", reject);
      socket.on("auction:bid", (payload) => resolve(payload));
    });

    await new Promise<void>((resolve) => socket.on("connect", () => resolve()));

    await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 500, idempotencyKey: "ws-bid-1" });

    const eventPayload = await received;
    expect(eventPayload.currentBid).toBe(500);
    socket.disconnect();
  });

  it("normalizes all 6 coding platform URLs/handles on signup and exposes canonical links", async () => {
    const reg = await request(app).post("/api/auth/register").send({
      role: "PARTICIPANT",
      name: "Link Tester",
      email: "links@test.local",
      password: "Password123!",
      codeforcesHandle: "https://codeforces.com/profile/tourist",
      leetcodeHandle: "https://leetcode.com/u/neal_wu/",
      codechefHandle: "https://www.codechef.com/users/gennady_cc",
      hackerrankHandle: "https://www.hackerrank.com/profile/hr_coder",
      gfgHandle: "https://www.geeksforgeeks.org/user/gfg_coder/",
      githubUsername: "https://github.com/torvalds",
    });
    expect(reg.status).toBe(201);
    const cookie = reg.headers["set-cookie"][0].split(";")[0];

    const detail = await request(app)
      .get(`/api/participants/${reg.body.profile.id}`)
      .set("Cookie", cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.profile.codeforcesHandle).toBe("tourist");
    expect(detail.body.profile.leetcodeHandle).toBe("neal_wu");
    expect(detail.body.profile.codechefHandle).toBe("gennady_cc");
    expect(detail.body.profile.hackerrankHandle).toBe("hr_coder");
    expect(detail.body.profile.gfgHandle).toBe("gfg_coder");
    expect(detail.body.profile.githubUsername).toBe("torvalds");
    expect(detail.body.profile.platformLinks).toEqual({
      codeforces: "https://codeforces.com/profile/tourist",
      leetcode: "https://leetcode.com/u/neal_wu/",
      codechef: "https://www.codechef.com/users/gennady_cc",
      hackerrank: "https://www.hackerrank.com/profile/hr_coder",
      geeksforgeeks: "https://www.geeksforgeeks.org/user/gfg_coder/",
      github: "https://github.com/torvalds",
    });
  });

  it("allows Admin to pre-register owner emails, lets invited owners sign up, and rejects unapproved owner signups", async () => {
    const unapproved = await request(app).post("/api/auth/register").send({
      role: "OWNER",
      name: "Rogue Team",
      email: "rogue@test.local",
      password: "Password123!",
    });
    expect(unapproved.status).toBe(403);

    const inviteRes = await request(app)
      .post("/api/admin/owner-invites")
      .set("Cookie", adminCookie)
      .send({
        emails: ["newowner@test.local"],
        ownerName: "Team Three",
        ownerNumber: 3,
        initialBalance: 25000,
      });
    expect(inviteRes.status).toBe(201);

    const ownerSignup = await request(app).post("/api/auth/register").send({
      role: "OWNER",
      name: "Team Three",
      email: "newowner@test.local",
      password: "Password123!",
    });
    expect(ownerSignup.status).toBe(201);
    expect(ownerSignup.body.user.role).toBe("OWNER");
    expect(ownerSignup.body.user.ownerNumber).toBe(3);
    expect(ownerSignup.body.wallet.balance).toBe(25000);

    const listInvites = await request(app)
      .get("/api/admin/owner-invites")
      .set("Cookie", adminCookie);
    expect(listInvites.status).toBe(200);
    expect(listInvites.body.items[0].claimedUserId).toBe(ownerSignup.body.user.id);
  });
});
