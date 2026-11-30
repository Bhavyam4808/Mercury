import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { connectDB, disconnectDB } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import {
  provisionTestTeamSchema,
  resetTestDatabase,
  seedCoreActors,
} from "../helpers/fixtures.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 11: Full RBAC Matrix Across Every Privileged Route", () => {
  let app: ReturnType<typeof createApp>;
  let actors: Awaited<ReturnType<typeof seedCoreActors>>;
  let auctionId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
    await provisionTestTeamSchema();
    app = createApp();
  });

  afterAll(async () => {
    resetAuthRepoSchemaCache();
    await disconnectDB();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    actors = await seedCoreActors(app);
    const c = await request(app)
      .post("/api/v1/auctions")
      .set("Cookie", actors.adminCookie)
      .send({ participantId: actors.playerId, startingBidKp: 500 });
    auctionId = c.body.data.auction.id;
  });

  it("enforces exact role matrix for unauthenticated, OWNER, ADMIN, TEAM_MANAGEMENT, and PARTICIPANT", async () => {
    const cases: Array<{
      method: "get" | "post" | "patch" | "delete";
      path: string;
      body?: Record<string, unknown>;
      allowed: Array<"owner" | "admin" | "team" | "participant">;
    }> = [
      { method: "get", path: "/api/v1/users", allowed: ["admin"] },
      { method: "patch", path: `/api/v1/users/${actors.teamId}/role`, body: { role: "ADMIN" }, allowed: ["owner"] },
      { method: "post", path: "/api/v1/teams", body: { name: "T2", email: "t2@fix.local" }, allowed: ["admin"] },
      { method: "post", path: "/api/v1/players", body: { name: "P2", email: "p2@fix.local" }, allowed: ["admin"] },
      { method: "post", path: `/api/v1/auctions/${auctionId}/prepare`, allowed: ["admin"] },
      { method: "post", path: `/api/v1/auctions/${auctionId}/start`, allowed: ["owner"] },
      { method: "post", path: `/api/v1/auctions/${auctionId}/pause`, allowed: ["owner"] },
      { method: "post", path: `/api/v1/auctions/${auctionId}/resume`, allowed: ["owner"] },
      { method: "post", path: `/api/v1/auctions/${auctionId}/end`, allowed: ["owner"] },
      { method: "get", path: "/api/v1/owner/dashboard", allowed: ["owner"] },
      { method: "get", path: "/api/v1/owner/auction-activity", allowed: ["owner"] },
      { method: "get", path: "/api/v1/owner/transactions", allowed: ["owner"] },
      { method: "get", path: "/api/v1/team/workspace", allowed: ["team"] },
      { method: "get", path: "/api/v1/team/players", allowed: ["team"] },
      { method: "get", path: "/api/v1/team/transactions", allowed: ["team"] },
      { method: "get", path: "/api/v1/team/statistics", allowed: ["team"] },
      {
        method: "post",
        path: `/api/v1/auctions/${auctionId}/bids`,
        body: { amount_kp: 500, idempotency_key: "rbac-bid-1" },
        allowed: ["team"],
      },
      {
        method: "post",
        path: `/api/v1/admin/teams/${actors.teamId}/adjust-kp`,
        body: { amountKp: 100, reason: "test", idempotencyKey: "rbac-adj-1" },
        allowed: ["admin"],
      },
      { method: "get", path: "/api/v1/admin/kp/reconciliation", allowed: ["admin"] },
      { method: "get", path: "/api/v1/admin/audit-logs", allowed: ["admin"] },
    ];

    const cookies: Record<"owner" | "admin" | "team" | "participant", string> = {
      owner: actors.ownerCookie,
      admin: actors.adminCookie,
      team: actors.teamCookie,
      participant: actors.participantCookie,
    };

    for (const c of cases) {
      // Unauthenticated must be 401
      const unauth = await request(app)[c.method](c.path).send(c.body);
      expect(unauth.status).toBe(401);

      // Every disallowed role must be 403
      for (const role of ["owner", "admin", "team", "participant"] as const) {
        if (!c.allowed.includes(role)) {
          const res = await request(app)[c.method](c.path)
            .set("Cookie", cookies[role])
            .send(c.body);
          expect(res.status, `${c.method.toUpperCase()} ${c.path} by ${role}`).toBe(403);
        }
      }
    }
  });
});
