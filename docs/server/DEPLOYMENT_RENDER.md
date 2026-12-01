# KAIZEN Server — Render Production Deployment Guide

This guide covers deploying the KAIZEN backend (`server/`) to Render with Supabase PostgreSQL and a Vercel-hosted frontend.

---

## 1. Supabase Setup (Server Perspective)

1. **Project Region**: Choose the same region as your Render web service (for example, Singapore / `ap-southeast-1` paired with Render `singapore`) to minimize round-trip latency on live bid transactions.
2. **Connection String — Use the Session Pooler**:
   - In the Supabase Dashboard, open **Project Settings -> Database -> Connect -> Session pooler** (IPv4-compatible, port `5432`).
   - Copy the URI into `DATABASE_URL` (or `SUPABASE_DB_URL`). Example placeholder:
     `postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres`
   - **Do NOT use the Direct connection** (`db.<ref>.supabase.co:5432`) on Render unless your Supabase project has the IPv4 add-on, because Supabase Direct connections are IPv6-only and Render outbound networking is IPv4.
   - **Do NOT use the Transaction pooler** (port `6543`) because the auction expiration worker uses session-level PostgreSQL advisory locks (`pg_try_advisory_lock`) and `pg.Pool` prepared/session semantics.
   - Keep `(DB_POOL_MAX * number_of_instances)` comfortably below your Supabase Session pooler `pool_size` limit (verify your plan's pooler limits on the Supabase pricing/docs page).
3. **Where to Find Keys**:
   - **Project Settings -> API**: copy `Project URL` (`SUPABASE_URL`), `anon` public key (`SUPABASE_ANON_KEY`), and `service_role` secret (`SUPABASE_SERVICE_ROLE_KEY`).
   - **Project Settings -> API -> JWT Settings**: copy the JWT Secret (`SUPABASE_JWT_SECRET`) if you want local HS256 verification without a network call to Supabase Auth.
   - **Never** expose `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, or `DATABASE_URL` to `client/` or `VITE_*` variables.
4. **Schema & Migrations**:
   - Database schema and migrations are owned by the database teammate (`supabase/schema.sql` and `supabase/migrations/`). Apply them in Supabase before starting the production server. See [`docs/server/DB_HANDOFF.md`](./DB_HANDOFF.md) for any pending server-dependent schema updates.

---

## 2. Auth Configuration (Cross-Origin & Cookies)

The server supports **two** authentication mechanisms (`server/src/middleware/auth.ts`):
- **HTTP-only cookie** (`kaizen_session`) set on login/session endpoints.
- **Bearer token** (`Authorization: Bearer <token>`) and Socket.IO `auth: { token }`.

### Cross-Origin Guidance (Vercel + Render)
- `*.vercel.app` and `*.onrender.com` are different registrable domains (both are on the Public Suffix List).
- With separate domains:
  - `COOKIE_SAME_SITE=lax` cookies are **blocked** by browsers on cross-site XHR/fetch/Socket.IO requests.
  - `COOKIE_SAME_SITE=none` requires `COOKIE_SECURE=true` (enforced by `server/src/config/env.ts` in production), and third-party cookie blocking (Safari ITP, strict browser privacy modes) can still reject cross-site cookies.
- **Recommended**: Put both frontend and backend under a **custom parent domain** (for example `kaizen.yourdomain.com` on Vercel and `api.kaizen.yourdomain.com` on Render) and set `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax` (or `none`).
- **Alternative**: Have the client send `Authorization: Bearer <token>` on REST calls and `socket.handshake.auth.token` on Socket.IO connections.

---

## 3. Environment Variable Table

| Variable | Required in Prod | Secret | Example / Placeholder | Set By |
|---|---|---|---|---|
| `NODE_ENV` | Yes | No | `production` | Render (`render.yaml`) |
| `NODE_VERSION` | Recommended | No | `22` | Render (`render.yaml`) |
| `PORT` | Auto-set by Render | No | `10000` | Render platform |
| `DATABASE_URL` (or `SUPABASE_DB_URL`) | Yes | Yes | `postgresql://postgres.<ref>:<pw>@...pooler.supabase.com:5432/postgres` | Render Dashboard |
| `JWT_SECRET` | Yes (>= 32 chars, non-placeholder) | Yes | `<64-char-random-hex>` | Render Dashboard |
| `CORS_ORIGIN` | Yes (or `FRONTEND_URL`) | No | `https://kaizen.vercel.app` | Render Dashboard |
| `FRONTEND_URL` | Yes (or `CORS_ORIGIN`) | No | `https://kaizen.vercel.app` | Render Dashboard |
| `COOKIE_NAME` | No | No | `kaizen_session` | Render / Default |
| `COOKIE_SECURE` | Yes (`true` if `SameSite=none`) | No | `true` | Render (`render.yaml`) |
| `COOKIE_SAME_SITE` | Yes | No | `none` (or `lax` with shared parent domain) | Render (`render.yaml`) |
| `SUPABASE_URL` | If using Supabase Auth | No | `https://<ref>.supabase.co` | Render Dashboard |
| `SUPABASE_ANON_KEY` | If using Supabase Auth | No | `<supabase-anon-key>` | Render Dashboard |
| `SUPABASE_SERVICE_ROLE_KEY` | If using Supabase Auth/Admin | Yes | `<supabase-service-role-key>` | Render Dashboard |
| `SUPABASE_JWT_SECRET` | Optional | Yes | `<supabase-jwt-secret>` | Render Dashboard |
| `REDIS_URL` | Optional (multi-instance only) | Yes | `rediss://...` | Render Dashboard / Key Value |
| `ENABLE_BACKGROUND_WORKERS` | No (default `true`) | No | `true` | Render (`render.yaml`) |
| `PLATFORM_SYNC_ENABLED` | No (default `true`) | No | `true` | Render (`render.yaml`) |
| `ENABLE_OPENAPI` | No (default `false` in prod) | No | `false` | Render (`render.yaml`) |
| `AUCTION_DEFAULT_DURATION_SECONDS` | No (default `10`) | No | `10` | Render (`render.yaml`) |
| `AUCTION_MIN_BID_INCREMENT_KP` | No (default `1`) | No | `1` | Render (`render.yaml`) |
| `DB_POOL_MAX` | No (default `10`) | No | `10` | Render (`render.yaml`) |
| `DB_IDLE_TIMEOUT_MS` | No (default `30000`) | No | `30000` | Render (`render.yaml`) |
| `DB_CONNECTION_TIMEOUT_MS` | No (default `5000`) | No | `5000` | Render (`render.yaml`) |
| `DB_STATEMENT_TIMEOUT_MS` | No (default `10000`) | No | `10000` | Render (`render.yaml`) |
| `DB_SSL_REJECT_UNAUTHORIZED` | No (default `false`) | No | `false` | Render / Optional |
| `CLOUDINARY_CLOUD_NAME` | If avatar uploads enabled | No | `<cloud-name>` | Render Dashboard |
| `CLOUDINARY_API_KEY` | If avatar uploads enabled | Yes | `<api-key>` | Render Dashboard |
| `CLOUDINARY_API_SECRET` | If avatar uploads enabled | Yes | `<api-secret>` | Render Dashboard |
| `CLOUDINARY_REQUIRED` | No (default `false`) | No | `false` | Render / Optional |
| `LOG_LEVEL` | No (default `info`) | No | `info` | Render / Default |

---

## 4. Creating the Render Service

### Option A: Blueprint (`render.yaml`) — Recommended
1. In the Render Dashboard, click **New -> Blueprint** and connect the GitHub repository.
2. Render reads `render.yaml` from the repo root (`kaizen-server`, Node runtime, `plan: starter`, `region: singapore`).
   - Verify current plan pricing and instance specs on Render's pricing page. Do **not** use the Free instance for a live auction event (free instances spin down on inactivity and drop active WebSocket/worker state).
3. Fill in all `sync: false` secrets in the Render prompt (`DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `FRONTEND_URL`, Supabase/Cloudinary keys).

### Option B: Manual Web Service
- **Root Directory**: *(leave blank — repo root)*
- **Runtime**: Node (`NODE_VERSION=22`)
- **Build Command**: `npm ci --include=dev --workspace=server --include-workspace-root=false && npm --workspace=server run build`
- **Start Command**: `npm --workspace=server run start`
- **Health Check Path**: `/api/v1/health`
- **Region**: Match your Supabase region (e.g., `Singapore`).

> **Why repo root?** This repository uses npm workspaces with a single root `package-lock.json`, and `typescript` / `@types/*` are in `devDependencies`. Building from the repo root with `--include=dev` guarantees deterministic lockfile installs and ensures `tsc` is available even when `NODE_ENV=production` is set during build.

---

## 5. Redis: When It Is and Is Not Needed

- **Single-instance deployment (default)**: Leave `REDIS_URL` unset. Socket.IO runs in single-instance mode, and background workers (`auction-expiration.worker.ts`, `platform-sync.worker.ts`) run in-process. Overlapping deploys during a rolling restart are still safe because `auction-expiration.worker.ts` uses PostgreSQL `FOR UPDATE SKIP LOCKED`, `pg_try_advisory_lock`, and idempotent finalization.
- **Multi-instance deployment**: If you scale above 1 web instance, you **must**:
  1. Provision a Render Key Value (Redis) instance (see the commented `type: keyvalue` block in `render.yaml`) and set `REDIS_URL`.
  2. Install `redis` and `@socket.io/redis-adapter` in `server/package.json`.
  3. Enable sticky sessions (or WebSocket-only transport) in Render so Socket.IO polling handshakes do not split across instances.

---

## 6. Frontend Configuration (Vercel)

Set these in Vercel Project Settings -> Environment Variables:
- `VITE_API_URL=https://<your-render-service>.onrender.com` (or your custom API domain)
- `VITE_SOCKET_URL=https://<your-render-service>.onrender.com`

Ensure **exact origin match** (scheme + host, no trailing slash) between Vercel's deployed origin and Render's `CORS_ORIGIN` / `FRONTEND_URL`.

---

## 7. Production Verification Checklist

1. **Smoke script** (non-mutating, no secrets required):
   ```bash
   BASE_URL=https://<your-render-domain> npm --workspace=server run smoke
   ```
   Verifies `/api/v1/health` (200), `/api/v1/ready` (200), unauthenticated `/api/v1/auth/me` (401), disallowed CORS rejection, and unauthenticated Socket.IO rejection.
2. **Dangerous endpoints locked**:
   - `GET /api/v1/docs` returns `404` when `ENABLE_OPENAPI=false`.
   - `POST /api/admin/reset` returns `403`.
3. **Two-browser Socket.IO test**: Log in as Owner in Browser A and Team Management in Browser B; start a staging auction, place a bid in Browser B, and verify both browsers receive the new bid and reset 10s deadline.
4. **Pause / Resume test**: Pause the staging auction mid-countdown, confirm bids are rejected (`AUCTION_PAUSED`), then resume and confirm the remaining time restores.
5. **Restart-recovery test**: During an active staging countdown, trigger a manual restart in Render; confirm the server recovers the authoritative PostgreSQL `ends_at` deadline and finalizes the player without losing state.

---

## 8. Operations

- **Deploy Freeze**: Freeze deploys (`autoDeployTrigger: checksPass` or pause auto-deploys) at least 30 minutes before and throughout the live auction event.
- **Rollback**: In Render Dashboard -> **Events / Deploys**, select the last known-good deploy and click **Rollback to this deploy**.
- **Logs**: View structured JSON logs in Render Dashboard -> **Logs** (filter by `requestId`, `level`, or `auctionId`). Secrets are redacted by `server/src/utils/logger.ts`.
- **Database Unreachable**: Check `/api/v1/ready` (returns `503`), verify Supabase project status and Session pooler connection limits, and inspect Render logs for `Unexpected PostgreSQL pool error` or `connectionTimeoutMillis`.
- **Secret Rotation**: Update `JWT_SECRET` or `SUPABASE_SERVICE_ROLE_KEY` in Render Environment -> **Save Changes** (triggers a restart). Note that rotating `JWT_SECRET` invalidates existing `kaizen_session` cookies, requiring users to sign in again.

---

## 9. Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| Service sleeps or drops timers/sockets | Running on Render Free plan | Upgrade to at least `starter` (verify on Render pricing page) |
| `ENETUNREACH` / IPv6 connection error to DB | Used Supabase Direct connection (`db.*.supabase.co`) | Switch `DATABASE_URL` to Supabase **Session pooler** (`*.pooler.supabase.com:5432`) |
| `too many clients` / pool exhaustion | `DB_POOL_MAX * instances` exceeds Supabase pooler limit | Lower `DB_POOL_MAX` (e.g., `5`–`10`) or scale Supabase pooler |
| CORS errors or login cookie not sent | Origin mismatch, `SameSite=lax` cross-domain, or `COOKIE_SECURE=false` | Match `CORS_ORIGIN`/`FRONTEND_URL` exactly; set `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, or use shared custom parent domain / Bearer token |
| WebSocket fails to upgrade / disconnects | Multi-instance without sticky sessions or Redis adapter | Keep 1 instance, or enable `REDIS_URL` + `@socket.io/redis-adapter` + sticky sessions |
| Rate limiter blocks all users together | Missing `trust proxy` | Verify `app.set("trust proxy", 1)` is active in `server/src/app.ts` |
