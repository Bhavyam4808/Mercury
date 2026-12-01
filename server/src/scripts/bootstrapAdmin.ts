import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../config/db.js";
import { env } from "../config/env.js";

/**
 * Bootstraps the initial ADMIN account from environment variables (ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD)
 * without inserting any mock/seed owners, participants, stats, or auctions.
 */
async function bootstrapAdmin() {
  await connectDB();

  const existing = await query<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE role = 'ADMIN' LIMIT 1"
  );
  if (existing.rows.length > 0) {
    console.log(`Admin account already exists (${existing.rows[0].email}).`);
    await disconnectDB();
    return;
  }

  const passwordHash = await bcrypt.hash(env.adminPassword, 10);
  await query(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'ADMIN', TRUE)`,
    [env.adminName, env.adminEmail, passwordHash]
  );

  await query(
    "INSERT INTO event_settings (key) VALUES ('singleton') ON CONFLICT (key) DO NOTHING"
  );

  console.log(`Bootstrapped ADMIN account: ${env.adminEmail}`);
  await disconnectDB();
}

bootstrapAdmin().catch((err) => {
  console.error("Admin bootstrap error:", err);
  process.exit(1);
});
