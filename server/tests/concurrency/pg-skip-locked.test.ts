import { describe, expect, it } from "vitest";
import { Pool } from "pg";

const testDbUrl = process.env.TEST_DATABASE_URL;

/**
 * Real PostgreSQL multi-connection SKIP LOCKED test.
 * In-memory PGlite serializes transactions over a single connection; this suite
 * runs when TEST_DATABASE_URL points to a real PostgreSQL instance.
 */
describe.skipIf(!testDbUrl)("Real PostgreSQL SKIP LOCKED Concurrency", () => {
  it("claims an expired auction row across two separate TCP connections without double-claiming", async () => {
    const pool = new Pool({ connectionString: testDbUrl });
    const c1 = await pool.connect();
    const c2 = await pool.connect();

    try {
      await c1.query("BEGIN");
      const r1 = await c1.query(
        "SELECT id FROM auctions WHERE status = 'LIVE' AND ends_at <= NOW() LIMIT 1 FOR UPDATE SKIP LOCKED"
      );

      await c2.query("BEGIN");
      const r2 = await c2.query(
        "SELECT id FROM auctions WHERE status = 'LIVE' AND ends_at <= NOW() LIMIT 1 FOR UPDATE SKIP LOCKED"
      );

      // If at least one row was claimed by c1, c2 must skip it
      if (r1.rows.length > 0) {
        expect(r2.rows.map((r) => r.id)).not.toContain(r1.rows[0].id);
      }
      await c1.query("ROLLBACK");
      await c2.query("ROLLBACK");
    } finally {
      c1.release();
      c2.release();
      await pool.end();
    }
  });
});
