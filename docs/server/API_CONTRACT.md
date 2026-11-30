# KAIZEN Server — Socket.IO & Realtime API Contract

All Socket.IO connections require authentication during the handshake via either:
- HTTP-only session cookie (`kaizen_session`), or
- `Authorization: Bearer <jwt>` header, or
- `socket.handshake.auth.token`.

Inactive users (`users.is_active = FALSE`) are rejected at handshake.

---

## 1. Authorized Rooms

Clients do **not** auto-join a global `auction:live` room. Rooms must be joined explicitly and are authorized server-side:

| Room Pattern | Who May Join | Purpose |
| :--- | :--- | :--- |
| `auction:{auctionId}` | Any authenticated active user (`TEAM_MANAGEMENT` must have an active team) after verifying `auctionId` exists | Public auction lifecycle, player presentation, bids, countdown, and activity events |
| `team:{teamId}` | Members of `teamId` (auto-joined on connect), plus `OWNER` and `ADMIN` | Private team wallet updates (`wallet:update`) |
| `owner:{auctionId}` | `OWNER` role only | Owner auctioneer room |

---

## 2. Client-to-Server Events

Every client-to-server event accepts an optional acknowledgement callback `(res: { ok: boolean, data?: ..., error?: { code, message } }) => void`.

- **`auction:join`** — Payload: `{ auctionId: string }` (or UUID string). Authorizes and joins `auction:{auctionId}`.
- **`auction:leave`** — Payload: `{ auctionId: string }` (or UUID string). Leaves `auction:{auctionId}`.
- **`team:join`** — Payload: `{ teamId: string }`. Authorizes and joins `team:{teamId}`. Rejects cross-team joins with `FORBIDDEN`.
- **`owner:join`** — Payload: `{ auctionId: string }`. Authorizes `OWNER` role and joins `owner:{auctionId}`. Rejects non-owners with `FORBIDDEN`.
- **`auction:request_state`** — Payload: `{ auctionId: string }`. Returns authoritative current state (`player`, `currentBidKp`, `highestBidder`, `biddingDeadlineAt`, `serverTime`) in the ack callback.
- **`auction:place_bid`** — Payload: `{ auction_id: string, amount_kp: number, idempotency_key: string }`. Executes the exact same atomic `placeBid` transaction as `POST /api/v1/auctions/:auctionId/bids`. On failure, emits `auction:bid_rejected` **only to the requesting socket**.

---

## 3. Server-to-Client Events (Master Spec v1)

Every timing payload includes `bidding_deadline_at` and `server_time` (ISO-8601) so clients compute countdowns locally without per-second server broadcasts.

- **`auction:started`** (`auction:{auctionId}`)
  `{ auction_id, current_player, current_bid_kp, bidding_deadline_at, server_time }`
- **`auction:player_presented`** (`auction:{auctionId}`)
  `{ player, base_price_kp, current_bid_kp, bidding_deadline_at, server_time }`
- **`auction:bid_accepted`** (`auction:{auctionId}`)
  `{ bid_id, bid_sequence, team_id, team_name, amount_kp, current_bid_kp, bidding_deadline_at, server_time }`
- **`auction:bid_rejected`** (requesting socket only)
  `{ error_code, message }`
- **`auction:countdown`** (`auction:{auctionId}`)
  `{ auction_id, code: "COUNTDOWN_3" | "COUNTDOWN_2" | "COUNTDOWN_1" | "COUNTDOWN_EXPIRED", remaining_seconds, bidding_deadline_at, server_time }`
- **`auction:player_sold`** (`auction:{auctionId}`)
  `{ player_id, player_name, winning_team_id, winning_team_name, final_price_kp, winning_bid_id }`
- **`auction:player_unsold`** (`auction:{auctionId}`)
  `{ player_id, player_name }`
- **`auction:paused`** (`auction:{auctionId}`)
  `{ auction_id, remaining_seconds }`
- **`auction:resumed`** (`auction:{auctionId}`)
  `{ auction_id, bidding_deadline_at, server_time }`
- **`auction:completed`** (`auction:{auctionId}`)
  `{ auction_id, total_players, sold_players, unsold_players }`
- **`auction:activity`** (`auction:{auctionId}`)
  `{ activity_id, activity_type, message, metadata, created_at }`

---

## 4. Deprecated Legacy Events (Preserved for Existing `client/`)

The following legacy events are still emitted alongside the v1 events until `client/` migrates to `auction:{auctionId}` rooms and v1 event names:
- `auction:bid` (deprecated -> use `auction:bid_accepted`)
- `auction:state` (deprecated -> use `auction:started` / `auction:paused` / `auction:resumed`)
- `auction:closed` (deprecated -> use `auction:player_sold` / `auction:player_unsold`)
- `activity:event` (deprecated -> use `auction:activity`)
- `leaderboard:update` (deprecated)
- `wallet:update` (scoped exclusively to `team:{teamId}`, `privileged:owner`, and `privileged:admin`)
