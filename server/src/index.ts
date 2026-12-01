import http from "node:http";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { initSocket } from "./socket.js";
import { startAuctionExpirationWorker } from "./workers/auction-expiration.worker.js";
import { startPlatformSyncWorker } from "./workers/platform-sync.worker.js";
import { logger } from "./utils/logger.js";
import { isShuttingDown, setShuttingDown } from "./utils/lifecycle.js";

async function main() {
  await connectDB();
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocket(httpServer);

  // Run workers in-process by default so countdown/finalization events share the Socket.IO server
  // unless REDIS_URL is configured. Overlapping Render deploys briefly run two instances; the
  // expiration worker relies on PostgreSQL FOR UPDATE SKIP LOCKED + advisory locks + idempotent
  // finalization so only one instance finalizes or emits countdowns.
  const expirationWorker = env.enableBackgroundWorkers ? startAuctionExpirationWorker() : null;
  const platformSyncWorker = env.enableBackgroundWorkers ? startPlatformSyncWorker() : null;
  if (!env.enableBackgroundWorkers) {
    logger.info("Background workers disabled (ENABLE_BACKGROUND_WORKERS=false)");
  }

  const shutdown = async (signal: string) => {
    if (isShuttingDown()) return;
    setShuttingDown(true);
    logger.info("Graceful shutdown initiated", { signal });

    expirationWorker?.stop();
    platformSyncWorker?.stop();

    const forceTimer = setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
      await disconnectDB();
      clearTimeout(forceTimer);
      logger.info("Graceful shutdown completed");
      process.exit(0);
    } catch (err) {
      clearTimeout(forceTimer);
      logger.error("Error during graceful shutdown", {
        message: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  httpServer.listen(env.port, "0.0.0.0", () => {
    logger.info("KAIZEN server listening", {
      host: "0.0.0.0",
      port: env.port,
      nodeEnv: env.nodeEnv,
      workersEnabled: env.enableBackgroundWorkers,
    });
  });
}

main().catch((err) => {
  logger.error("Failed to start KAIZEN server", {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
