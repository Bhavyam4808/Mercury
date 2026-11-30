import { env } from "../config/env.js";
import { query } from "../config/db.js";
import { logger } from "../utils/logger.js";
import { platformService } from "../services/platform-sync.service.js";

export interface PlatformSyncWorkerHandle {
  stop: () => void;
}

/**
 * Background synchronization worker for stale or PENDING platform profiles.
 * Gated by PLATFORM_SYNC_ENABLED and completely decoupled from live bidding.
 */
export async function runPlatformSyncBatch(limit = 5): Promise<number> {
  if (!env.platformSyncEnabled) return 0;

  const { rows } = await query<{ id: string }>(
    `SELECT DISTINCT p.id
     FROM participant_profiles p
     LEFT JOIN platform_stats ps ON ps.participant_id = p.id
     WHERE p.auction_status = 'AVAILABLE'
       AND (ps.id IS NULL OR ps.sync_status = 'PENDING')
     LIMIT $1`,
    [limit]
  );

  for (const row of rows) {
    try {
      await platformService.syncAllPlatformsForParticipant(row.id);
    } catch (err) {
      logger.warn("Background platform sync error", {
        participantId: row.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return rows.length;
}

export function startPlatformSyncWorker(intervalMs = 5 * 60 * 1000): PlatformSyncWorkerHandle {
  if (!env.platformSyncEnabled) {
    logger.info("Platform sync worker disabled (PLATFORM_SYNC_ENABLED=false)");
    return { stop: () => {} };
  }

  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    void runPlatformSyncBatch()
      .catch((err) => {
        logger.error("Platform sync worker cycle failed", {
          message: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
  };
}
