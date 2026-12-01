# Render Production Deployment Audit (`docs/server/DEPLOY_AUDIT.md`)

**Branch**: `feat/server-render-deployment` (branched from `main` @ `17f3480`)
**Scope**: Server-only (`server/**`, `render.yaml`, `docs/server/**`, additive `.env.example` / `DEPLOYMENT.md` edits).

---

## 1. Findings (Verified Against Codebase)

### 1.1 `trust proxy`
- **Status**: **Already set** (`server/src/app.ts:19`: `app.set("trust proxy", 1);`).
- **Detail**: Render routes external traffic through a single reverse proxy hop that sets `X-Forwarded-For` and `X-Forwarded-Proto`. Setting `trust proxy` to `1` (instead of `true`) trusts only the immediate Render proxy hop so `express-rate-limit` (`server/src/middleware/rate-limit.ts`) keys on the real client IP without allowing clients to spoof `X-Forwarded-For`, and `req.secure` / `req.protocol` reflect HTTPS accurately.

### 1.2 Silent PGlite Fallback & Production Fail-Fast
- **Status**: **Gap found**.
- **Evidence**:
  - `server/src/config/env.ts:80-87` checks `JWT_SECRET.length >= 32` and `databaseUrl` in `NODE_ENV === "production"`, **but**:
    - It does not reject the `.env.example` placeholder `JWT_SECRET` (`change-me-to-a-long-random-secret-at-least-32-chars`).
    - It does not validate `CORS_ORIGIN` / `FRONTEND_URL` in production (both silently default to `http://localhost:5173`).
    - It does not validate cookie consistency (`COOKIE_SAME_SITE=none` requires `COOKIE_SECURE=true`, otherwise browsers reject cross-site cookies).
    - It does not validate partial Cloudinary config (if one of `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` is set, all three must be set).
  - `server/src/config/db.ts:22-47, 67-78, 80-123` falls back to PGlite (`new PGlite(dataDir)`) whenever `pool` is null. There is no explicit guard in `db.ts` forbidding PGlite when `env.nodeEnv === "production"`.

### 1.3 Build, Install & Monorepo Root
- **Status**: **Gap found**.
- **Evidence**:
  - Root `package.json:5-8` defines npm workspaces (`["server", "client"]`) with a single root `package-lock.json`.
  - `server/package.json:30-45` places `typescript` and all `@types/*` packages in `devDependencies`.
  - Existing `render.yaml:5-7` sets `rootDir: server` and `buildCommand: npm install && npm run build`.
  - **Failure modes**:
    1. When Render sets `NODE_ENV=production` in the service environment, `npm install` / `npm ci` omits `devDependencies`, causing `tsc -p tsconfig.json` to fail.
    2. Using `rootDir: server` bypasses the root `package-lock.json`, preventing deterministic `npm ci` installs.
  - **Fix**: Build from the repo root (omit `rootDir`) with `npm ci --include=dev --workspace=server --include-workspace-root=false` (or `npm ci --include=dev && npm --workspace=server run build`) and start with `npm --workspace=server run start` (or `node server/dist/index.js`).

### 1.4 Node Version
- **Status**: **Gap found**.
- **Evidence**:
  - `.github/workflows/ci.yml:16` targets `node-version: 22`.
  - `server/package.json` has no `"engines"` field.
  - Existing `render.yaml` has no `NODE_VERSION` environment variable.

