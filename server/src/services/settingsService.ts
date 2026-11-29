import { query } from "../config/db.js";

export type EventPhase =
  | "REGISTRATION"
  | "PROFILE_VERIFICATION"
  | "AUCTION_PREPARATION"
  | "LIVE_AUCTION"
  | "COMPLETED";

export interface EventSettingsDTO {
  eventName: string;
  eventStatus: EventPhase;
  auctionEnabled: boolean;
  initialOwnerKP: number;
  defaultStartingBid: number;
  minimumIncrement: number;
  auctionDurationSeconds: number;
  maxParticipantsPerOwner: number;
  allowSimultaneousAuctions: boolean;
  revealOwnerToParticipant: boolean;
  revealAuctionStatusToParticipant: boolean;
  antiSnipingSettings: {
    enabled: boolean;
    windowSeconds: number;
    extensionSeconds: number;
  };
  leaderboardSortBy: "REMAINING_KP" | "ACQUIRED_COUNT" | "TOTAL_SPENT";
}

interface EventSettingsRow {
  event_name: string;
  event_status: EventPhase;
  auction_enabled: boolean;
  initial_owner_kp: number;
  default_starting_bid: number;
  minimum_increment: number;
  auction_duration_seconds: number;
  max_participants_per_owner: number;
  allow_simultaneous_auctions: boolean;
  reveal_owner_to_participant: boolean;
  reveal_auction_status_to_participant: boolean;
  anti_sniping_settings: {
    enabled: boolean;
    windowSeconds: number;
    extensionSeconds: number;
  };
  leaderboard_sort_by: "REMAINING_KP" | "ACQUIRED_COUNT" | "TOTAL_SPENT";
}

function mapSettings(row: EventSettingsRow): EventSettingsDTO {
  return {
    eventName: row.event_name,
    eventStatus: row.event_status,
    auctionEnabled: row.auction_enabled,
    initialOwnerKP: row.initial_owner_kp,
    defaultStartingBid: row.default_starting_bid,
    minimumIncrement: row.minimum_increment,
    auctionDurationSeconds: row.auction_duration_seconds,
    maxParticipantsPerOwner: row.max_participants_per_owner,
    allowSimultaneousAuctions: row.allow_simultaneous_auctions,
    revealOwnerToParticipant: row.reveal_owner_to_participant,
    revealAuctionStatusToParticipant: row.reveal_auction_status_to_participant,
    antiSnipingSettings: row.anti_sniping_settings,
    leaderboardSortBy: row.leaderboard_sort_by,
  };
}

export async function getEventSettings(): Promise<EventSettingsDTO> {
  const { rows } = await query<EventSettingsRow>(
    "SELECT * FROM event_settings WHERE key = 'singleton'"
  );
  if (rows[0]) return mapSettings(rows[0]);

  const inserted = await query<EventSettingsRow>(
    "INSERT INTO event_settings (key) VALUES ('singleton') ON CONFLICT (key) DO UPDATE SET key = 'singleton' RETURNING *"
  );
  return mapSettings(inserted.rows[0]);
}

export async function recordAudit(
  action: string,
  actorId: string | null,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {}
): Promise<void> {
  await query(
    `INSERT INTO audit_logs (action, actor_id, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [action, actorId, entityType, entityId, JSON.stringify(details)]
  );
}
