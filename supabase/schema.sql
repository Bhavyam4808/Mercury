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
  profile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  auction_status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (auction_status IN ('AVAILABLE', 'LIVE', 'SOLD', 'UNSOLD', 'WITHDRAWN')),
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acquired_price INT NOT NULL DEFAULT 0 CHECK (acquired_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_participants_status ON participant_profiles(auction_status);
CREATE INDEX IF NOT EXISTS idx_participants_owner ON participant_profiles(owner_id);

CREATE TABLE IF NOT EXISTS platform_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id UUID NOT NULL REFERENCES participant_profiles(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'LEETCODE', 'GITHUB', 'HACKERRANK', 'GEEKSFORGEEKS')),
  handle TEXT NOT NULL DEFAULT '',
  current_rating INT,
  highest_rating INT,
  rank TEXT NOT NULL DEFAULT '',
  total_solved INT,
  contest_count INT,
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
  duration_seconds INT NOT NULL DEFAULT 60 CHECK (duration_seconds >= 5),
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
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED', 'OUTBID', 'WON', 'CANCELLED')),
  idempotency_key TEXT NOT NULL,
  UNIQUE (auction_id, owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bids_auction_time ON bids(auction_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_bids_timestamp ON bids(timestamp DESC);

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
  actor_id UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'REVERSED')),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_owner_time ON wallet_transactions(owner_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS event_settings (
  key TEXT PRIMARY KEY DEFAULT 'singleton',
  event_name TEXT NOT NULL DEFAULT 'KAIZEN Competitive Intelligence & Auction Arena',
  event_status TEXT NOT NULL DEFAULT 'REGISTRATION' CHECK (event_status IN ('REGISTRATION', 'PROFILE_VERIFICATION', 'AUCTION_PREPARATION', 'LIVE_AUCTION', 'COMPLETED')),
  auction_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  initial_owner_kp INT NOT NULL DEFAULT 25000,
  default_starting_bid INT NOT NULL DEFAULT 500,
  minimum_increment INT NOT NULL DEFAULT 100,
  auction_duration_seconds INT NOT NULL DEFAULT 60,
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