### 1.5 DB Pool Settings & SSL
- **Status**: **Gap found**.
- **Evidence**:
  - `server/src/config/db.ts:25-31`:
    ```ts
    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: env.databaseUrl.includes("supabase") ? { rejectUnauthorized: false } : undefined,
    });
    ```
  - `pool.on("error")` is present (`db.ts:29-31`), which is good.
  - Missing: configurable `max` pool size (defaults to 10 in `pg`, must stay well below Supabase Session pooler `pool_size` across instances), `idleTimeoutMillis`, `connectionTimeoutMillis`, and `statement_timeout` (e.g. `10000` ms to prevent runaway queries from holding locks during live bidding).
  - SSL: only triggers if the URL string contains `"supabase"`. Should support explicit `DB_SSL` / `sslmode=require` and document why `rejectUnauthorized: false` is used by default for Supabase pooler certificates (with an optional `DB_SSL_REJECT_UNAUTHORIZED` override).
  - Connection string guidance: Supabase **Session pooler** (port `5432`, IPv4-compatible, supports prepared statements and session-level `pg_try_advisory_lock`) must be used on Render. Warn against Direct connection (IPv6-only on Supabase free/pro without IPv4 add-on) and Transaction pooler (port `6543`, incompatible with session-level advisory locks used in `auction-expiration.worker.ts:38`).

