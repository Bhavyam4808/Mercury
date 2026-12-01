# KAIZEN Server Architecture & Gap Analysis

Branch: `feat/server-auction-engine` (branched from `main`, read-only audit).

---

## 1. Current Server Flow Map

### 1.1 Startup & Request Path
1. `server/src/index.ts` (`main`): calls `connectDB()` -> `createApp()` -> `http.createServer(app)` -> `initSocket(httpServer)` -> `startAuctionDeadlineTicker()` -> `httpServer.listen(env.port)`.
2. `server/src/config/db.ts`: connects to `pg.Pool` when `DATABASE_URL` is set and `NODE_ENV !== "test"`; otherwise initializes `@electric-sql/pglite` (in-memory for `test`, `.pglite-data/` for `development`) and runs `ensureSchema()` from `supabase/schema.sql`. `withTransaction` wraps `BEGIN`/`COMMIT`/`ROLLBACK` on `pg` or serializes PGlite transactions via `txQueue`.
3. `server/src/app.ts` (`createApp`): mounts `helmet()`, `cors()` (`env.corsOrigin`, `credentials: true`), `cookieParser()`, `express.json({ limit: "1mb" })`, `/api` rate limiter (`300 req / 60s`, skipped when `NODE_ENV === "test"`), `GET /api/health`, routers (`/api/auth`, `/api/participants`, `/api/profiles`, `/api/owners`, `/api/wallet`, `/api/auctions`, `/api/admin`), and `errorHandler` (`server/src/middleware/error.ts`).
4. Auth & Validation: `requireAuth` and `requireRole` (`server/src/middleware/auth.ts`) read `req.cookies[env.cookieName]`, verify JWT with `env.jwtSecret`, load the user from `users`, and attach `req.user`. `validateBody` (`server/src/middleware/validate.ts`) parses `req.body` with Zod.

### 1.2 Auction Lifecycle Path
- **Create**: `POST /api/admin/auction/create` (`server/src/routes/admin.ts`) validates `participant_profiles`, ensures no active/queued auction exists for that participant, and inserts into `auctions` with `status = 'SCHEDULED'`.
- **Start**: `POST /api/admin/auction/start` checks `allowSimultaneousAuctions`, sets `auctions.status = 'LIVE'`, `started_at = NOW()`, `ends_at = NOW() + duration_seconds`, sets `participant_profiles.auction_status = 'LIVE'`, records audit, and emits `auction:state` + `activity:event`.
- **Pause / Resume**: `POST /api/admin/auction/pause` computes `paused_remaining_ms` and sets `status = 'PAUSED'`. `POST /api/admin/auction/resume` restores `ends_at = NOW() + paused_remaining_ms` and sets `status = 'LIVE'`.
- **Cancel**: `POST /api/admin/auction/cancel` runs inside `withTransaction`, locks `auctions FOR UPDATE`, refunds `current_bid` reservation from `owner_wallets` if a bidder exists, writes a `REFUND` row to `wallet_transactions`, sets `auctions.status = 'CANCELLED'`, and resets `participant_profiles.auction_status = 'AVAILABLE'`.
- **Next**: `POST /api/admin/auction/next` closes any `LIVE`/`PAUSED` auction via `closeAuction`, then starts the next `CREATED`/`SCHEDULED` auction by `queue_order`.

