import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { parseEnv } from "../../src/config/env.js";
import { connectDB, disconnectDB } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { AppError, ERROR_CODES, errorHandler } from "../../src/middleware/error.js";
import { validateUuidParam } from "../../src/middleware/validate.js";
import { parsePagination } from "../../src/utils/pagination.js";
import { redactObject } from "../../src/utils/logger.js";
import { isValidIdempotencyKey } from "../../src/utils/idempotency.js";
import { addSeconds, getRemainingSeconds } from "../../src/utils/time.js";
import { setShuttingDown } from "../../src/utils/lifecycle.js";

describe("Task 1: Server Foundation", () => {
  describe("Environment validation (parseEnv)", () => {
    it("provides safe defaults in development and test", () => {
      const cfg = parseEnv({ NODE_ENV: "development" });
      expect(cfg.port).toBe(4000);
      expect(cfg.auctionDefaultDurationSeconds).toBe(10);
      expect(cfg.auctionMinBidIncrementKp).toBe(1);
      expect(cfg.platformSyncEnabled).toBe(true);
      expect(cfg.jwtSecret.length).toBeGreaterThanOrEqual(32);
    });

    it("fails fast in production when JWT_SECRET or DATABASE_URL is missing", () => {
      expect(() =>
        parseEnv({ NODE_ENV: "production", DATABASE_URL: "postgres://db" })
      ).toThrow(/JWT_SECRET/);

      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          JWT_SECRET: "a".repeat(32),
        })
      ).toThrow(/DATABASE_URL/);
    });

    it("accepts SUPABASE_DB_URL and CODEFORCES_API_BASE_URL aliases in production", () => {
      const cfg = parseEnv({
        NODE_ENV: "production",
        JWT_SECRET: "x".repeat(32),
        SUPABASE_DB_URL: "postgres://supabase.example.com/db",
        CORS_ORIGIN: "https://kaizen.vercel.app",
        CODEFORCES_API_BASE_URL: "https://codeforces.com/api",
      });
      expect(cfg.databaseUrl).toBe("postgres://supabase.example.com/db");
      expect(cfg.codeforcesApiBase).toBe("https://codeforces.com/api");
    });

    it("rejects placeholder JWT_SECRET, missing CORS_ORIGIN, insecure SameSite=None, and partial Cloudinary in production", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          JWT_SECRET: "change-me-to-a-long-random-secret-at-least-32-chars",
          DATABASE_URL: "postgres://db",
          CORS_ORIGIN: "https://kaizen.vercel.app",
        })
      ).toThrow(/placeholder/);

      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          JWT_SECRET: "x".repeat(32),
          DATABASE_URL: "postgres://db",
        })
      ).toThrow(/CORS_ORIGIN/);

      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          JWT_SECRET: "x".repeat(32),
          DATABASE_URL: "postgres://db",
          CORS_ORIGIN: "https://kaizen.vercel.app",
          COOKIE_SAME_SITE: "none",
          COOKIE_SECURE: "false",
        })
      ).toThrow(/COOKIE_SECURE/);

      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          JWT_SECRET: "x".repeat(32),
          DATABASE_URL: "postgres://db",
          CORS_ORIGIN: "https://kaizen.vercel.app",
          CLOUDINARY_CLOUD_NAME: "demo",
        })
      ).toThrow(/CLOUDINARY/);
    });

    it("rejects invalid PORT values", () => {
      expect(() => parseEnv({ PORT: "99999" })).toThrow(/Invalid environment configuration/);
    });
  });

  describe("Error envelope & validation", () => {
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.get("/api/v1/fail-app", (_req, _res, next) => {
      next(
        new AppError("Not enough KP", 400, ERROR_CODES.INSUFFICIENT_KP, {
          required: 500,
          available: 200,
        })
      );
    });
    miniApp.get("/api/v1/fail-db", (_req, _res, next) => {
      next({ code: "23505", detail: "Key (email)=(a@b.c) already exists." });
    });
    miniApp.get("/api/v1/items/:id", validateUuidParam("id"), (_req, res) => {
      res.json({ success: true, data: { ok: true } });
    });
    miniApp.get("/api/legacy-fail", (_req, _res, next) => {
      next(new AppError("Legacy error", 400, ERROR_CODES.BAD_REQUEST));
    });
    miniApp.use(errorHandler);

    it("formats /api/v1 errors using { success: false, error: { code, message, details } }", async () => {
      const res = await request(miniApp).get("/api/v1/fail-app");
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        error: {
          code: "INSUFFICIENT_KP",
          message: "Not enough KP",
          details: { required: 500, available: 200 },
        },
      });
    });

    it("sanitizes raw PostgreSQL errors without leaking SQL details", async () => {
      const res = await request(miniApp).get("/api/v1/fail-db");
      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("CONFLICT");
      expect(JSON.stringify(res.body)).not.toContain("Key (email)");
    });

    it("validates UUID path params with INVALID_INPUT on /api/v1", async () => {
      const res = await request(miniApp).get("/api/v1/items/not-a-uuid");
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_INPUT");
    });

    it("preserves legacy { error } shape on /api/*", async () => {
      const res = await request(miniApp).get("/api/legacy-fail");
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Legacy error" });
    });
  });

  describe("Health & Readiness routes", () => {
    let app: ReturnType<typeof createApp>;

    beforeAll(async () => {
      process.env.NODE_ENV = "test";
      await connectDB();
      app = createApp();
    });

    afterAll(async () => {
      await disconnectDB();
    });

    it("serves GET /api/health, GET /api/v1/health, and GET /api/v1/ready with X-Request-Id", async () => {
      const legacy = await request(app).get("/api/health");
      expect(legacy.status).toBe(200);
      expect(legacy.body.status).toBe("ok");
      expect(legacy.headers["x-request-id"]).toBeTruthy();

      const v1Health = await request(app).get("/api/v1/health");
      expect(v1Health.status).toBe(200);
      expect(v1Health.body.success).toBe(true);
      expect(v1Health.body.data.status).toBe("ok");

      const v1Ready = await request(app).get("/api/v1/ready");
      expect(v1Ready.status).toBe(200);
      expect(v1Ready.body.success).toBe(true);
      expect(v1Ready.body.data.status).toBe("ready");
      expect(JSON.stringify(v1Ready.body)).not.toContain("DATABASE_URL");

      setShuttingDown(true);
      try {
        const shuttingReady = await request(app).get("/api/v1/ready");
        expect(shuttingReady.status).toBe(503);
        const legacyReady = await request(app).get("/api/ready");
        expect(legacyReady.status).toBe(503);
      } finally {
        setShuttingDown(false);
      }
    });
  });

  describe("Utilities (pagination, logger redaction, idempotency, time)", () => {
    it("parses pagination with bounds", () => {
      expect(parsePagination({ page: "2", limit: "10" })).toEqual({
        page: 2,
        limit: 10,
        offset: 10,
      });
    });

    it("redacts sensitive fields in logs", () => {
      const redacted = redactObject({
        userId: "u1",
        password: "secret",
        supabaseServiceRoleKey: "key",
        nested: { token: "abc", ok: 1 },
      });
      expect(redacted.password).toBe("[REDACTED]");
      expect(redacted.supabaseServiceRoleKey).toBe("[REDACTED]");
      expect((redacted.nested as Record<string, unknown>).token).toBe("[REDACTED]");
      expect((redacted.nested as Record<string, unknown>).ok).toBe(1);
    });

    it("validates idempotency keys and computes remaining seconds", () => {
      expect(isValidIdempotencyKey("bid-1234")).toBe(true);
      expect(isValidIdempotencyKey("ab")).toBe(false);
      const now = new Date("2026-01-01T00:00:00.000Z");
      const deadline = addSeconds(now, 10);
      expect(getRemainingSeconds(deadline, now)).toBe(10);
      expect(getRemainingSeconds(now, addSeconds(now, 5))).toBe(0);
    });
  });
});
