import { query } from "../config/db.js";
import { writeAuditLog } from "../repositories/auditRepository.js";

export type EventPhase =
  | "REGISTRATION"
  | "PROFILE_VERIFICATION"
  | "AUCTION_PREPARATION"
  | "LIVE_AUCTION"
  | "COMPLETED";

export type EndAuctionPolicy = "SETTLE_ACTIVE_BID" | "REFUND_AND_CANCEL";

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
  allowCustomBidAmounts: boolean;
  maxBidKp: number | null;
  endAuctionPolicy: EndAuctionPolicy;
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
    allowCustomBidAmounts?: boolean;
    maxBidKp?: number | null;
    endAuctionPolicy?: EndAuctionPolicy;
  };
  leaderboard_sort_by: "REMAINING_KP" | "ACQUIRED_COUNT" | "TOTAL_SPENT";
}

function mapSettings(row: EventSettingsRow): EventSettingsDTO {
  const anti = row.anti_sniping_settings ?? {
    enabled: true,
    windowSeconds: 10,
    extensionSeconds: 15,
  };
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
    antiSnipingSettings: {
      enabled: anti.enabled,
      windowSeconds: anti.windowSeconds,
      extensionSeconds: anti.extensionSeconds,
    },
    leaderboardSortBy: row.leaderboard_sort_by,
    allowCustomBidAmounts: anti.allowCustomBidAmounts ?? true,
    maxBidKp: anti.maxBidKp ?? null,
    endAuctionPolicy: anti.endAuctionPolicy ?? "SETTLE_ACTIVE_BID",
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

export async function updateV1AuctionSettings(input: {
  minimumIncrement?: number;
  auctionDurationSeconds?: number;
  allowCustomBidAmounts?: boolean;
  maxBidKp?: number | null;
  endAuctionPolicy?: EndAuctionPolicy;
}): Promise<EventSettingsDTO> {
  const current = await getEventSettings();
  const nextAnti = {
    ...current.antiSnipingSettings,
    allowCustomBidAmounts: input.allowCustomBidAmounts ?? current.allowCustomBidAmounts,
    maxBidKp: input.maxBidKp !== undefined ? input.maxBidKp : current.maxBidKp,
    endAuctionPolicy: input.endAuctionPolicy ?? current.endAuctionPolicy,
  };

  const { rows } = await query<EventSettingsRow>(
    `UPDATE event_settings
     SET minimum_increment = COALESCE($1, minimum_increment),
         auction_duration_seconds = COALESCE($2, auction_duration_seconds),
         anti_sniping_settings = $3::jsonb,
         updated_at = NOW()
     WHERE key = 'singleton'
     RETURNING *`,
    [
      input.minimumIncrement ?? null,
      input.auctionDurationSeconds ?? null,
      JSON.stringify(nextAnti),
    ]
  );
  return mapSettings(rows[0]);
}

export async function recordAudit(
  action: string,
  actorId: string | null,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {}
): Promise<void> {
  await writeAuditLog({
    action,
    actorId,
    entityType,
    entityId,
    details,
  });
}
