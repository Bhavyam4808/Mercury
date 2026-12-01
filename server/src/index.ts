import http from "node:http";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { initSocket } from "./socket.js";
import { startAuctionDeadlineTicker } from "./services/auctionEngine.js";

async function main() {
  await connectDB();
  const app = createApp();
  const httpServer = http.createServer(app);
  initSocket(httpServer);
  const ticker = startAuctionDeadlineTicker();

  const shutdown = async () => {
    clearInterval(ticker);
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDB();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  httpServer.listen(env.port, () => {
    console.log(`KAIZEN server listening on http://localhost:${env.port}`);
  });
}

main().catch((err) => {
  console.error("Failed to start KAIZEN server:", err);
  process.exit(1);
});
