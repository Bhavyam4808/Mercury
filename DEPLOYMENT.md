# KAIZEN Deployment Guide (Vercel + Render/Railway + Supabase + Cloudinary)

## 1. Database (Supabase PostgreSQL)
1. Create a Supabase project.
2. Open the **SQL Editor** in Supabase and run `supabase/schema.sql`.
3. Copy the **Transaction/Session Pooler** connection string (`DATABASE_URL`), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.

## 2. Media Uploads (Cloudinary)
1. Create a Cloudinary account and copy `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
2. Avatars uploaded via `POST /api/participants/:id/avatar` are automatically cropped (256x256) and converted to monochrome grayscale.

## 3. Backend (Render or Railway)
- **Blueprint**: `render.yaml` is provided at the repository root.
- **Root Directory**: Repository root (leave blank) so npm workspaces use the root `package-lock.json`
- **Build Command**: `npm ci --include=dev --workspace=server --include-workspace-root=false && npm --workspace=server run build`
- **Start Command**: `npm --workspace=server run start`
- **Health / Readiness Paths**: `/api/v1/health` (liveness) and `/api/v1/ready` (DB connectivity)
- **Required Environment Variables**:
  - `NODE_ENV=production`
  - `NODE_VERSION=22`
  - `DATABASE_URL=<supabase-session-pooler-connection-string>`
  - `JWT_SECRET=<random-64-char-secret>`
  - `COOKIE_SECURE=true`
  - `COOKIE_SAME_SITE=none` (required when frontend and backend are on different domains)
  - `CORS_ORIGIN=https://<your-vercel-domain>`
  - `FRONTEND_URL=https://<your-vercel-domain>`
  - `ENABLE_BACKGROUND_WORKERS=true`
  - `ENABLE_OPENAPI=false`
  - `PLATFORM_SYNC_ENABLED=true`
  - `REDIS_URL=<optional-redis-url-for-multi-instance-socketio>`
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- See `docs/server/DEPLOYMENT_RENDER.md` for the complete Render & Supabase production runbook (and `docs/server/README.md` for architecture notes).

## 4. Frontend (Vercel)
- **Root Directory**: `client`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Environment Variables**:
  - `VITE_API_URL=https://<your-backend-domain>`
  - `VITE_SOCKET_URL=https://<your-backend-domain>`

## 5. Development Seed & Reset
- Seed development data (never runs in production):
  ```bash
  npm run seed
  ```
- Reset and re-seed development data:
  ```bash
  npm --workspace=server run seed -- --force
  ```