### 1.3 Bid Path (`placeBid` in `server/src/services/auctionEngine.ts`)
1. `POST /api/auctions/:id/bid` (`server/src/routes/auctions.ts`) applies `requireAuth`, `requireRole("OWNER")`, `bidLimiter` (`15 req / 5s`), and `validateBody(bidSchema)` (`amount`, `idempotencyKey`).
2. `placeBid` checks `event_settings.auction_enabled`, then checks `bids` for `(auction_id, owner_id, idempotency_key)` **outside** the transaction.
3. Inside `withTransaction`:
   - Locks `auctions` row `FOR UPDATE`.
   - Verifies `status === 'LIVE'`, `now < ends_at`, participant not `SOLD`/`WITHDRAWN`, and `amount >= minRequired` (`starting_bid` if no bidder, else `current_bid + minimum_increment`).
   - Updates previous `ACCEPTED` bid row to `OUTBID` (mutates `bids`).
   - Inserts new `ACCEPTED` bid into `bids`.
   - Calls `reserveBidEscrow` (`server/src/services/walletService.ts`), which increments `owner_wallets.reserved_balance` for `ownerId` (or delta if same bidder), writes `BID_DEDUCTION` to `wallet_transactions`, and releases `previousBidderId`'s `reserved_balance` with a `REFUND` row.
   - Applies anti-sniping (`antiSnipingSettings.enabled`): if `remainingMs <= windowSeconds * 1000`, extends `ends_at` by `extensionSeconds`.
   - Updates `auctions.current_bid`, `current_bidder_id`, `ends_at`.
4. After commit: emits `auction:bid`, `activity:event`, `wallet:update`, and `leaderboard:update`.

### 1.4 Close & Timer Path (`closeAuction` & `startAuctionDeadlineTicker` in `server/src/services/auctionEngine.ts`)
- `startAuctionDeadlineTicker` runs every `1000ms`, queries `SELECT id FROM auctions WHERE status = 'LIVE' AND ends_at <= NOW()`, and calls `closeAuction(a.id, null)` without `SKIP LOCKED` or overlap protection.
- `closeAuction` locks `auctions FOR UPDATE`, returns early if already `COMPLETED`/`CANCELLED`.
  - **If `current_bidder_id` exists**: calls `settleWinningBid` (`balance -= finalPrice`, `reserved_balance -= finalPrice`, `total_spent += finalPrice`, `acquired_count += 1`, inserts `AUCTION_SETTLEMENT` tx), updates winning `bids.status = 'WON'`, updates `participant_profiles` to `SOLD` with `owner_id` and `acquired_price`, and sets `auctions.status = 'COMPLETED'`.
  - **If no bidder**: sets `participant_profiles.auction_status = 'UNSOLD'` and `auctions.status = 'COMPLETED'`.
  - Records `AUCTION_CLOSED` audit log and emits `auction:closed`, `activity:event`, `wallet:update`, `leaderboard:update`.

### 1.5 Socket Path (`server/src/socket.ts`)
- `initSocket` authenticates handshake via `req.headers.cookie[env.cookieName]` + `jwt.verify` + `users` query.
- On `connection`, auto-joins every socket to `"auction:live"`, and `OWNER` sockets to `"owner:${user.id}"`.
- `auction:join` / `auction:leave` validate UUID format only (no authorization check).
- `emitAuctionEvent(event, payload)` broadcasts exclusively to `"auction:live"`.

### 1.6 Verification of Pre-Analysis Facts
All facts noted in the prompt are **confirmed accurate**:
- Roles in `supabase/schema.sql` are `ADMIN | OWNER | PARTICIPANT` (`OWNER` = 10 bidding accounts, `PARTICIPANT` = players).
- Auth is custom `bcryptjs` + JWT `kaizen_session` cookie (`users.password_hash`), not Supabase Auth.
- `auctions` is 1 row per `participant_id`; there are no `teams`, `team_members`, `team_wallets`, `kp_transactions`, `auction_players`, `player_assignments`, or `auction_activity` tables.
- `admin.ts` gives `ADMIN` all auction lifecycle controls (`/auction/start`, `/pause`, `/resume`, `/close`, `/cancel`, `/next`) plus `/api/admin/reset`.
- `placeBid` checks idempotency outside the transaction, mutates `bids.status`, has no `bid_sequence`, and uses 60s default + anti-sniping extension.
- Wallet uses escrow reservation (`reserved_balance`) on every bid and deducts `balance` at `closeAuction`.
- Timer is a `1000ms` `setInterval` without `SKIP LOCKED`, `COUNTDOWN_3/2/1/EXPIRED` events, or multi-instance locking.
- `socket.ts` auto-joins `auction:live`, has no room auth on `auction:join`, and uses legacy event names.
- Routes are `/api/*` (no `/api/v1/*`), errors are `{ error: string }` (no `{ success: false, error: { code, message, details } }`).
- Missing: `/ready` (and `/api/v1/ready`), graceful shutdown, Zod `env.ts` startup validation, OpenAPI/Swagger, Redis adapter, HackerRank adapter, and multi-file test suite.

