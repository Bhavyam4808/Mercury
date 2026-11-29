import http from "node:http";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { initSocket } from "./socket.js";
import { startAuctionDeadlineTicker } from "./services/auctionEngine.js";

async function main() {
  await connectDB();
  const app = createApp();
  const httpServer = http.createServer(app);
  initSocket(httpServer);
  startAuctionDeadlineTicker();

  httpServer.listen(env.port, () => {
    console.log(`KAIZEN server listening on http://localhost:${env.port}`);
  });
}

main().catch((err) => {
  console.error("Failed to start KAIZEN server:", err);
  process.exit(1);
});
