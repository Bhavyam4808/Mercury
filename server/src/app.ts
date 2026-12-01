import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { query } from "./config/db.js";
import { isShuttingDown } from "./utils/lifecycle.js";
import { errorHandler } from "./middleware/error.js";
import { globalApiLimiter, requestIdMiddleware } from "./middleware/rate-limit.js";
import authRoutes from "./routes/auth.js";
import participantRoutes from "./routes/participants.js";
import ownerRoutes from "./routes/owners.js";
import walletRoutes from "./routes/wallet.js";
import auctionRoutes from "./routes/auctions.js";
import adminRoutes from "./routes/admin.js";
import v1Routes from "./routes/v1/index.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(requestIdMiddleware);
  app.use(helmet());

  const allowedOrigins = Array.from(
    new Set(
      [...env.corsOrigin.split(","), env.frontendUrl]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "1mb" }));

  app.use("/api", globalApiLimiter);

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "kaizen-server", timestamp: new Date().toISOString() });
  });

  app.get("/api/ready", async (_req, res) => {
    if (isShuttingDown()) {
      res.status(503).json({ status: "not_ready", reason: "shutting_down" });
      return;
    }
    try {
      await query("SELECT 1");
      res.json({ status: "ready", database: "connected", timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: "not_ready", database: "disconnected" });
    }
  });

  // Versioned v1 API
  app.use("/api/v1", v1Routes);

  // Legacy /api routes (preserved for existing client compatibility)
  app.use("/api/auth", authRoutes);
  app.use("/api/participants", participantRoutes);
  app.use("/api/profiles", participantRoutes);
  app.use("/api/owners", ownerRoutes);
  app.use("/api/wallet", walletRoutes);
  app.use("/api/auctions", auctionRoutes);
  app.use("/api/admin", adminRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });

  app.use(errorHandler);
  return app;
}
