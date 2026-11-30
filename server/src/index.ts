import http from "node:http";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { initSocket } from "./socket.js";
import { startAuctionDeadlineTicker } from "./services/auctionEngine.js";
import { logger } from "./utils/logger.js";

async function main() {
  await connectDB();
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocket(httpServer);
  const ticker = startAuctionDeadlineTicker();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Graceful shutdown initiated", { signal });

    clearInterval(ticker);
    io.close();
    httpServer.close(async () => {
      try {
        await disconnectDB();
        logger.info("Graceful shutdown completed");
        process.exit(0);
      } catch (err) {
        logger.error("Error during DB disconnect", {
          message: err instanceof Error ? err.message : String(err),
        });
        process.exit(1);
      }
    });

    setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  httpServer.listen(env.port, () => {
    logger.info("KAIZEN server listening", { port: env.port, nodeEnv: env.nodeEnv });
  });
}

main().catch((err) => {
  logger.error("Failed to start KAIZEN server", {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