---

## 2. Gap Table (Master Spec vs. Current State)

| Area | Master Spec Requirement | Current State | Required Server Change | DB Change Needed? |
| :--- | :--- | :--- | :--- | :--- |
| **Roles & RBAC** | 3 roles: `OWNER` (auctioneer, no bid), `ADMIN` (data/queues/KP), `TEAM_MANAGEMENT` (team bidder). Centralized middleware (`requireTeamMembership`, etc.). | `ADMIN`, `OWNER` (bidder), `PARTICIPANT`. No team membership checks. | Add centralized RBAC + role-mapping layer; enforce strict permissions on `/api/v1/*` while preserving legacy `/api/*` behavior. | **Y** (`TEAM_MANAGEMENT` role + `teams`/`team_members` tables for full spec; see D1). |
| **Auth** | Supabase Auth JWT verification (`auth.getUser` / JWT secret) + DB role lookup. | Local `bcryptjs` + `jsonwebtoken` HTTP-only cookie (`kaizen_session`). | Support Supabase Bearer JWT verification alongside cookie JWT (`POST /api/v1/auth/session`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`). | **N** (optional `supabase_uid` column if mapping external auth IDs; email match works without DDL). |
| **API Prefix & Envelope** | `/api/v1/*` routes; `{ success: false, error: { code, message, details } }`. | `/api/*` routes; `{ error: string }`. | Mount `/api/v1/*` with master-spec envelope; keep `/api/*` routes & legacy error format for existing `client/`. | **N** |
| **Validation & Security** | Zod on body, query, UUID params; Helmet, CORS, rate limits, size limits, env startup validation. | Zod on some bodies only; no param/query validation; minimal `env.ts`. | Add Zod `env.ts` validation, `validateQuery`, `validateUuidParam`, auth rate limits, and PG error-code sanitization. | **N** |
| **Auction Data Model** | Auction session (`DRAFT`/`READY`/`LIVE`/`PAUSED`/`COMPLETED`/`CANCELLED`) + `auction_players` queue + `player_assignments`. | 1 `auctions` row per `participant_id` (`CREATED`/`SCHEDULED`/`LIVE`/`PAUSED`/`COMPLETED`/`CANCELLED`). | Build repository layer supporting session+queue model (or adapter over `auctions`) and log missing DDL in `DB_HANDOFF.md`. | **Y** (`auction_players`, `player_assignments`, `auction_activity`, `teams`, `team_wallets`, `kp_transactions`). |
| **Bidding & 10s Countdown** | Every accepted bid resets `bidding_deadline_at = server_time + 10s`, increments `bid_sequence`, immutable `bids`, in-tx idempotency, deadlock-safe locking. | Anti-sniping extension, mutates `bids.status`, pre-tx idempotency check, no `bid_sequence`, single-row `FOR UPDATE`. | Move idempotency inside tx, add `bid_sequence`, deterministic sorted wallet locking, configurable 10s reset mode, immutable bid inserts on v1. | **Y** (`bid_sequence`, `bidding_deadline_at` columns for v1; existing `bids` works for legacy). |
| **Timer Worker & Countdown** | Persistent worker with `FOR UPDATE SKIP LOCKED` / distributed lock, `COUNTDOWN_3/2/1/EXPIRED` events, auto-advance queue. | 1s `setInterval`, no `SKIP LOCKED`, no overlap guard, no countdown 3/2/1 events. | Extract `workers/auction-expiration.worker.ts` with overlap guard, `SKIP LOCKED`, `3/2/1/EXPIRED` emission, and `gracefulShutdown`. | **N** (`SKIP LOCKED` works on existing `auctions` table). |
| **KP Wallet & Reconciliation** | Integer KP, immutable `kp_transactions`, `GET /api/v1/admin/kp/reconciliation`, `allocate-kp`, `adjust-kp`. | `owner_wallets` + `wallet_transactions` with escrow reservation (`reserveBidEscrow`, `settleWinningBid`). | Add reconciliation service + `/api/v1/admin/kp/reconciliation`, `allocate-kp`, `adjust-kp` behind wallet repository. | **Y** (for `team_wallets`/`kp_transactions` + `idempotency_key`; works on `owner_wallets` today). |
| **Workspaces** | `/api/v1/owner/*` (dashboard, activity, transactions) & `/api/v1/team/*` (workspace, players, transactions, statistics). | `/api/owners`, `/api/owners/:id/team`, `/api/wallet`, `/api/admin/overview`. | Implement `/api/v1/owner/*` and `/api/v1/team/*` routes derived strictly from authenticated user/membership. | **N** (can query existing tables via repo, or new tables once DB teammate migrates). |
| **CP Integrations** | `CodeChef`, `Codeforces`, `HackerRank`, `LeetCode` adapters with rate limit, backoff, timeout, caching, background sync worker. | `platformSync.ts` has Codeforces, LeetCode, GitHub, and stubbed CodeChef (`UNAVAILABLE`); no HackerRank, no backoff/queue. | Refactor into `integrations/{codeforces,codechef,hackerrank,leetcode,github}` with rate limiting, exponential backoff, and background worker. | **N** (`HACKERRANK` enum value in `platform_stats` check constraint needs `DB_HANDOFF.md` if persisted there). |
| **Socket.IO & Scaling** | Rooms `auction:{id}`, `team:{id}`, `owner:{id}`; auth room join; v1 events (`auction:bid_accepted`, `auction:countdown`, etc.); optional Redis adapter. | Auto-joins `auction:live`; unguarded `auction:join`; legacy events only; no Redis adapter. | Authorize `auction:join`/`team`/`owner` rooms; emit v1 events alongside legacy events; add optional `REDIS_URL` Socket.IO adapter. | **N** |
| **Ops, Docs & Tests** | `/health`, `/ready`, graceful shutdown, OpenAPI/Swagger (dev-gated), `render.yaml`, `DEPLOYMENT.md`, unit/integration/20+ concurrency tests. | `/api/health` only; no `/ready`, no shutdown, no OpenAPI, no `render.yaml`, 5 tests in 1 file. | Add `/api/ready` + `/api/v1/health` + `/api/v1/ready`, SIGTERM/SIGINT shutdown, OpenAPI spec + dev Swagger UI, `render.yaml`, and expanded Vitest suite. | **N** |

---

## 3. Client Compatibility Plan

### 3.1 Existing Client REST Endpoints (Must Remain Unbroken)
Observed in `client/src/`:
- **Auth**: `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/logout` (`auth.tsx`, `LoginPage.tsx`, `RegisterPage.tsx`).
- **Auctions & Bidding**: `GET /api/auctions`, `GET /api/auctions/activity/recent`, `GET /api/auctions/:id/bids`, `POST /api/auctions/:id/bid` (`AuctionGroundPage.tsx`, `DashboardPage.tsx`, `ActivityPage.tsx`, `BidPanel.tsx`).
- **Participants**: `GET /api/participants` (with query filters), `GET /api/participants/:id`, `PUT /api/participants/:id`, `POST /api/participants/:id/sync`, `POST /api/participants/:id/avatar` (`PlayersPage.tsx`, `ParticipantDetailPage.tsx`, `ProfilePage.tsx`, `AdminPage.tsx`).
- **Owners & Wallet**: `GET /api/owners`, `GET /api/owners/:id/team`, `GET /api/wallet`, `GET /api/wallet/transactions` (`AuctionGroundPage.tsx`, `MyTeamPage.tsx`, `WalletPage.tsx`, `DashboardPage.tsx`, `AdminPage.tsx`).
- **Admin**: `GET /api/admin/overview`, `POST /api/admin/owners`, `POST /api/admin/participants`, `POST /api/admin/participants/:id/verify`, `POST /api/admin/auction/create`, `POST /api/admin/auction/start`, `POST /api/admin/auction/pause`, `POST /api/admin/auction/resume`, `POST /api/admin/auction/close`, `POST /api/admin/auction/cancel`, `POST /api/admin/event-settings`, `GET /api/admin/audit-logs`, `POST /api/admin/reset` (`AdminPage.tsx`).

### 3.2 Existing Client Socket.IO Events (Must Remain Unbroken)
Observed in `client/src/pages/AuctionGroundPage.tsx`:
- `auction:bid`
- `auction:state`
- `auction:closed`
- `leaderboard:update`
- `wallet:update`
- `activity:event`

### 3.3 Dual-Surface Compatibility Strategy
1. **Routes**: Keep all `/api/*` routes mounted with their current request/response shapes and error format (`{ error }`). Add `/api/v1/*` as a parallel versioned router implementing the master-spec paths and `{ success: false, error: { code, message, details } }` envelope.
2. **Socket.IO**: Keep broadcasting legacy events (`auction:bid`, `auction:state`, `auction:closed`, `activity:event`, `wallet:update`, `leaderboard:update`) to `auction:live` while **also** emitting master-spec events (`auction:started`, `auction:player_presented`, `auction:bid_accepted`, `auction:bid_rejected`, `auction:countdown`, `auction:player_sold`, `auction:player_unsold`, `auction:paused`, `auction:resumed`, `auction:completed`, `auction:activity`) to `auction:{auctionId}`, `team:{teamId}`, and `owner:{auctionId}` rooms.

---

## 4. Proposed Task Order & Decision Points

### Proposed Task Order
1. **Task 1**: Startup env validation (`env.ts`, `.env.example`), structured logger, error envelope + PG error mapping, `validateQuery`/`validateUuidParam`, `/api/ready` & graceful shutdown.
2. **Task 2**: Centralized Auth & RBAC middleware (Supabase JWT + cookie JWT support, role/membership guards) + `/api/v1/auth/*` & `/api/v1/users/*`.
3. **Task 3**: Repository abstraction (`docs/server/DB_HANDOFF.md` for any master-spec DDL) + Teams, Players, and Audit Log services & `/api/v1/teams`, `/api/v1/players`, `/api/v1/admin/audit-logs`.
4. **Task 4**: KP Wallet, immutable transaction ledger & reconciliation service (`/api/v1/admin/teams/:teamId/allocate-kp`, `adjust-kp`, `/api/v1/admin/kp/reconciliation`).
5. **Task 5**: Hardened Atomic Bidding & Auction Lifecycle Engine (in-tx idempotency, `bid_sequence`, deadlock-safe locking, 10s deadline reset, sold/unsold settlement).
6. **Task 6**: Persistent Expiration Worker (`SKIP LOCKED`, `COUNTDOWN_3/2/1/EXPIRED`) & Socket.IO room authorization + optional Redis adapter.
7. **Task 7**: Owner & Team Workspace APIs (`/api/v1/owner/*`, `/api/v1/team/*`).
8. **Task 8**: Competitive Programming Integrations (`Codeforces`, `CodeChef`, `HackerRank`, `LeetCode`) with rate limiting, exponential backoff, and background sync worker.
9. **Task 9**: Comprehensive Vitest suite (unit, integration, 20+ concurrent bidders, timer recovery, reconciliation, platform failures).
10. **Task 10**: OpenAPI/Swagger documentation, `render.yaml`, and `DEPLOYMENT.md` updates.

### Decision Points (Please Confirm Before Task 1)

- **D1 — Role Mapping (`OWNER` vs `TEAM_MANAGEMENT`)**
  - *Conflict*: Current DB `users.role` is `ADMIN | OWNER | PARTICIPANT` where `OWNER` is a bidder (`owner_number` 1–10). Master spec uses `OWNER` (auctioneer, cannot bid), `ADMIN` (cannot start/end auction), and `TEAM_MANAGEMENT` (bids).
  - *Recommended Default*: Keep legacy `/api/*` honoring `ADMIN` (auctioneer) and `OWNER` (bidder) so existing `client/` works unchanged. On `/api/v1/*`, enforce master-spec RBAC (`OWNER` = auctioneer, `ADMIN` = manager, `TEAM_MANAGEMENT` = team bidder), and log the `users.role` / `teams` / `team_members` DDL in `docs/server/DB_HANDOFF.md` for the DB teammate.

- **D2 — Authentication Strategy**
  - *Conflict*: Current app uses `bcryptjs` + JWT cookie (`kaizen_session`). Master spec specifies Supabase Auth.
  - *Recommended Default*: Support **both** in `requireAuth`: accept `Authorization: Bearer <supabase_jwt>` (verified via `SUPABASE_JWT_SECRET` or `supabase.auth.getUser()`) **and** fall back to the existing `kaizen_session` JWT cookie so existing `client/` and PGlite tests continue working seamlessly.

- **D3 — Data Model & Repository Layer**
  - *Conflict*: Current schema has 1 `auctions` row per `participant_id` and `owner_wallets`; master spec has session `auctions` + `auction_players` + `team_wallets` + `kp_transactions` + `player_assignments` + `auction_activity`.
  - *Recommended Default*: Implement a thin repository layer in `server/src/repositories/` that works against the existing `supabase/schema.sql` tables today (using `pg` / `PGlite`), while structuring domain services cleanly for the master-spec tables and documenting the exact proposed DDL in `docs/server/DB_HANDOFF.md` for the DB teammate.

- **D4 — KP Model (Escrow-on-Bid vs. Deduct-at-Sale)**
  - *Conflict*: Current `walletService` reserves KP on every bid (`reserved_balance`) and deducts `balance` at sale. Master spec says deduct at sale and mentions `reserved_kp` "if applicable".
  - *Recommended Default*: **Keep escrow-on-bid (`reserved_balance` / `reserved_kp`)** inside the atomic bid transaction. It prevents a team from over-committing the same KP across simultaneous bids/auctions and guarantees `available_kp = balance - reserved_kp` is always solvent at settlement.

- **D5 — Redis Coordination**
  - *Conflict*: Master spec mentions Redis for multi-instance Socket.IO and distributed timer locking, but local dev/Render single-instance uses PostgreSQL only.
  - *Recommended Default*: Make Redis **optional behind `REDIS_URL`**. When `REDIS_URL` is unset, run single-instance Socket.IO + PostgreSQL `FOR UPDATE SKIP LOCKED` worker. When `REDIS_URL` is set, attach `@socket.io/redis-adapter`.

- **D6 — Timer Mode (10s Reset vs. Anti-Sniping) & CodeChef/HackerRank**
  - *Ambiguity 1*: Current engine defaults to 60s + anti-sniping extension; master spec requires every accepted bid to reset `bidding_deadline_at` to `server_time + 10s`.
    - *Recommended Default*: Default `/api/v1` to `10s` reset-on-bid (configurable via `AUCTION_DEFAULT_DURATION_SECONDS=10`), while preserving `event_settings` compatibility for legacy `/api/*`.
  - *Ambiguity 2*: Neither CodeChef nor HackerRank offers an open unauthenticated public profile API.
    - *Recommended Default*: Implement independent adapters with clean `UNAVAILABLE` / manual-verification fallback and zero unauthorized scraping or fabricated stats.
