import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

const noopMiddleware = (_req: Request, _res: Response, next: NextFunction): void => next();

export const globalApiLimiter =
  env.nodeEnv === "test"
    ? noopMiddleware
    : rateLimit({
        windowMs: 60_000,
        max: 300,
        standardHeaders: true,
        legacyHeaders: false,
      });

export const authRateLimiter =
  env.nodeEnv === "test"
    ? noopMiddleware
    : rateLimit({
        windowMs: 60_000,
        max: 20,
        standardHeaders: true,
        legacyHeaders: false,
      });

export const bidRateLimiter =
  env.nodeEnv === "test"
    ? noopMiddleware
    : rateLimit({
        windowMs: 5_000,
        max: 15,
        standardHeaders: true,
        legacyHeaders: false,
      });

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers["x-request-id"];
  const requestId =
    typeof incoming === "string" && incoming.trim().length > 0 && incoming.length <= 64
      ? incoming.trim()
      : crypto.randomUUID();

  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  const startedAt = Date.now();
  res.on("finish", () => {
    logger.info("http_request", {
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });

  next();
}
