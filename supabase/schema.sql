-- KAIZEN Competitive Intelligence & Auction Arena — Supabase PostgreSQL Schema

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'OWNER', 'PARTICIPANT')),
  owner_number INT UNIQUE CHECK (owner_number BETWEEN 1 AND 10),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS participant_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  codeforces_handle TEXT NOT NULL DEFAULT '',
  codechef_handle TEXT NOT NULL DEFAULT '',
  leetcode_handle TEXT NOT NULL DEFAULT '',
  github_username TEXT NOT NULL DEFAULT '',
  hackerrank_handle TEXT NOT NULL DEFAULT '',
  gfg_handle TEXT NOT NULL DEFAULT '',
  enrollment_number TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  year INT,
  is_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  profile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  auction_status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (auction_status IN ('AVAILABLE', 'LIVE', 'SOLD', 'UNSOLD', 'WITHDRAWN')),
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acquired_price INT NOT NULL DEFAULT 0 CHECK (acquired_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS hackerrank_handle TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS gfg_handle TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS enrollment_number TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS year INT;
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS is_eligible BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_participants_status ON participant_profiles(auction_status);
CREATE INDEX IF NOT EXISTS idx_participants_owner ON participant_profiles(owner_id);

CREATE TABLE IF NOT EXISTS platform_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id UUID NOT NULL REFERENCES participant_profiles(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CONSTRAINT platform_stats_platform_check CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'LEETCODE', 'GITHUB', 'HACKERRANK', 'GEEKSFORGEEKS', 'OTHER')),
  handle TEXT NOT NULL DEFAULT '',
  profile_url TEXT NOT NULL DEFAULT '',
  current_rating INT,
  highest_rating INT,
  rank TEXT NOT NULL DEFAULT '',
  stars INT,
  total_solved INT,
  contest_count INT,
  global_rank INT,
  country_rank INT,
  rating_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  difficulty_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  extra_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_mock_data BOOLEAN NOT NULL DEFAULT FALSE,
  last_synced_at TIMESTAMPTZ,
  sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN ('SYNCED', 'UNAVAILABLE', 'ERROR', 'PENDING')),
  error_message TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id, platform)
);

ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS profile_url TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS stars INT;
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS global_rank INT;
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS country_rank INT;
ALTER TABLE platform_stats DROP CONSTRAINT IF EXISTS platform_stats_platform_check;
ALTER TABLE platform_stats ADD CONSTRAINT platform_stats_platform_check
  CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'LEETCODE', 'GITHUB', 'HACKERRANK', 'OTHER'));

