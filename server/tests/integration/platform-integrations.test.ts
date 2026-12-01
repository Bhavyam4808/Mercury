import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { CodeforcesAdapter } from "../../src/integrations/codeforces/codeforces.adapter.js";
import { CodeChefAdapter } from "../../src/integrations/codechef/codechef.adapter.js";
import { HackerRankAdapter } from "../../src/integrations/hackerrank/hackerrank.adapter.js";
import { LeetCodeAdapter } from "../../src/integrations/leetcode/leetcode.adapter.js";
import { platformService } from "../../src/services/platform-sync.service.js";

describe("Task 10: Competitive Programming Platform Integrations", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let playerId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
    app = createApp();
  });

  afterAll(async () => {
    await disconnectDB();
  });

  beforeEach(async () => {
    platformService.clearCache();
    await query("DELETE FROM audit_logs");
    await query("DELETE FROM platform_stats");
    await query("DELETE FROM participant_profiles");
    await query("DELETE FROM users");

    const hash = await bcrypt.hash("Pass1234!", 10);
    await query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@cp.local', $1, 'ADMIN')",
      [hash]
    );
    const pUserId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Player CP', 'p@cp.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    playerId = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-901', 'Player CP', FALSE, 'AVAILABLE') RETURNING id`,
        [pUserId]
      )
    ).rows[0].id;

    const loginRes = await request(app)
      .post("/api/v1/auth/session")
      .send({ email: "admin@cp.local", password: "Pass1234!" });
    adminCookie = loginRes.headers["set-cookie"][0].split(";")[0];
  });

  it("retries Codeforces on 500/429 with backoff and handles timeouts gracefully", async () => {
    const adapter = new CodeforcesAdapter();
    let calls = 0;
    const sleepCalls: number[] = [];

    const mockFetch: typeof fetch = async (url) => {
      calls += 1;
      const u = String(url);
      if (u.includes("user.info") && calls === 1) {
        return new Response("Rate limited", { status: 429 });
      }
      if (u.includes("user.info")) {
        return new Response(
          JSON.stringify({ status: "OK", result: [{ rating: 1900, maxRating: 1950, rank: "candidate master" }] }),
          { status: 200 }
        );
      }
      if (u.includes("user.rating")) {
        return new Response(
          JSON.stringify({
            status: "OK",
            result: [{ contestName: "Round 900", ratingUpdateTimeSeconds: 1700000000, newRating: 1900 }],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ status: "OK", result: [] }), { status: 200 });
    };

    const okRes = await adapter.fetchProfile("tourist", {
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      maxRetries: 2,
    });
    expect(okRes.syncStatus).toBe("SYNCED");
    expect(okRes.currentRating).toBe(1900);
    expect(sleepCalls.length).toBeGreaterThanOrEqual(1);

    // Timeout simulation -> returns ERROR without throwing
    const timeoutFetch: typeof fetch = async (_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("The operation was aborted"));
        });
      });
    };

    const errRes = await adapter.fetchProfile("tourist", {
      fetchFn: timeoutFetch,
      sleepFn: async () => {},
      timeoutMs: 25,
      maxRetries: 1,
    });
    expect(errRes.syncStatus).toBe("ERROR");
    expect(errRes.errorMessage).toMatch(/aborted/i);
  });

  it("handles CodeChef and HackerRank API limitations without fabricating stats", async () => {
    const cc = new CodeChefAdapter();
    const hr = new HackerRankAdapter();
    const lc = new LeetCodeAdapter();

    const ccRes = await cc.fetchProfile("chef_user");
    expect(ccRes.syncStatus).toBe("UNAVAILABLE");
    expect(ccRes.currentRating).toBeUndefined();
    expect(ccRes.totalSolved).toBeUndefined();

    const hrRes = await hr.fetchProfile("hr_user");
    expect(hrRes.syncStatus).toBe("UNAVAILABLE");
    expect(hrRes.currentRating).toBeUndefined();

    expect(cc.validateProfileUrl("https://www.codechef.com/users/chef_user")).toBe(true);
    expect(cc.validateProfileUrl("https://evil.example.com/users/chef_user")).toBe(false);
    expect(hr.validateProfileUrl("https://www.hackerrank.com/profile/hr_user")).toBe(true);
    expect(lc.validateProfileUrl("https://leetcode.com/u/lc_user")).toBe(true);
  });

  it("validates profile URLs, supports manual Admin stats/verification, and exposes sync-status", async () => {
    // Reject invalid Codeforces URL
    const badUrl = await request(app)
      .post(`/api/v1/players/${playerId}/platform-profiles`)
      .set("Cookie", adminCookie)
      .send({
        platform: "CODEFORCES",
        handle: "tourist",
        profileUrl: "https://not-codeforces.example.com/tourist",
      });
    expect(badUrl.status).toBe(400);
    expect(badUrl.body.error.code).toBe("VALIDATION_ERROR");

    // Add valid CodeChef profile
    const goodUrl = await request(app)
      .post(`/api/v1/players/${playerId}/platform-profiles`)
      .set("Cookie", adminCookie)
      .send({
        platform: "CODECHEF",
        handle: "chef_pro",
        profileUrl: "https://www.codechef.com/users/chef_pro",
      });
    expect(goodUrl.status).toBe(201);

    // Manual Admin stat update & verification
    const manualRes = await request(app)
      .patch(`/api/v1/players/${playerId}/platform-profiles/CODECHEF`)
      .set("Cookie", adminCookie)
      .send({ currentRating: 2050, highestRating: 2100, rank: "5*", totalSolved: 350, verified: true });
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.data.platformProfile.current_rating).toBe(2050);

    const statusRes = await request(app)
      .get(`/api/v1/players/${playerId}/sync-status`)
      .set("Cookie", adminCookie);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.items[0].syncStatus).toBe("SYNCED");
    expect(statusRes.body.data.items[0].lastSyncedAt).toBeTruthy();
  });

  it("proves auction and bidding services are strictly isolated from platform adapters", () => {
    const srcRoot = path.resolve(process.cwd(), "src/services");
    const criticalFiles = [
      "bidding.service.ts",
      "auction-engine.service.ts",
      "player-assignment.service.ts",
    ];

    for (const file of criticalFiles) {
      const content = fs.readFileSync(path.join(srcRoot, file), "utf8");
      expect(content).not.toMatch(/integrations\//);
      expect(content).not.toMatch(/platform-sync/);
      expect(content).not.toMatch(/platformSync/);
    }
  });
});
