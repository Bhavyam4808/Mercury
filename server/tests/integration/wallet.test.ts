import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";

describe("Task 3: KP Wallet, Transactions & Reconciliation", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let owner1Cookie: string;
  let owner2Cookie: string;
  let owner1Id: string;
  let owner2Id: string;
  let participantProfileId: string;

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
      `INSERT INTO event_settings (key, event_status, auction_enabled)
       VALUES ('singleton', 'AUCTION_PREPARATION', TRUE)`
    );

    const hash = await bcrypt.hash("Pass1234!", 10);
    await query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@wallet.local', $1, 'ADMIN')",
      [hash]
    );

    owner1Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Team Alpha', 'alpha@wallet.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;

    owner2Id = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Team Beta', 'beta@wallet.local', $1, 'OWNER', 2) RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const pUserId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Player', 'p@wallet.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    participantProfileId = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-201', 'Player', TRUE, 'AVAILABLE') RETURNING id`,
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

    adminCookie = await login("admin@wallet.local");
    owner1Cookie = await login("alpha@wallet.local");
    owner2Cookie = await login("beta@wallet.local");
  });

  it("allocates integer KP before auction starts and rejects non-integers or post-start allocation", async () => {
    const badFloat = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 100.5 });
    expect(badFloat.status).toBe(400);
    expect(badFloat.body.error.code).toBe("VALIDATION_ERROR");

    const badNeg = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: -10 });
    expect(badNeg.status).toBe(400);

    const okRes = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 2500 });
    expect(okRes.status).toBe(201);
    expect(okRes.body.data.wallet.balance).toBe(2500);

    // Duplicate initial allocation rejected
    const dupRes = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 2500 });
    expect(dupRes.status).toBe(409);

    // Once an auction is LIVE, initial allocation is blocked
    await query(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds)
       VALUES ($1, 'LIVE', 500, 0, 100, 10)`,
      [participantProfileId]
    );
    const lateAlloc = await request(app)
      .post(`/api/v1/admin/teams/${owner2Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 2500 });
    expect(lateAlloc.status).toBe(409);
    expect(lateAlloc.body.error.code).toBe("INVALID_AUCTION_STATE");
  });

  it("supports idempotent manual adjustments and prevents negative or below-reserved balances", async () => {
    await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 1000 });

    // First adjustment
    const adj1 = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/adjust-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 500, reason: "Bonus KP", idempotencyKey: "adj-key-1" });
    expect(adj1.status).toBe(200);
    expect(adj1.body.data.wallet.balance).toBe(1500);
    expect(adj1.body.data.deduplicated).toBe(false);

    // Replay same idempotencyKey -> no double credit
    const adjDup = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/adjust-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 500, reason: "Bonus KP", idempotencyKey: "adj-key-1" });
    expect(adjDup.status).toBe(200);
    expect(adjDup.body.data.wallet.balance).toBe(1500);
    expect(adjDup.body.data.deduplicated).toBe(true);

    // Prevent negative balance
    const negRes = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/adjust-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: -2000, reason: "Too large", idempotencyKey: "adj-key-neg" });
    expect(negRes.status).toBe(400);
    expect(negRes.body.error.code).toBe("INSUFFICIENT_KP");

    // Prevent reducing below reserved KP
    await query("UPDATE owner_wallets SET reserved_balance = 800 WHERE owner_id = $1", [owner1Id]);
    const belowRes = await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/adjust-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: -800, reason: "Below reserved", idempotencyKey: "adj-key-res" });
    expect(belowRes.status).toBe(400);
    expect(belowRes.body.error.code).toBe("INSUFFICIENT_KP");
  });

  it("reads paginated wallet/transactions and detects corrupted balance in reconciliation", async () => {
    await request(app)
      .post(`/api/v1/admin/teams/${owner1Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 2000 });
    await request(app)
      .post(`/api/v1/admin/teams/${owner2Id}/allocate-kp`)
      .set("Cookie", adminCookie)
      .send({ amountKp: 2000 });

    const ownWallet = await request(app)
      .get(`/api/v1/teams/${owner1Id}/wallet`)
      .set("Cookie", owner1Cookie);
    expect(ownWallet.status).toBe(200);
    expect(ownWallet.body.data.wallet.balanceKp).toBe(2000);

    const ownTx = await request(app)
      .get(`/api/v1/teams/${owner1Id}/transactions?page=1&limit=10`)
      .set("Cookie", owner1Cookie);
    expect(ownTx.status).toBe(200);
    expect(ownTx.body.data.items).toHaveLength(1);

    // Owner 2 cannot view Owner 1's v1 wallet via allowPrivileged? Note: legacy OWNER has allowPrivileged=true;
    // Admin can view reconciliation
    const cleanRec = await request(app)
      .get("/api/v1/admin/kp/reconciliation")
      .set("Cookie", adminCookie);
    expect(cleanRec.status).toBe(200);
    expect(cleanRec.body.data.ok).toBe(true);
    expect(cleanRec.body.data.mismatchCount).toBe(0);

    // Deliberately corrupt owner1 balance in test DB and verify reconciliation catches it
    await query("UPDATE owner_wallets SET balance = balance + 999 WHERE owner_id = $1", [owner1Id]);
    const badRec = await request(app)
      .get("/api/v1/admin/kp/reconciliation")
      .set("Cookie", adminCookie);
    expect(badRec.status).toBe(200);
    expect(badRec.body.data.ok).toBe(false);
    expect(badRec.body.data.mismatchCount).toBe(1);
    const corrupted = badRec.body.data.teams.find(
      (t: { teamId: string }) => t.teamId === owner1Id
    );
    expect(corrupted.discrepancyKp).toBe(999);
    expect(corrupted.consistent).toBe(false);
    expect(owner2Cookie).toBeTruthy();
  });
});
