import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { createInitialWallet } from "../../src/services/wallet.service.js";
import {
  clearCountdownDeduplicationForTest,
  emitCountdownTicks,
  processExpiredAuctions,
} from "../../src/workers/auction-expiration.worker.js";
import {
  InProcessAuctionEventPublisher,
  setAuctionEventPublisher,
  type AuctionEventPublisher,
} from "../../src/realtime/event-publisher.js";

describe("Task 6: Persistent Timer Worker & Player Finalization", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let bidder1Cookie: string;
  let bidder2Cookie: string;
  let adminId: string;
  let ownerId: string;
  let bidder1Id: string;
  let bidder2Id: string;
  let player1Id: string;
  let player2Id: string;

  const publishedEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const spyPublisher: AuctionEventPublisher = {
    publish(event, payload) {
      publishedEvents.push({ event, payload });
    },
  };

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
    app = createApp();
    setAuctionEventPublisher(spyPublisher);
  });

  afterAll(async () => {
    setAuctionEventPublisher(new InProcessAuctionEventPublisher());
    await disconnectDB();
  });

  beforeEach(async () => {
    publishedEvents.length = 0;
    clearCountdownDeduplicationForTest();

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
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@timer.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    ownerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Auctioneer', 'owner@timer.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(ownerId, 5000, adminId);

    bidder1Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Team One', 't1@timer.local', $1, 'OWNER', 2) RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(bidder1Id, 5000, adminId);

    bidder2Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Team Two', 't2@timer.local', $1, 'OWNER', 3) RETURNING id",
        [hash]
      )
    ).rows[0].id;
    await createInitialWallet(bidder2Id, 5000, adminId);

    const p1u = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P1', 'p1@timer.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;
    const p2u = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P2', 'p2@timer.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    player1Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-601', 'Player One', TRUE, 'AVAILABLE') RETURNING id`,
        [p1u]
      )
    ).rows[0].id;

    player2Id = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-602', 'Player Two', TRUE, 'AVAILABLE') RETURNING id`,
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

    adminCookie = await login("admin@timer.local");
    ownerCookie = await login("owner@timer.local");
    bidder1Cookie = await login("t1@timer.local");
    bidder2Cookie = await login("t2@timer.local");
  });

  async function createPreparedAuction(playerId: string, queueOrder: number) {
    const c = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", adminCookie)
      .send({ participantId: playerId, startingBidKp: 500, minimumIncrementKp: 100, durationSeconds: 10, queueOrder });
    const id = c.body.data.auction.id as string;
    await request(app).post(`/api/v1/auctions/${id}/prepare`).set("Cookie", adminCookie);
    return id;
  }

  it("finalizes SOLD on expiry, charges only winner, and auto-advances queue", async () => {
    const a1Id = await createPreparedAuction(player1Id, 1);
    const a2Id = await createPreparedAuction(player2Id, 2);

    await request(app).post(`/api/v1/auctions/${a1Id}/start`).set("Cookie", ownerCookie);

    // Bidder 1 bids 500, Bidder 2 outbids at 700
    await request(app)
      .post(`/api/auctions/${a1Id}/bid`)
      .set("Cookie", bidder1Cookie)
      .send({ amount: 500, idempotencyKey: "t1-500" });
    await request(app)
      .post(`/api/auctions/${a1Id}/bid`)
      .set("Cookie", bidder2Cookie)
      .send({ amount: 700, idempotencyKey: "t2-700" });

    // Rejected bid does NOT reset deadline
    const beforeRej = (await query<{ ends_at: string }>("SELECT ends_at FROM auctions WHERE id = $1", [a1Id])).rows[0].ends_at;
    const rej = await request(app)
      .post(`/api/auctions/${a1Id}/bid`)
      .set("Cookie", bidder1Cookie)
      .send({ amount: 750, idempotencyKey: "t1-rej" });
    expect(rej.status).toBe(400);
    const afterRej = (await query<{ ends_at: string }>("SELECT ends_at FROM auctions WHERE id = $1", [a1Id])).rows[0].ends_at;
    expect(new Date(afterRej).getTime()).toBe(new Date(beforeRej).getTime());

    // Simulate server restart + expired deadline -> worker recovers, sells to bidder2, and auto-advances to a2
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 1000).toISOString(),
      a1Id,
    ]);

    const closedCount = await processExpiredAuctions({ autoAdvanceNext: true });
    expect(closedCount).toBe(1);

    // Only winner (bidder2) was charged 700 KP
    const w1 = await request(app).get(`/api/v1/teams/${bidder1Id}/wallet`).set("Cookie", bidder1Cookie);
    const w2 = await request(app).get(`/api/v1/teams/${bidder2Id}/wallet`).set("Cookie", bidder2Cookie);
    expect(w1.body.data.wallet.balanceKp).toBe(5000);
    expect(w1.body.data.wallet.reservedKp).toBe(0);
    expect(w2.body.data.wallet.balanceKp).toBe(4300);
    expect(w2.body.data.wallet.spentKp).toBe(700);
    expect(w2.body.data.wallet.acquiredCount).toBe(1);

    // Next auction a2 was automatically presented as LIVE
    const a2Row = (await query<{ status: string }>("SELECT status FROM auctions WHERE id = $1", [a2Id])).rows[0];
    expect(a2Row.status).toBe("LIVE");
  });

  it("handles UNSOLD path without deducting KP and never finalizes PAUSED auctions", async () => {
    const a1Id = await createPreparedAuction(player1Id, 1);
    await request(app).post(`/api/v1/auctions/${a1Id}/start`).set("Cookie", ownerCookie);

    // Pause auction, backdate ends_at, verify worker does NOT finalize while PAUSED
    await request(app).post(`/api/v1/auctions/${a1Id}/pause`).set("Cookie", ownerCookie);
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 5000).toISOString(),
      a1Id,
    ]);
    expect(await processExpiredAuctions({ autoAdvanceNext: true })).toBe(0);

    // Resume, then expire with no bids -> UNSOLD
    await request(app).post(`/api/v1/auctions/${a1Id}/resume`).set("Cookie", ownerCookie);
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 1000).toISOString(),
      a1Id,
    ]);
    expect(await processExpiredAuctions({ autoAdvanceNext: true })).toBe(1);

    const p1 = (
      await query<{ auction_status: string; owner_id: string | null; acquired_price: number }>(
        "SELECT auction_status, owner_id, acquired_price FROM participant_profiles WHERE id = $1",
        [player1Id]
      )
    ).rows[0];
    expect(p1.auction_status).toBe("UNSOLD");
    expect(p1.owner_id).toBeNull();
    expect(p1.acquired_price).toBe(0);

    // Queue is now empty -> auction:completed emitted
    expect(publishedEvents.some((e) => e.event === "auction:completed")).toBe(true);
  });

  it("prevents double-selling when two workers race and emits countdown 3/2/1 once per deadline", async () => {
    const a1Id = await createPreparedAuction(player1Id, 1);
    await request(app).post(`/api/v1/auctions/${a1Id}/start`).set("Cookie", ownerCookie);

    await request(app)
      .post(`/api/auctions/${a1Id}/bid`)
      .set("Cookie", bidder1Cookie)
      .send({ amount: 500, idempotencyKey: "race-bid-1" });

    // Set deadline to +2.5s -> remainingSeconds = 3 -> emits COUNTDOWN_3 once
    await query("UPDATE auctions SET ends_at = NOW() + INTERVAL '2.5 seconds' WHERE id = $1", [a1Id]);
    await emitCountdownTicks();
    await emitCountdownTicks(); // second poll for same deadline should NOT emit duplicate COUNTDOWN_3
    const c3Events = publishedEvents.filter(
      (e) => e.event === "auction:countdown" && e.payload.code === "COUNTDOWN_3"
    );
    expect(c3Events).toHaveLength(1);

    // Expire deadline and race two expiration workers concurrently
    await query("UPDATE auctions SET ends_at = NOW() - INTERVAL '1 second' WHERE id = $1", [a1Id]);
    const [count1, count2] = await Promise.all([
      processExpiredAuctions({ autoAdvanceNext: false }),
      processExpiredAuctions({ autoAdvanceNext: false }),
    ]);
    expect(count1 + count2).toBe(1);

    const w1 = await request(app).get(`/api/v1/teams/${bidder1Id}/wallet`).set("Cookie", bidder1Cookie);
    expect(w1.body.data.wallet.balanceKp).toBe(4500);
    expect(w1.body.data.wallet.acquiredCount).toBe(1);
    expect(publishedEvents.some((e) => e.event === "auction:countdown" && e.payload.code === "COUNTDOWN_EXPIRED")).toBe(true);
  });
});