### 1.6 Graceful Shutdown & Readiness During Drain
- **Status**: **Mostly present, minor gap**.
- **Evidence**:
  - `server/src/index.ts:18-47` handles `SIGTERM` and `SIGINT`, stops `expirationWorker` and `platformSyncWorker`, calls `io.close()`, `httpServer.close()`, `disconnectDB()`, and sets a `10_000` ms forced exit timer (well inside Render's 30s shutdown window).
  - **Minor gaps**:
    1. `server/src/index.ts:49` calls `httpServer.listen(env.port, ...)` without explicitly binding `"0.0.0.0"`.
    2. `GET /api/ready` (`app.ts:47`) and `GET /api/v1/ready` (`routes/v1/index.ts:35`) do not return `503` while shutting down, nor is a shared shutdown state exposed.
    3. `io.close()` is invoked synchronously without awaiting its callback before `httpServer.close()`/exit, and `disconnectDB()` only runs inside `httpServer.close` callback.

### 1.7 Workers & Socket.IO Coordination
- **Status**: **Gap found (flag & tuning)**.
- **Evidence**:
  - `server/src/index.ts:14-16` starts `initSocket`, `startAuctionExpirationWorker()`, and `startPlatformSyncWorker()` unconditionally in the web process. There is no `ENABLE_BACKGROUND_WORKERS` flag.
  - `server/src/workers/auction-expiration.worker.ts:58-74` uses `FOR UPDATE SKIP LOCKED` + `finalizeAuctionPlayerInTx` (idempotent) and `pg_try_advisory_lock` (`worker.ts:38`), so brief overlapping deploys on Render (two instances during rolling restart) will not double-sell a player.
  - `server/src/realtime/socket.ts:60-65` configures `cors`, but lacks explicit `pingTimeout` / `pingInterval` / `connectTimeout` tuning for Render's proxy.
  - `server/src/config/redis.ts:17-41` dynamically imports `redis` and `@socket.io/redis-adapter` (not installed in `server/package.json` by default) and silently falls back to single-instance mode if missing. In `NODE_ENV=production` when `REDIS_URL` is explicitly set, failing to attach the adapter should log a clear error (and docs must explain installing those packages or keeping `REDIS_URL` unset for single-instance).

### 1.8 Health & Readiness Endpoints
- **Status**: **Present**.
- **Evidence**:
  - `GET /api/health` (`server/src/app.ts:43-45`) — cheap liveness, no DB.
  - `GET /api/ready` (`server/src/app.ts:47-54`) — runs `SELECT 1`.
  - `GET /api/v1/health` (`server/src/routes/v1/index.ts:27-33`) — cheap liveness, no DB, standard v1 envelope.
  - `GET /api/v1/ready` (`server/src/routes/v1/index.ts:35-45`) — runs `SELECT 1`, standard v1 envelope.
  - No secrets or infrastructure details are leaked.

### 1.9 Cross-Origin Auth (Vercel Frontend + Render Backend)
- **Status**: **Configured, needs documentation & production validation**.
- **Evidence**:
  - `server/src/middleware/auth.ts:63-94` supports both `Authorization: Bearer <token>` and HTTP-only cookie (`kaizen_session`), with `setAuthCookie` using `env.cookieSecure` and `env.cookieSameSite`.
  - **Failure mode**: `*.vercel.app` and `*.onrender.com` are on the Public Suffix List (different registrable domains). `SameSite=Lax` cookies are blocked on cross-site `fetch`/XHR/Socket.IO. Even `SameSite=None; Secure` cookies are increasingly blocked by browsers' third-party cookie restrictions (Safari ITP, Chrome).
  - **Two supported fixes**:
    1. **Recommended**: Put frontend and API under a shared custom parent domain (e.g., `kaizen.example.com` + `api.kaizen.example.com`) with `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax` (or `none`).
    2. **Alternative**: Use `Authorization: Bearer <token>` + `socket.handshake.auth.token` (already supported by `extractBearerOrCookieToken` and `realtime/socket.ts:73-79`).

### 1.10 Dangerous Endpoints & Dev Paths in Production
- **Status**: **Mostly locked down**.
- **Evidence**:
  - `POST /api/admin/reset` (`server/src/routes/admin.ts:669-677`): returns `403` when `env.nodeEnv` is not `development` or `test`.
  - `server/src/scripts/seed.ts:74-77`: exits immediately if `env.nodeEnv === "production"`.
  - `GET /api/v1/docs` & `/api/v1/docs/openapi.json` (`server/src/routes/v1/index.ts:47-74`): gated by `env.enableOpenApi` (`data.ENABLE_OPENAPI || data.NODE_ENV !== "production"`).
  - No server-side dev quick-login endpoint exists.

### 1.11 Smoke Script & Render Blueprint
- **Status**: **Missing / Needs update**.
- **Evidence**:
  - `server/src/scripts/smoke.ts` does not exist.
  - Existing `render.yaml` uses `rootDir: server`, `npm install && npm run build` (vulnerable to `NODE_ENV=production` skipping devDependencies and ignores root lockfile), hardcodes `PORT: "10000"`, lacks `region: singapore`, `NODE_VERSION`, `autoDeployTrigger`, and commented-out `type: keyvalue` Redis block.

---

## 2. Proposed Changes

1. **[Must fix before deploy]** Enforce strict production fail-fast in `server/src/config/env.ts` (reject placeholder `JWT_SECRET`, require non-localhost `CORS_ORIGIN`/`FRONTEND_URL`, enforce `COOKIE_SECURE=true` when `COOKIE_SAME_SITE=none`, validate partial Cloudinary config).
2. **[Must fix before deploy]** Forbid PGlite fallback in `server/src/config/db.ts` whenever `NODE_ENV === "production"`.
3. **[Must fix before deploy]** Configure DB pool limits and timeouts (`DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, SSL handling) in `server/src/config/db.ts` and `env.ts`.
4. **[Must fix before deploy]** Bind `httpServer.listen(env.port, "0.0.0.0")` in `server/src/index.ts`, add `ENABLE_BACKGROUND_WORKERS` flag (default `true`), and mark server not-ready (`503` on `/api/ready` and `/api/v1/ready`) during graceful shutdown.
5. **[Must fix before deploy]** Add `"engines": { "node": ">=22" }` to `server/package.json` and update `render.yaml` to build from repo root with `npm ci --include=dev --workspace=server --include-workspace-root=false && npm --workspace=server run build` (and `NODE_VERSION: 22`, `region: singapore`, `autoDeployTrigger: checksPass`, commented `keyvalue` Redis).
6. **[Recommended]** Tune Socket.IO `pingTimeout`, `pingInterval`, and `connectTimeout` in `server/src/realtime/socket.ts` for Render proxy stability.
7. **[Recommended]** Add `server/src/scripts/smoke.ts` post-deploy verification script (non-mutating, no secrets required).
8. **[Recommended]** Add `docs/server/DEPLOYMENT_RENDER.md` and additive server-only updates to `.env.example` and `DEPLOYMENT.md`.
