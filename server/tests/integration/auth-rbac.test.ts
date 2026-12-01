import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { io as ioClient } from "socket.io-client";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { env } from "../../src/config/env.js";
import { createApp } from "../../src/app.js";
import { initSocket } from "../../src/socket.js";
import {
  requireAuth,
  requireTeamManager,
  requireTeamMembership,
  signAuthToken,
  type AuthenticatedRequest,
} from "../../src/middleware/auth.js";
import { errorHandler } from "../../src/middleware/error.js";

describe("Task 2: Authentication & Centralized RBAC", () => {
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let baseUrl: string;

  let adminId: string;
  let ownerId: string;
  let participantId: string;
  let participantProfileId: string;
  let auctionId: string;

  let adminCookie: string;
  let ownerCookie: string;
  let participantCookie: string;
  let ownerBearer: string;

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
       VALUES ('singleton', 'LIVE_AUCTION', TRUE)`
    );

    const hash = await bcrypt.hash("Pass1234!", 10);
    adminId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@rbac.local', $1, 'ADMIN') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    ownerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@rbac.local', $1, 'OWNER', 1) RETURNING id",
        [hash]
      )
    ).rows[0].id;

    participantId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Player', 'player@rbac.local', $1, 'PARTICIPANT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    participantProfileId = (
      await query<{ id: string }>(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
         VALUES ($1, 'KZ-101', 'Player', TRUE, 'AVAILABLE') RETURNING id`,
        [participantId]
      )
    ).rows[0].id;

    auctionId = (
      await query<{ id: string }>(
        `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
         VALUES ($1, 'SCHEDULED', 500, 0, 100, 10, 1) RETURNING id`,
        [participantProfileId]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@rbac.local");
    ownerCookie = await login("owner@rbac.local");
    participantCookie = await login("player@rbac.local");
    ownerBearer = signAuthToken({ id: ownerId, role: "OWNER" });
  });

  it("rejects unauthenticated access and invalid/expired JWTs", async () => {
    const unauth = await request(app).get("/api/v1/auth/me");
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe("UNAUTHORIZED");

    const badToken = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(badToken.status).toBe(401);

    const expiredToken = jwt.sign({ sub: ownerId, role: "OWNER" }, env.jwtSecret, {
      algorithm: "HS256",
      issuer: "kaizen-server",
      expiresIn: -10,
    });
    const expiredRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
  });

  it("does not allow public administrator registration", async () => {
    const response = await request(app)
      .post("/api/auth/register")
      .send({
        role: "ADMIN",
        name: "Unapproved Admin",
        email: "unapproved-admin@rbac.local",
        password: "Pass1234!",
      });

    expect(response.status).toBe(400);
    const created = await query("SELECT id FROM users WHERE email = $1", ["unapproved-admin@rbac.local"]);
    expect(created.rows).toHaveLength(0);
  });

  it("returns participant session profiles in the client shape and respects reveal settings", async () => {
    await query(
      `UPDATE event_settings
       SET reveal_owner_to_participant = FALSE, reveal_auction_status_to_participant = FALSE
       WHERE key = 'singleton'`
    );
    await query(
      "UPDATE participant_profiles SET owner_id = $1, auction_status = 'SOLD' WHERE id = $2",
      [ownerId, participantProfileId]
    );

    const participantMe = await request(app)
      .get("/api/auth/me")
      .set("Cookie", participantCookie);

    expect(participantMe.status).toBe(200);
    expect(participantMe.body.profile).toMatchObject({
      id: participantProfileId,
      participantId: "KZ-101",
      displayName: "Player",
      profileVerified: true,
      auctionStatus: "HIDDEN",
      ownerId: null,
    });
    expect(participantMe.body.profile).not.toHaveProperty("participant_id");
    expect(participantMe.body.profile).not.toHaveProperty("owner_id");

    const [adminMe, ownerMe] = await Promise.all([
      request(app).get("/api/auth/me").set("Cookie", adminCookie),
      request(app).get("/api/auth/me").set("Cookie", ownerCookie),
    ]);
    expect(adminMe.body.profile).toBeNull();
    expect(ownerMe.body.profile).toBeNull();
  });

  it("supports /api/v1/auth/session (password & bearer), /me, and /logout", async () => {
    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${ownerBearer}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.role).toBe("OWNER");

    const tokenSession = await request(app)
      .post("/api/v1/auth/session")
      .send({ access_token: ownerBearer });
    expect(tokenSession.status).toBe(200);
    expect(tokenSession.headers["set-cookie"]).toBeDefined();

    const logoutRes = await request(app).post("/api/v1/auth/logout");
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);
  });

  it("rejects inactive users on both REST and Socket.IO", async () => {
    await query("UPDATE users SET is_active = FALSE WHERE id = $1", [ownerId]);

    const restRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", ownerCookie);
    expect(restRes.status).toBe(401);

    const socketErr = await new Promise<Error>((resolve) => {
      const socket = ioClient(baseUrl, {
        extraHeaders: { Cookie: ownerCookie },
        transports: ["websocket"],
      });
      socket.on("connect_error", (err) => {
        socket.disconnect();
        resolve(err);
      });
    });
    expect(socketErr.message).toMatch(/Unauthorized/i);
  });

  it("enforces Owner vs Admin vs Participant RBAC boundaries", async () => {
    // Admin CANNOT start, pause, resume, close, cancel, or advance the auction
    for (const path of ["start", "pause", "resume", "close", "cancel", "next"]) {
      const res = await request(app)
        .post(`/api/admin/auction/${path}`)
        .set("Cookie", adminCookie)
        .send({ auctionId });
      expect(res.status).toBe(403);
    }

    // Admin CANNOT place bids
    const adminBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", adminCookie)
      .send({ amount: 500, idempotencyKey: "admin-bid-1" });
    expect(adminBid.status).toBe(403);

    // Owner CANNOT access Admin-only endpoints
    const ownerOverview = await request(app)
      .get("/api/admin/overview")
      .set("Cookie", ownerCookie);
    expect(ownerOverview.status).toBe(403);

    const ownerCreateAuction = await request(app)
      .post("/api/admin/auction/create")
      .set("Cookie", ownerCookie)
      .send({ participantId: participantProfileId });
    expect(ownerCreateAuction.status).toBe(403);

    // Owner CAN start the auction
    const ownerStart = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", ownerCookie)
      .send({ auctionId });
    expect(ownerStart.status).toBe(200);

    // Participant CANNOT bid or access admin/owner routes
    const pBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", participantCookie)
      .send({ amount: 500, idempotencyKey: "p-bid-1" });
    expect(pBid.status).toBe(403);
  });

  it("enforces Team Management membership and prevents cross-team or Owner bidding on v1", async () => {
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.post(
      "/api/v1/teams/:teamId/bid",
      (req: AuthenticatedRequest, _res, next) => {
        const hdr = req.headers["x-test-mode"];
        if (hdr === "owner") {
          req.user = {
            id: ownerId,
            name: "Owner",
            email: "o@local",
            role: "OWNER",
            owner_number: null,
            is_active: true,
          };
          req.teamMembership = null;
        } else if (hdr === "unassigned-tm") {
          req.user = {
            id: "00000000-0000-4000-8000-000000000010",
            name: "TM",
            email: "tm@local",
            role: "TEAM_MANAGEMENT",
            owner_number: null,
            is_active: true,
          };
          req.teamMembership = null;
        } else {
          req.user = {
            id: "00000000-0000-4000-8000-000000000011",
            name: "TM2",
            email: "tm2@local",
            role: "TEAM_MANAGEMENT",
            owner_number: null,
            is_active: true,
          };
          req.teamMembership = {
            teamId: "00000000-0000-4000-8000-000000000099",
            membershipRole: "MANAGER",
          };
        }
        next();
      },
      requireTeamManager,
      requireTeamMembership({ paramName: "teamId" }),
      (_req, res) => res.json({ success: true })
    );
    miniApp.use(errorHandler);

    // Owner cannot bid
    const ownerRes = await request(miniApp)
      .post("/api/v1/teams/00000000-0000-4000-8000-000000000099/bid")
      .set("x-test-mode", "owner")
      .send({});
    expect(ownerRes.status).toBe(403);
    expect(ownerRes.body.error.code).toBe("FORBIDDEN");

    // Team Management without active team cannot bid
    const unassignedRes = await request(miniApp)
      .post("/api/v1/teams/00000000-0000-4000-8000-000000000099/bid")
      .set("x-test-mode", "unassigned-tm")
      .send({});
    expect(unassignedRes.status).toBe(403);
    expect(unassignedRes.body.error.code).toBe("TEAM_NOT_ASSIGNED");

    // Team Management cannot bid for another team
    const crossTeamRes = await request(miniApp)
      .post("/api/v1/teams/00000000-0000-4000-8000-000000000088/bid")
      .set("x-test-mode", "tm")
      .send({});
    expect(crossTeamRes.status).toBe(403);
    expect(crossTeamRes.body.error.code).toBe("FORBIDDEN");

    // Team Management can bid for their own derived team
    const ownTeamRes = await request(miniApp)
      .post("/api/v1/teams/00000000-0000-4000-8000-000000000099/bid")
      .set("x-test-mode", "tm")
      .send({});
    expect(ownTeamRes.status).toBe(200);
  });

  it("audits Owner role changes and locks /api/admin/reset outside dev/test", async () => {
    const roleRes = await request(app)
      .patch(`/api/v1/users/${participantId}/role`)
      .set("Cookie", ownerCookie)
      .send({ role: "ADMIN" });
    expect(roleRes.status).toBe(200);
    expect(roleRes.body.data.user.role).toBe("ADMIN");

    const auditRes = await query<{ action: string; details: Record<string, unknown> }>(
      "SELECT action, details FROM audit_logs WHERE action = 'USER_ROLE_CHANGED'"
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0].details.previousValue).toEqual({ role: "PARTICIPANT" });
    expect(auditRes.rows[0].details.newValue).toEqual({ role: "ADMIN" });

    // Non-owner cannot change roles
    const adminRoleRes = await request(app)
      .patch(`/api/v1/users/${participantId}/role`)
      .set("Cookie", adminCookie)
      .send({ role: "PARTICIPANT" });
    expect(adminRoleRes.status).toBe(403);

    // /reset is locked in production
    const prevEnv = env.nodeEnv;
    (env as { nodeEnv: string }).nodeEnv = "production";
    try {
      const prodReset = await request(app)
        .post("/api/admin/reset")
        .set("Cookie", adminCookie)
        .send({ confirmText: "RESET KAIZEN EVENT" });
      expect(prodReset.status).toBe(403);
    } finally {
      (env as { nodeEnv: string }).nodeEnv = prevEnv;
    }

    // Also verify requireAuth rejects missing cookie/header cleanly
    const mini = express();
    mini.get("/protected", requireAuth, (_req, res) => res.json({ ok: true }));
    mini.use(errorHandler);
    const r = await request(mini).get("/protected");
    expect(r.status).toBe(401);
    expect(adminId).toBeTruthy();
  });
});
