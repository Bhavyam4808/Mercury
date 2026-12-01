# Consolidated Database Schema Handoff (`docs/server/DB_HANDOFF.md`)

All items below fall outside the server scope fence (`supabase/schema.sql` is owned by the DB teammate). Every entry is grouped by table, tagged with dependent server code, and marked **Degraded** (server works on current schema via repository fallback) or **Blocked** (requires migration before full feature activation).

---

## 1. `users`
- **Status**: **Degraded** (legacy `OWNER` / `ADMIN` / `PARTICIPANT` work today; `TEAM_MANAGEMENT` role requires constraint update).
- **Dependent Server Code**: `server/src/repositories/authRepository.ts`, `server/src/middleware/auth.ts`, `server/src/routes/v1/users.ts`.
```sql
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('ADMIN', 'OWNER', 'TEAM_MANAGEMENT', 'PARTICIPANT'));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS supabase_uid UUID UNIQUE;
```

## 2. `teams` & `team_members`
- **Status**: **Degraded** (`getActiveTeamMembership` falls back to `users.owner_number`; `POST/DELETE /api/v1/teams/:teamId/members` is **Blocked** until `team_members` exists).
- **Dependent Server Code**: `server/src/repositories/authRepository.ts`, `server/src/services/admin-data.service.ts`, `server/src/routes/v1/teams.ts`.
```sql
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
```

## 3. `auctions` & `auction_players`
- **Status**: **Degraded** (`auctionRepository.ts` maps `DRAFT <-> CREATED` and `READY <-> SCHEDULED` on `auctions`).
- **Dependent Server Code**: `server/src/repositories/auctionRepository.ts`, `server/src/services/auction-engine.service.ts`, `server/src/routes/v1/auctions.ts`.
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
```

## 4. `bids` (Immutability & `bid_sequence`)
- **Status**: **Degraded** (`bidding.service.ts` never mutates `bids` and computes gap-free `bid_sequence` inside the `FOR UPDATE` transaction).
- **Dependent Server Code**: `server/src/services/bidding.service.ts`, `server/src/routes/v1/auctions.ts`.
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

## 5. `owner_wallets` / `team_wallets` & `wallet_transactions` / `kp_transactions`
- **Status**: **Degraded** (server uses `owner_wallets` & `wallet_transactions` with atomic `[idempotency:<key>]` tag lookup inside `FOR UPDATE`).
- **Dependent Server Code**: `server/src/repositories/walletRepository.ts`, `server/src/services/wallet.service.ts`.
```sql
ALTER TABLE wallet_transactions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;

CREATE OR REPLACE FUNCTION prevent_wallet_tx_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'wallet_transactions table is immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wallet_tx_immutable ON wallet_transactions;
CREATE TRIGGER trg_wallet_tx_immutable
  BEFORE UPDATE OR DELETE ON wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION prevent_wallet_tx_mutation();
```

## 6. `platform_stats`
- **Status**: **Degraded** (`HACKERRANK` falls back to `audit_logs` if `23514` constraint triggers).
- **Dependent Server Code**: `server/src/services/platform-sync.service.ts`, `server/src/routes/v1/players.ts`.
```sql
ALTER TABLE platform_stats DROP CONSTRAINT IF EXISTS platform_stats_platform_check;
ALTER TABLE platform_stats
  ADD CONSTRAINT platform_stats_platform_check
  CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'HACKERRANK', 'LEETCODE', 'GITHUB'));

ALTER TABLE platform_stats
  ADD COLUMN IF NOT EXISTS profile_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'PENDING';
```

## 7. `event_settings` & `audit_logs`
- **Status**: **Degraded** (`settingsService.ts` stores v1 settings in `anti_sniping_settings` JSONB; `auditRepository.ts` stores `ipAddress`/`userAgent`/`previousValue`/`newValue` in `details` JSONB).
- **Dependent Server Code**: `server/src/services/settingsService.ts`, `server/src/repositories/auditRepository.ts`, `server/src/repositories/workspaceRepository.ts`.
```sql
ALTER TABLE event_settings
  ADD COLUMN IF NOT EXISTS allow_custom_bid_amounts BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS max_bid_kp INT,
  ADD COLUMN IF NOT EXISTS end_auction_policy TEXT NOT NULL DEFAULT 'SETTLE_ACTIVE_BID';

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS ip_address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS previous_value JSONB,
  ADD COLUMN IF NOT EXISTS new_value JSONB;

CREATE INDEX IF NOT EXISTS idx_audit_entity_type_time
  ON audit_logs(entity_type, timestamp DESC);
```

## 8. Supabase RLS Policies (Recommended for Direct Supabase Client Access)
- **Status**: **Degraded** (all server routes enforce RBAC in Express middleware).
```sql
ALTER TABLE owner_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
```
