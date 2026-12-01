import { query, withTransaction } from "../config/db.js";
import { env } from "../config/env.js";
import { getAuthoritativeServerTime, getRemainingSeconds } from "../utils/time.js";
import { logger } from "../utils/logger.js";
import {
  finalizeAuctionPlayerInTx,
  publishFinalizationEffects,
  type FinalizePlayerResult,
} from "../services/player-assignment.service.js";
import { startAuction } from "../services/auction-engine.service.js";
import {
  getAuctionEventPublisher,
  type CountdownTickCode,
} from "../realtime/event-publisher.js";

const emittedCountdownKeys = new Set<string>();

function resetExpiredEmittedKeys(): void {
  if (emittedCountdownKeys.size > 1000) {
    emittedCountdownKeys.clear();
  }
}

async function tryAcquireCountdownTick(
  auctionId: string,
  deadlineIso: string,
  code: CountdownTickCode
): Promise<boolean> {
  const key = `${auctionId}:${deadlineIso}:${code}`;
  if (emittedCountdownKeys.has(key)) {
    return false;
  }

  // Multi-instance guard on PostgreSQL using session-free transaction-safe advisory lock hash
  if (env.databaseUrl && env.nodeEnv !== "test") {
    try {
      const { rows } = await query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
        [key]
      );
      if (!rows[0]?.acquired) {
        return false;
      }
    } catch {
      // Fall back to in-process guard if advisory lock is unavailable
    }
  }

  resetExpiredEmittedKeys();
  emittedCountdownKeys.add(key);
  return true;
}

/**
 * Claims at most one expired LIVE auction using `FOR UPDATE SKIP LOCKED` and
 * finalizes it atomically inside the same transaction.
 */
async function claimAndFinalizeNextExpiredAuction(): Promise<FinalizePlayerResult | null> {
  const result = await withTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM auctions
       WHERE status = 'LIVE' AND ends_at IS NOT NULL AND ends_at <= NOW()
       ORDER BY ends_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );
    const target = rows[0];
    if (!target) return null;

    return finalizeAuctionPlayerInTx(tx, target.id, {
      onlyIfExpired: true,
      actorId: null,
    });
  });

  if (!result) return null;

  await publishFinalizationEffects(result, null);
  return result;
}

/**
 * Processes all currently expired LIVE auctions.
 * Optionally advances the queue to the next READY (SCHEDULED) player.
 */
export async function processExpiredAuctions(options?: {
  autoAdvanceNext?: boolean;
}): Promise<number> {
  const autoAdvanceNext = options?.autoAdvanceNext ?? false;
  let closedCount = 0;

  while (true) {
    const result = await claimAndFinalizeNextExpiredAuction();
    if (!result) break;

    if (result.changed) {
      closedCount += 1;
      const publisher = getAuctionEventPublisher();
      const nowIso = new Date().toISOString();
      const countdownPayload = {
        auction_id: result.auction.id,
        code: "COUNTDOWN_EXPIRED",
        remaining_seconds: 0,
        bidding_deadline_at: result.auction.ends_at,
        server_time: nowIso,
      };
      publisher.publishToAuction?.(result.auction.id, "auction:countdown", countdownPayload);
      publisher.publish("auction:countdown", countdownPayload);

      if (autoAdvanceNext) {
        const { rows: nextRows } = await query<{ id: string }>(
          "SELECT id FROM auctions WHERE status = 'SCHEDULED' ORDER BY queue_order ASC, created_at ASC LIMIT 1"
        );
        if (nextRows[0]) {
          try {
            await startAuction(nextRows[0].id, result.winnerId ?? result.auction.id, {
              requireReadyOnly: true,
            });
          } catch (err) {
            logger.warn("Auto-advance to next player skipped", {
              auctionId: nextRows[0].id,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        } else {
          const completedPayload = {
            auction_id: result.auction.id,
            auctionId: result.auction.id,
            total_players: 1,
            sold_players: result.outcome === "SOLD" ? 1 : 0,
            unsold_players: result.outcome === "UNSOLD" ? 1 : 0,
          };
          publisher.publishToAuction?.(result.auction.id, "auction:completed", completedPayload);
          publisher.publish("auction:completed", completedPayload);
        }
      }
    }
  }

  return closedCount;
}

/**
 * Emits COUNTDOWN_3 / COUNTDOWN_2 / COUNTDOWN_1 once per (auctionId, deadline)
 * derived purely from PostgreSQL ends_at — no per-second DB writes.
 */
export async function emitCountdownTicks(): Promise<void> {
  const { rows } = await query<{ id: string; ends_at: string }>(
    "SELECT id, ends_at FROM auctions WHERE status = 'LIVE' AND ends_at IS NOT NULL AND ends_at > NOW()"
  );
  if (rows.length === 0) return;

  const dbNow = await getAuthoritativeServerTime();
  const publisher = getAuctionEventPublisher();

  for (const row of rows) {
    const deadlineIso = new Date(row.ends_at).toISOString();
    const remaining = getRemainingSeconds(deadlineIso, dbNow);
    if (remaining >= 1 && remaining <= 3) {
      const code = `COUNTDOWN_${remaining}` as CountdownTickCode;
      const acquired = await tryAcquireCountdownTick(row.id, deadlineIso, code);
      if (acquired) {
        const payload = {
          auction_id: row.id,
          code,
          remaining_seconds: remaining,
          bidding_deadline_at: deadlineIso,
          server_time: dbNow.toISOString(),
        };
        publisher.publishToAuction?.(row.id, "auction:countdown", payload);
        publisher.publish("auction:countdown", payload);
      }
    }
  }
}

export interface ExpirationWorkerHandle {
  stop: () => void;
}

export function startAuctionExpirationWorker(pollIntervalMs = 500): ExpirationWorkerHandle {
  let inFlight = false;

  const runCycle = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await emitCountdownTicks();
      await processExpiredAuctions({ autoAdvanceNext: true });
    } catch (err) {
      logger.error("Auction expiration worker cycle failed", {
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      inFlight = false;
    }
  };

  // Immediate boot recovery for any auctions whose deadline passed during downtime
  void runCycle();

  const timer = setInterval(() => {
    void runCycle();
  }, pollIntervalMs);

  return {
    stop: () => clearInterval(timer),
  };
}

export function clearCountdownDeduplicationForTest(): void {
  emittedCountdownKeys.clear();
}
