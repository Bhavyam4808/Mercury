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

---

## Handoff 2 (Task 3 — KP Wallet & Transactions)

### Needed Changes
1. **`wallet_transactions` / `kp_transactions` table**:
   - Add `idempotency_key TEXT UNIQUE` so `allocate-kp` and `adjust-kp` idempotency is enforced at the database constraint level (currently enforced inside the `FOR UPDATE` transaction via reason-tag matching on `wallet_transactions`).
   - Add `team_wallets` and `kp_transactions` tables (or `team_id` FK) once `teams` is migrated.
   - Add an immutability trigger (`BEFORE UPDATE OR DELETE`) on `wallet_transactions` / `kp_transactions` so transaction rows cannot be modified or deleted at the SQL level.

### Proposed SQL
```sql
ALTER TABLE wallet_transactions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;

CREATE TABLE IF NOT EXISTS team_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  initial_kp INT NOT NULL DEFAULT 0 CHECK (initial_kp >= 0),
  available_kp INT NOT NULL DEFAULT 0 CHECK (available_kp >= 0),
  spent_kp INT NOT NULL DEFAULT 0 CHECK (spent_kp >= 0),
  reserved_kp INT NOT NULL DEFAULT 0 CHECK (reserved_kp >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kp_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  auction_id UUID REFERENCES auctions(id) ON DELETE SET NULL,
  player_id UUID,
  bid_id UUID REFERENCES bids(id) ON DELETE SET NULL,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN (
    'INITIAL_ALLOCATION', 'PLAYER_PURCHASE', 'PLAYER_REFUND',
    'MANUAL_ADJUSTMENT', 'RESERVATION', 'RESERVATION_RELEASE'
  )),
  amount_kp INT NOT NULL,
  balance_before_kp INT NOT NULL CHECK (balance_before_kp >= 0),
  balance_after_kp INT NOT NULL CHECK (balance_after_kp >= 0),
  description TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Dependent Server Code
- `server/src/repositories/walletRepository.ts`
- `server/src/services/wallet.service.ts`
- `server/src/routes/v1/teams.ts`
- `server/src/routes/v1/admin.ts`

---

## Handoff 3 (Task 4 — Auction State Machine, Queue & Settings)

### Needed Changes
1. **`auctions` table**:
   - Allow `'DRAFT'` and `'READY'` in `auctions.status` CHECK constraint (currently mapped onto `'CREATED'` -> `DRAFT` and `'SCHEDULED'` -> `READY` in `auctionRepository.ts`).
   - Add `bidding_deadline_at TIMESTAMPTZ` (alias/successor to `ends_at`), `bid_sequence INT NOT NULL DEFAULT 0`, `current_player_id UUID`.
2. **`auction_players`, `player_assignments`, `auction_activity` tables**:
   - Support multi-player auction sessions, unique per-auction player assignments, and sequential activity feed records (currently `auction_activity` events are written to `audit_logs` with `entity_type = 'AuctionActivity'`).
3. **`event_settings` table**:
   - Add `allow_custom_bid_amounts BOOLEAN NOT NULL DEFAULT TRUE`, `max_bid_kp INT`, and `end_auction_policy TEXT NOT NULL DEFAULT 'SETTLE_ACTIVE_BID'`.

### Proposed SQL
```sql
ALTER TABLE auctions DROP CONSTRAINT IF EXISTS auctions_status_check;
ALTER TABLE auctions
  ADD CONSTRAINT auctions_status_check
  CHECK (status IN ('DRAFT', 'READY', 'CREATED', 'SCHEDULED', 'LIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'));

CREATE TABLE IF NOT EXISTS auction_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES participant_profiles(id) ON DELETE CASCADE,
  queue_position INT NOT NULL,
  base_price_kp INT NOT NULL CHECK (base_price_kp >= 0),
  final_price_kp INT,
  status TEXT NOT NULL DEFAULT 'IN_QUEUE',
  assigned_team_id UUID,
  sold_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (auction_id, player_id)
);

CREATE TABLE IF NOT EXISTS auction_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  player_id UUID,
  team_id UUID,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE event_settings
  ADD COLUMN IF NOT EXISTS allow_custom_bid_amounts BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS max_bid_kp INT,
  ADD COLUMN IF NOT EXISTS end_auction_policy TEXT NOT NULL DEFAULT 'SETTLE_ACTIVE_BID';
```

### Dependent Server Code
- `server/src/repositories/auctionRepository.ts`
- `server/src/services/auction-engine.service.ts`
- `server/src/services/settingsService.ts`
- `server/src/routes/v1/auctions.ts`

---

## Handoff 4 (Task 5 — Immutable Bids & `bid_sequence`)

### Needed Changes
1. **`bids` table**:
   - Add `bid_sequence INT NOT NULL` and a `UNIQUE (auction_id, participant_id, bid_sequence)` constraint so gap-free per-player bid sequence numbers are persisted and enforced at the database level.
   - Add a `BEFORE UPDATE OR DELETE` immutability trigger on `bids` (now that `bidding.service.ts` no longer updates `bids.status` to `OUTBID` or `WON` in place).
   - Add `team_id UUID` and `bidder_user_id UUID` columns when `teams` is migrated.

### Proposed SQL
```sql
ALTER TABLE bids
  ADD COLUMN IF NOT EXISTS bid_sequence INT,
  ADD COLUMN IF NOT EXISTS team_id UUID,
  ADD COLUMN IF NOT EXISTS bidder_user_id UUID REFERENCES users(id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bids_auction_player_seq
  ON bids(auction_id, participant_id, bid_sequence)
  WHERE bid_sequence IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_bid_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'bids table is immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bids_immutable ON bids;
CREATE TRIGGER trg_bids_immutable
  BEFORE UPDATE OR DELETE ON bids
  FOR EACH ROW EXECUTE FUNCTION prevent_bid_mutation();
```

### Dependent Server Code
- `server/src/services/bidding.service.ts`
- `server/src/routes/v1/auctions.ts`
- `server/src/routes/auctions.ts`

---

## Handoff 5 (Task 8 — Workspace & Activity Indexes)

### Needed Changes
1. **`audit_logs` index**:
   - Add a composite index on `(entity_type, timestamp DESC)` so paginated `GET /api/v1/owner/auction-activity` queries remain fast as activity grows.

### Proposed SQL
```sql
CREATE INDEX IF NOT EXISTS idx_audit_entity_type_time
  ON audit_logs(entity_type, timestamp DESC);
```

### Dependent Server Code
- `server/src/repositories/workspaceRepository.ts`
- `server/src/routes/v1/owner.ts`
- `server/src/routes/v1/team.ts`

---

## Handoff 6 (Task 10 — Competitive Programming Platform Profiles)

### Needed Changes
1. **`platform_stats` / `player_platform_profiles` table**:
   - Allow `'HACKERRANK'` in `platform_stats.platform` CHECK constraint.
   - Add `profile_url TEXT NOT NULL DEFAULT ''` and `verification_status TEXT NOT NULL DEFAULT 'PENDING'` columns to `platform_stats`.

### Proposed SQL
```sql
ALTER TABLE platform_stats DROP CONSTRAINT IF EXISTS platform_stats_platform_check;
ALTER TABLE platform_stats
  ADD CONSTRAINT platform_stats_platform_check
  CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'HACKERRANK', 'LEETCODE', 'GITHUB'));

ALTER TABLE platform_stats
  ADD COLUMN IF NOT EXISTS profile_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'PENDING';
```

### Dependent Server Code
- `server/src/integrations/*`
- `server/src/services/platform-sync.service.ts`
- `server/src/routes/v1/players.ts`
