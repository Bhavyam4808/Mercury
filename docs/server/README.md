# KAIZEN Server — Production Deployment & Operations Guide

## 1. Supabase Setup
1. Create a Supabase project and copy:
   - `DATABASE_URL` (Session/Transaction pooler connection string)
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only — **never** expose to `client/`)
   - `SUPABASE_JWT_SECRET` (optional, for fast local HS256 verification of Supabase access tokens)
2. Ensure SSL is enabled (`DATABASE_URL` containing `supabase` automatically enables `ssl: { rejectUnauthorized: false }` in `server/src/config/db.ts`).

## 2. Database Migration Instructions
- Migrations are owned by the DB teammate in `supabase/`.
- Run `supabase/schema.sql` (and any subsequent migrations created by the DB teammate from `docs/server/DB_HANDOFF.md`) in the Supabase SQL Editor before deploying the server.

## 3. Authentication Configuration
- The server supports **both** Supabase Bearer JWTs (`Authorization: Bearer <token>` or `POST /api/v1/auth/session` with `{ access_token }`) and HTTP-only `kaizen_session` cookies (`POST /api/v1/auth/session` with `{ email, password }`).
- In cross-domain production (Vercel frontend + Render backend), set:
  - `COOKIE_SECURE=true`
  - `COOKIE_SAME_SITE=none`
  - `CORS_ORIGIN=https://<your-frontend-domain>`
  - `FRONTEND_URL=https://<your-frontend-domain>`

## 4. Required Environment Variables
See `.env.example` for the full list. In `NODE_ENV=production`, `server/src/config/env.ts` fails fast on boot if:
- `JWT_SECRET` is missing or `< 32` characters.
- `DATABASE_URL` (or `SUPABASE_DB_URL`) is missing.

## 5. Render Web Service Creation
1. Connect the repository in Render and use `render.yaml` (or create a Web Service manually):
   - **Root Directory**: `server`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/v1/health`
2. The server binds to `process.env.PORT` automatically.
3. WebSockets (Socket.IO) are enabled on the same HTTP server port.
4. Background workers (`auction-expiration.worker.ts` and `platform-sync.worker.ts` when `PLATFORM_SYNC_ENABLED=true`) run in-process, recover expired auctions on boot, and drain cleanly on `SIGTERM`/`SIGINT`.

## 6. Optional Redis (Multi-Instance Scaling)
- If scaling to multiple Render instances:
  1. Provision a Render Redis instance and set `REDIS_URL`.
  2. Install `redis` and `@socket.io/redis-adapter` in `server/` so `server/src/config/redis.ts` attaches the Socket.IO Redis adapter.
  3. The expiration worker uses PostgreSQL `FOR UPDATE SKIP LOCKED` and `pg_try_advisory_lock` so only one instance finalizes or announces countdowns.
- For single-instance deployments, leave `REDIS_URL` unset.

## 7. Frontend API Configuration
- Set `VITE_API_URL=https://<your-render-domain>` and `VITE_SOCKET_URL=https://<your-render-domain>`.
- New frontend work should target `/api/v1/*` and the v1 Socket.IO rooms/events documented in `docs/server/API_CONTRACT.md`.

## 8. Production Verification Checklist
- `GET /api/v1/health` returns `200 { success: true, data: { status: "ok" } }`.
- `GET /api/v1/ready` returns `200 { success: true, data: { status: "ready" } }`.
- `GET /api/v1/docs` returns `404` when `NODE_ENV=production` and `ENABLE_OPENAPI` is not `true`.
- `POST /api/admin/reset` returns `403` in `production`.
- Socket.IO handshake rejects unauthenticated and inactive users.

## 9. Troubleshooting
- **Startup crash**: Check logs for `Invalid environment configuration` or missing `JWT_SECRET`/`DATABASE_URL`.
- **503 on `/api/v1/ready`**: Verify `DATABASE_URL` and Supabase network/SSL settings.
- **403 CORS / missing cookie**: Confirm `CORS_ORIGIN`, `FRONTEND_URL`, `COOKIE_SECURE=true`, and `COOKIE_SAME_SITE=none`.
