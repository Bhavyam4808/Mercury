import { query, type DbClient } from "../config/db.js";

/**
 * Returns the authoritative server time from PostgreSQL when a DB client is provided
 * or falls back to the server clock. Never trusts client-supplied timestamps.
 */
export async function getAuthoritativeServerTime(client?: DbClient): Promise<Date> {
  try {
    const exec = client ?? { query };
    const { rows } = await exec.query<{ now: string | Date }>("SELECT NOW() AS now");
    const raw = rows[0]?.now;
    if (raw) {
      return raw instanceof Date ? raw : new Date(raw);
    }
  } catch {
    // Fallback to host clock if DB query is unavailable
  }
  return new Date();
}

export function addSeconds(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

export function getRemainingSeconds(deadline: Date | string, now: Date = new Date()): number {
  const deadlineMs = deadline instanceof Date ? deadline.getTime() : new Date(deadline).getTime();
  return Math.max(0, Math.ceil((deadlineMs - now.getTime()) / 1000));
}
