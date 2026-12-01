import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import { assertValidAuctionTransition } from "../../src/services/auction-engine.service.js";

describe("Task 4: Auction State Machine & Lifecycle", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let adminId: string;
  let ownerId: string;
  let player1Id: string;
  let player2Id: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
    app = createApp();
  });

  afterAll(async () => {
    await disconnectDB();
  });

  beforeEach(async () => {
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
       VALUES ('singleton', 'AUCTION_PREPARATION', TRUE, 500, 100, 10)`
    );

    const hash = await bcrypt.hash("Pass1234!", 10);
    adminId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@life.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    ownerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@life.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const p1User = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P1', 'p1@life.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const p2User = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P2', 'p2@life.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    player1Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-301', 'Player One', TRUE, 'AVAILABLE') RETURNING id`,
        [p1User]
      )
    ).rows[0].id;

    player2Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-302', 'Player Two', TRUE, 'AVAILABLE') RETURNING id`,
        [p2User]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@life.local");
    ownerCookie = await login("owner@life.local");
  });

  it("enforces valid and invalid state transitions", () => {
    expect(() => assertValidAuctionTransition("DRAFT", "READY")).not.toThrow();
    expect(() => assertValidAuctionTransition("READY", "LIVE")).not.toThrow();
    expect(() => assertValidAuctionTransition("LIVE", "PAUSED")).not.toThrow();
    expect(() => assertValidAuctionTransition("PAUSED", "LIVE")).not.toThrow();
    expect(() => assertValidAuctionTransition("LIVE", "COMPLETED")).not.toThrow();
    expect(() => assertValidAuctionTransition("PAUSED", "COMPLETED")).not.toThrow();

    expect(() => assertValidAuctionTransition("DRAFT", "LIVE")).toThrow(/Invalid auction state/);
    expect(() => assertValidAuctionTransition("COMPLETED", "LIVE")).toThrow(/Invalid auction state/);
    expect(() => assertValidAuctionTransition("CANCELLED", "READY")).toThrow(/Invalid auction state/);
    expect(() => assertValidAuctionTransition("PAUSED", "PAUSED")).toThrow(/Invalid auction state/);
  });

  it("validates prepare preconditions, blocks DRAFT->LIVE, and runs start/pause/resume/current", async () => {
    const createRes = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: player1Id, startingBidKp: 600 });
    expect(createRes.status).toBe(201);
    const auctionId = createRes.body.data.auction.id;
    expect(createRes.body.data.auction.status).toBe("DRAFT");
    expect(createRes.body.data.auction.durationSeconds).toBe(10);

    // Starting directly from DRAFT fails with INVALID_AUCTION_STATE
    const earlyStart = await request(app)
      .post(`/api/v1/auctions/${auctionId}/start`)
      .set("Cookie", ownerCookie);
    expect(earlyStart.status).toBe(409);
    expect(earlyStart.body.error.code).toBe("INVALID_AUCTION_STATE");

    // Prepare fails if active owners have no wallet yet
    const prepNoWallet = await request(app)
      .post(`/api/v1/auctions/${auctionId}/prepare`)
      .set("Cookie", adminCookie);
    expect(prepNoWallet.status).toBe(400);
    expect(prepNoWallet.body.error.code).toBe("INSUFFICIENT_KP");

    // Create wallet and prepare -> READY
    await createInitialWallet(ownerId, 5000, adminId);
    const prepOk = await request(app)
      .post(`/api/v1/auctions/${auctionId}/prepare`)
      .set("Cookie", adminCookie);
    expect(prepOk.status).toBe(200);
    expect(prepOk.body.data.auction.status).toBe("READY");

    // Owner starts -> LIVE with currentBidKp = startingBidKp and deadline = +10s
    const startRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/start`)
      .set("Cookie", ownerCookie);
    expect(startRes.status).toBe(200);
    expect(startRes.body.data.auction.status).toBe("LIVE");
    expect(startRes.body.data.auction.currentBidKp).toBe(600);
    expect(startRes.body.data.auction.currentBidderId).toBeNull();

    const currentRes = await request(app)
      .get(`/api/v1/auctions/${auctionId}/current`)
      .set("Cookie", ownerCookie);
    expect(currentRes.status).toBe(200);
    expect(currentRes.body.data.player.participantId).toBe("KZ-301");
    expect(currentRes.body.data.serverTime).toBeTruthy();

    // Pause preserves remaining ms; resume restores deadline
    const pauseRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/pause`)
      .set("Cookie", ownerCookie);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.auction.status).toBe("PAUSED");
    const savedMs = pauseRes.body.data.auction.pausedRemainingMs;
    expect(savedMs).toBeGreaterThanOrEqual(1000);
    expect(savedMs).toBeLessThanOrEqual(10000);

    const resumeRes = await request(app)
      .post(`/api/v1/auctions/${auctionId}/resume`)
      .set("Cookie", ownerCookie);
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.auction.status).toBe("LIVE");
    expect(resumeRes.body.data.auction.pausedRemainingMs).toBeNull();
  });

  it("applies end-auction policy (SETTLE_ACTIVE_BID vs REFUND_AND_CANCEL) and next-player queue", async () => {
    await createInitialWallet(ownerId, 5000, adminId);

    const a1Res = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: player1Id, startingBidKp: 500, queueOrder: 1 });
    const a2Res = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: player2Id, startingBidKp: 700, queueOrder: 2 });

    const a1Id = a1Res.body.data.auction.id;
    const a2Id = a2Res.body.data.auction.id;

    await request(app).post(`/api/v1/auctions/${a1Id}/prepare`).set("Cookie", adminCookie);
    await request(app).post(`/api/v1/auctions/${a2Id}/prepare`).set("Cookie", adminCookie);
    await request(app).post(`/api/v1/auctions/${a1Id}/start`).set("Cookie", ownerCookie);

    // Place a bid via legacy endpoint so active bid exists
    const bidRes = await request(app)
      .post(`/api/auctions/${a1Id}/bid`)
      .set("Cookie", ownerCookie)
      .send({ amount: 500, idempotencyKey: "end-policy-1" });
    expect(bidRes.status).toBe(201);

    // Default policy SETTLE_ACTIVE_BID -> sells player to active bidder
    const endRes = await request(app)
      .post(`/api/v1/auctions/${a1Id}/end`)
      .set("Cookie", ownerCookie);
    expect(endRes.status).toBe(200);
    expect(endRes.body.data.auction.status).toBe("COMPLETED");
    expect(endRes.body.data.auction.winnerId).toBe(ownerId);
    expect(endRes.body.data.auction.finalPriceKp).toBe(500);

    // Advance to next player in queue
    const nextRes = await request(app)
      .post(`/api/v1/auctions/${a1Id}/next-player`)
      .set("Cookie", ownerCookie);
    expect(nextRes.status).toBe(200);
    expect(nextRes.body.data.nextAuction.id).toBe(a2Id);
    expect(nextRes.body.data.nextAuction.status).toBe("LIVE");

    // Configure REFUND_AND_CANCEL policy, place bid on a2, then end -> refunds and marks UNSOLD
    await request(app)
      .patch("/api/v1/admin/auction-settings")
      .set("Cookie", adminCookie)
      .send({ endAuctionPolicy: "REFUND_AND_CANCEL" });

    const bid2 = await request(app)
      .post(`/api/auctions/${a2Id}/bid`)
      .set("Cookie", ownerCookie)
      .send({ amount: 700, idempotencyKey: "end-policy-2" });
    expect(bid2.status).toBe(201);

    const end2 = await request(app)
      .post(`/api/v1/auctions/${a2Id}/end`)
      .set("Cookie", ownerCookie);
    expect(end2.status).toBe(200);
    expect(end2.body.data.auction.status).toBe("COMPLETED");
    expect(end2.body.data.auction.winnerId).toBeNull();

    const walletRes = await request(app)
      .get(`/api/v1/teams/${ownerId}/wallet`)
      .set("Cookie", ownerCookie);
    expect(walletRes.body.data.wallet.reservedKp).toBe(0);
    expect(walletRes.body.data.wallet.balanceKp).toBe(4500);

    const resultsRes = await request(app)
      .get(`/api/v1/auctions/${a2Id}/results`)
      .set("Cookie", ownerCookie);
    expect(resultsRes.status).toBe(200);
    expect(resultsRes.body.data.outcome).toBe("UNSOLD");
  });
});
