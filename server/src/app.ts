import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error.js";
import authRoutes from "./routes/auth.js";
import participantRoutes from "./routes/participants.js";
import ownerRoutes from "./routes/owners.js";
import walletRoutes from "./routes/wallet.js";
import auctionRoutes from "./routes/auctions.js";
import adminRoutes from "./routes/admin.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(",").map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  if (env.nodeEnv !== "test") {
    app.use(
      "/api",
      rateLimit({
        windowMs: 60_000,
        max: 300,
        standardHeaders: true,
        legacyHeaders: false,
      })
    );
  }

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "kaizen-server", timestamp: new Date().toISOString() });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/participants", participantRoutes);
  app.use("/api/profiles", participantRoutes);
  app.use("/api/owners", ownerRoutes);
  app.use("/api/wallet", walletRoutes);
  app.use("/api/auctions", auctionRoutes);
  app.use("/api/admin", adminRoutes);

  app.use(errorHandler);
  return app;
}
