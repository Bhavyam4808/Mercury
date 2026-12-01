import type { Server as SocketIOServer } from "socket.io";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

/**
 * Attaches @socket.io/redis-adapter when REDIS_URL is configured (Decision D5).
 * Single-instance mode works without Redis when REDIS_URL is unset.
 */
export async function attachRedisAdapterIfConfigured(io: SocketIOServer): Promise<void> {
  if (!env.redisUrl) {
    logger.info("Socket.IO running in single-instance mode (REDIS_URL unset)");
    return;
  }

  try {
    // Dynamic imports keep Redis optional for single-instance / test environments
    const redisMod = (await import("redis" as string)) as {
      createClient: (opts: { url: string }) => {
        connect: () => Promise<void>;
        duplicate: () => unknown;
        on: (event: string, cb: (err: Error) => void) => void;
      };
    };
    const adapterMod = (await import("@socket.io/redis-adapter" as string)) as {
      createAdapter: (pub: unknown, sub: unknown) => Parameters<SocketIOServer["adapter"]>[0];
    };

    const pubClient = redisMod.createClient({ url: env.redisUrl });
    const subClient = pubClient.duplicate() as typeof pubClient;

    pubClient.on("error", (err) => logger.error("Redis pubClient error", { message: err.message }));
    subClient.on("error", (err) => logger.error("Redis subClient error", { message: err.message }));

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(adapterMod.createAdapter(pubClient, subClient));
    logger.info("Socket.IO Redis adapter attached");
  } catch (err) {
    const logFn = env.nodeEnv === "production" ? logger.error.bind(logger) : logger.warn.bind(logger);
    logFn("Redis adapter not attached; falling back to single-instance Socket.IO", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
