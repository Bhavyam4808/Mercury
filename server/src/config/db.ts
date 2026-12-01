import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type QueryResultRow } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export interface DbClient {
  query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

let pool: Pool | null = null;
let pglite: PGlite | null = null;
let txQueue: Promise<unknown> = Promise.resolve();

export async function connectDB(): Promise<void> {
  if (env.databaseUrl && env.nodeEnv !== "test") {
    if (!pool) {
      pool = new Pool({
        connectionString: env.databaseUrl,
        ssl: env.databaseUrl.includes("supabase") ? { rejectUnauthorized: false } : undefined,
      });
      pool.on("error", (err) => {
        logger.error("Unexpected PostgreSQL pool error", { message: err.message });
      });
    }
    await pool.query("SELECT 1");
    return;
  }

  if (!pglite) {
    // Use in-memory PGlite in tests; persistent local directory in dev when DATABASE_URL is unset
    const dataDir =
      env.nodeEnv === "test"
        ? undefined
        : path.resolve(REPO_ROOT, ".pglite-data");
    pglite = new PGlite(dataDir);
    await pglite.waitReady;
    await ensureSchema();
  }
}

export async function ensureSchema(): Promise<void> {
  const candidates = [
    path.resolve(REPO_ROOT, "supabase/schema.sql"),
    path.resolve(process.cwd(), "supabase/schema.sql"),
    path.resolve(process.cwd(), "../supabase/schema.sql"),
  ];
  const schemaPath = candidates.find((p) => fs.existsSync(p));
  if (!schemaPath) return;
  const sql = fs.readFileSync(schemaPath, "utf8");
  // PGlite doesn't need pgcrypto if gen_random_uuid() is built-in (PG13+), strip CREATE EXTENSION if needed
  if (pglite) {
    const cleaned = sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, "");
    await pglite.exec(cleaned);
  } else if (pool) {
    await pool.query(sql);
  }
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number | null }> {
  if (pool) {
    const res = await pool.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rowCount };
  }
  if (!pglite) await connectDB();
  const res = await pglite!.query<T>(sql, params);
  return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const wrapped: DbClient = {
        query: async <R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await client.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rowCount };
        },
      };
      const result = await fn(wrapped);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // PGlite serializes concurrent transactions cleanly via a promise queue
  const run = txQueue.then(async () => {
    if (!pglite) await connectDB();
    return pglite!.transaction(async (tx) => {
      const wrapped: DbClient = {
        query: async <R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await tx.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
      };
      return fn(wrapped);
    });
  });
  txQueue = run.catch(() => {});
  return run;
}

export async function disconnectDB(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
  if (pglite) {
    await pglite.close();
    pglite = null;
  }
}