CREATE TABLE IF NOT EXISTS owner_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  initial_balance INT NOT NULL CHECK (initial_balance >= 0),
  balance INT NOT NULL CHECK (balance >= 0),
  reserved_balance INT NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0 AND reserved_balance <= balance),
  total_spent INT NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
  acquired_count INT NOT NULL DEFAULT 0 CHECK (acquired_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auctions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id UUID NOT NULL REFERENCES participant_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED', 'COMPLETED', 'CANCELLED')),
  starting_bid INT NOT NULL CHECK (starting_bid >= 0),
  current_bid INT NOT NULL DEFAULT 0 CHECK (current_bid >= 0),
  current_bidder_id UUID REFERENCES users(id) ON DELETE SET NULL,
  minimum_increment INT NOT NULL CHECK (minimum_increment >= 1),
  duration_seconds INT NOT NULL DEFAULT 10 CHECK (duration_seconds >= 5),
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  paused_remaining_ms INT,
  winner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  final_price INT CHECK (final_price IS NULL OR final_price >= 0),
  queue_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auctions_status_queue ON auctions(status, queue_order);
CREATE INDEX IF NOT EXISTS idx_auctions_participant ON auctions(participant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_auctions_participant_active ON auctions(participant_id) WHERE status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED');

CREATE TABLE IF NOT EXISTS bids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES participant_profiles(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INT NOT NULL CHECK (amount >= 1),
  bid_sequence INT NOT NULL DEFAULT 1 CHECK (bid_sequence >= 1),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED', 'OUTBID', 'WON', 'CANCELLED')),
  idempotency_key TEXT NOT NULL,
  UNIQUE (auction_id, owner_id, idempotency_key)
);

ALTER TABLE bids ADD COLUMN IF NOT EXISTS bid_sequence INT NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_bids_auction_time ON bids(auction_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_bids_timestamp ON bids(timestamp DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bids_auction_sequence ON bids(auction_id, bid_sequence);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('INITIAL_ALLOCATION', 'BID_DEDUCTION', 'REFUND', 'ADMIN_ADJUSTMENT', 'AUCTION_SETTLEMENT')),
  amount INT NOT NULL,
  previous_balance INT NOT NULL,
  new_balance INT NOT NULL,
  previous_reserved INT NOT NULL DEFAULT 0,
  new_reserved INT NOT NULL DEFAULT 0,
  participant_id UUID REFERENCES participant_profiles(id) ON DELETE SET NULL,
  auction_id UUID REFERENCES auctions(id) ON DELETE SET NULL,
  bid_id UUID REFERENCES bids(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'REVERSED')),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE INDEX IF NOT EXISTS idx_wallet_tx_owner_time ON wallet_transactions(owner_id, timestamp DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_idempotency
  ON wallet_transactions(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS event_settings (
  key TEXT PRIMARY KEY DEFAULT 'singleton',
  event_name TEXT NOT NULL DEFAULT 'KAIZEN Competitive Intelligence & Auction Arena',
  event_status TEXT NOT NULL DEFAULT 'REGISTRATION' CHECK (event_status IN ('REGISTRATION', 'PROFILE_VERIFICATION', 'AUCTION_PREPARATION', 'LIVE_AUCTION', 'COMPLETED')),
  auction_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  initial_owner_kp INT NOT NULL DEFAULT 25000,
  default_starting_bid INT NOT NULL DEFAULT 500,
  minimum_increment INT NOT NULL DEFAULT 100,
  auction_duration_seconds INT NOT NULL DEFAULT 10 CHECK (auction_duration_seconds >= 5),
  max_participants_per_owner INT NOT NULL DEFAULT 10,
  allow_simultaneous_auctions BOOLEAN NOT NULL DEFAULT FALSE,
  reveal_owner_to_participant BOOLEAN NOT NULL DEFAULT TRUE,
  reveal_auction_status_to_participant BOOLEAN NOT NULL DEFAULT TRUE,
  anti_sniping_settings JSONB NOT NULL DEFAULT '{"enabled": true, "windowSeconds": 10, "extensionSeconds": 15}'::jsonb,
  leaderboard_sort_by TEXT NOT NULL DEFAULT 'REMAINING_KP' CHECK (leaderboard_sort_by IN ('REMAINING_KP', 'ACQUIRED_COUNT', 'TOTAL_SPENT')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action TEXT NOT NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(timestamp DESC);

CREATE TABLE IF NOT EXISTS owner_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  owner_name TEXT NOT NULL DEFAULT '',
  owner_number INT UNIQUE CHECK (owner_number BETWEEN 1 AND 10),
  initial_balance INT CHECK (initial_balance IS NULL OR initial_balance >= 0),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  claimed_user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_invites_email_lower ON owner_invites (LOWER(email));

CREATE TABLE IF NOT EXISTS auction_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id UUID REFERENCES auctions(id) ON DELETE CASCADE,
  participant_id UUID REFERENCES participant_profiles(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (activity_type IN (
    'AUCTION_STARTED',
    'PLAYER_PRESENTED',
    'BID_PLACED',
    'BID_COUNTDOWN',
    'PLAYER_SOLD',
    'PLAYER_UNSOLD',
    'AUCTION_PAUSED',
    'AUCTION_RESUMED',
    'AUCTION_CANCELLED',
    'AUCTION_COMPLETED'
  )),
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auction_activity_auction_time ON auction_activity(auction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auction_activity_time ON auction_activity(created_at DESC);

-- Automatic updated_at timestamp triggers
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at_users ON users;
CREATE TRIGGER set_updated_at_users
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_participant_profiles ON participant_profiles;
CREATE TRIGGER set_updated_at_participant_profiles
  BEFORE UPDATE ON participant_profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_platform_stats ON platform_stats;
CREATE TRIGGER set_updated_at_platform_stats
  BEFORE UPDATE ON platform_stats
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_owner_wallets ON owner_wallets;
CREATE TRIGGER set_updated_at_owner_wallets
  BEFORE UPDATE ON owner_wallets
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_auctions ON auctions;
CREATE TRIGGER set_updated_at_auctions
  BEFORE UPDATE ON auctions
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_event_settings ON event_settings;
CREATE TRIGGER set_updated_at_event_settings
  BEFORE UPDATE ON event_settings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS set_updated_at_owner_invites ON owner_invites;
CREATE TRIGGER set_updated_at_owner_invites
  BEFORE UPDATE ON owner_invites
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Append-only / immutability guards for financial ledger, audit log, and accepted bid facts
CREATE OR REPLACE FUNCTION prevent_append_only_update()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are immutable and cannot be updated', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_bid_core_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.auction_id IS DISTINCT FROM OLD.auction_id
     OR NEW.participant_id IS DISTINCT FROM OLD.participant_id
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.bid_sequence IS DISTINCT FROM OLD.bid_sequence
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.timestamp IS DISTINCT FROM OLD.timestamp THEN
    RAISE EXCEPTION 'Core bid fields in bids are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS immutable_wallet_transactions_update ON wallet_transactions;
CREATE TRIGGER immutable_wallet_transactions_update
  BEFORE UPDATE ON wallet_transactions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_update();

DROP TRIGGER IF EXISTS immutable_audit_logs_update ON audit_logs;
CREATE TRIGGER immutable_audit_logs_update
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_update();

DROP TRIGGER IF EXISTS immutable_bids_core_update ON bids;
CREATE TRIGGER immutable_bids_core_update
  BEFORE UPDATE ON bids
  FOR EACH ROW
  EXECUTE FUNCTION prevent_bid_core_update();

-- Protect tables from unauthenticated Supabase PostgREST (anon/authenticated) access;
-- server connections via postgres / service_role bypass RLS.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE participant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE auctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE auction_activity ENABLE ROW LEVEL SECURITY;
