# Database Schema Handoff (`docs/server/`)

This file tracks schema changes needed by the server that fall outside the server scope fence (`supabase/schema.sql` is owned by the DB teammate). Server code uses thin repositories in `server/src/repositories/` so it works against the current schema today and wires cleanly once these migrations are applied.

---

## Handoff 1 (Task 2 — Auth, RBAC & Audit Logs)

### Needed Changes
1. **`users` table**:
   - Allow `'TEAM_MANAGEMENT'` in `users.role` CHECK constraint (`'ADMIN'`, `'OWNER'`, `'TEAM_MANAGEMENT'`, `'PARTICIPANT'`).
   - Add `supabase_uid UUID UNIQUE` so Supabase Auth `sub` (`auth.uid()`) maps directly to `users.id` without relying solely on email matching.
2. **`teams` & `team_members` tables**:
   - Needed for `TEAM_MANAGEMENT` RBAC (`requireTeamMembership`) so team managers are bound to an active team in PostgreSQL rather than using `users.owner_number`.
3. **`audit_logs` table**:
   - Add `ip_address TEXT`, `user_agent TEXT`, `previous_value JSONB`, `new_value JSONB` columns (until then, the server stores these fields inside `audit_logs.details` JSONB).

### Proposed SQL
```sql
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('ADMIN', 'OWNER', 'TEAM_MANAGEMENT', 'PARTICIPANT'));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS supabase_uid UUID UNIQUE;

CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  short_name TEXT NOT NULL UNIQUE,
  logo_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  membership_role TEXT NOT NULL DEFAULT 'MANAGER',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, user_id)
);

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS ip_address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS previous_value JSONB,
  ADD COLUMN IF NOT EXISTS new_value JSONB;
```

### Dependent Server Code
- `server/src/repositories/authRepository.ts`
- `server/src/repositories/auditRepository.ts`
- `server/src/middleware/auth.ts`
- `server/src/routes/v1/auth.ts`
