# KAIZEN Deployment Guide (Vercel + Render/Railway + Supabase + Cloudinary)

## 1. Database (Supabase PostgreSQL)
1. Create a Supabase project in the same region as the Render service when possible.
2. Open the **SQL Editor** in Supabase and run `supabase/schema.sql` before the first backend deploy.
3. Copy the **Session pooler** connection string on port `5432` into Render as `DATABASE_URL`. Do not use the transaction pooler for this app.
4. The app uses its own PostgreSQL-backed authentication. Supabase API keys are not required for normal login; never put the service-role key in Vercel or a `VITE_*` variable.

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
  - `CORS_ORIGIN=https://mercury-auc.vercel.app`
  - `FRONTEND_URL=https://mercury-auc.vercel.app`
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
  - `VITE_API_URL=https://mercury-9far.onrender.com`
  - `VITE_SOCKET_URL=https://mercury-9far.onrender.com`
- These values are also in `client/.env.production` so a Vercel build has working defaults. If Vercel Project Settings already defines either variable, update it to the same value; dashboard variables override the file.
- Redeploy the Vercel project after changing these values. The frontend build bakes them into the JavaScript bundle.
- In Render, set `CORS_ORIGIN` and `FRONTEND_URL` to exactly `https://mercury-auc.vercel.app` (no trailing slash), then redeploy the backend if either value changed.

### Login cookies and custom domains
The current `vercel.app` and `onrender.com` hosts are cross-site. Render must use `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`; some browser privacy settings still block cross-site cookies. For the most reliable login and realtime behavior, use a custom domain on the same parent domain for both services (for example `app.example.com` and `api.example.com`) and set the Render cookie to `SameSite=lax`. Add the Vercel app origin to Render CORS exactly.

## 5. Admin Bootstrap
Set a strong `ADMIN_PASSWORD` in the Render environment, then run `npm --workspace=server run bootstrap:admin` from the Render Shell once. This creates only the initial admin account; the project does not define a demo-data seed script.
