-- Migration 002: 10s Timer Correction, Platform Metadata, Immutable Ledger/Bids/Audit, Activity Table & RLS

-- 1. Participant extended profile fields
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS enrollment_number TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT '';
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS year INT;
ALTER TABLE participant_profiles ADD COLUMN IF NOT EXISTS is_eligible BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. Expanded coding platform support & metadata
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS profile_url TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS stars INT;
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS global_rank INT;
ALTER TABLE platform_stats ADD COLUMN IF NOT EXISTS country_rank INT;
ALTER TABLE platform_stats DROP CONSTRAINT IF EXISTS platform_stats_platform_check;
ALTER TABLE platform_stats ADD CONSTRAINT platform_stats_platform_check
  CHECK (platform IN ('CODEFORCES', 'CODECHEF', 'LEETCODE', 'GITHUB', 'HACKERRANK', 'OTHER'));

-- 3. Ten-second countdown defaults & removal of anti-sniping extension config
ALTER TABLE auctions ALTER COLUMN duration_seconds SET DEFAULT 10;
ALTER TABLE event_settings ALTER COLUMN auction_duration_seconds SET DEFAULT 10;
ALTER TABLE event_settings DROP COLUMN IF EXISTS anti_sniping_settings;

-- 4. Sequential bid numbering per auction
ALTER TABLE bids ADD COLUMN IF NOT EXISTS bid_sequence INT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bids_auction_sequence ON bids(auction_id, bid_sequence);

-- 5. Ledger idempotency & safe actor deletion rule
ALTER TABLE wallet_transactions ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_idempotency
  ON wallet_transactions(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 6. Persistent auction activity log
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

-- 7. Append-only / immutability triggers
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

-- 8. Row Level Security on all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE participant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE auctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE auction_activity ENABLE ROW LEVEL SECURITY;
