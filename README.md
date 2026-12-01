# Mercury (KAIZEN)

**KAIZEN — Competitive Intelligence & Auction Arena**

A full-stack competitive programming auction platform with 10 owner accounts, Kaizen Points (`◈ KP`) virtual currency, escrow-backed bidding, real-time Socket.IO updates, participant coding analytics, Supabase PostgreSQL persistence, and Cloudinary avatar uploads.

## Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend**: Node.js, Express, Socket.IO, Zod, Multer, Cloudinary
- **Database**: Supabase PostgreSQL (`pg` + `supabase/schema.sql`) with `@electric-sql/pglite` local/test fallback

## Quick Start

```bash
npm install
cp .env.example .env
# Leave DATABASE_URL blank to use the local PGlite database (no Supabase required)
# Set a private ADMIN_PASSWORD in .env before bootstrapping.
npm run bootstrap:admin
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:4000` (`GET /api/health`)
- Local database files are stored in `.pglite-data/` and are excluded from Git.
- Platform profile syncing is disabled by default for offline development; enable it with `PLATFORM_SYNC_ENABLED=true` when needed.

## Account Portals

- `/login` offers Participant, Team Owner, and Admin sign-in portals.
- Participant registration is open while the event allows registration. Team Owner registration requires an email pre-approved by an Admin.
- Admin sign-up is intentionally disabled. Provision the first Admin with `npm run bootstrap:admin` after setting a private `ADMIN_PASSWORD`; Admins manage the event from `/admin`.

## Scripts

- `npm run dev` — Run server and client concurrently
- `npm run build` — Build server and client for production
- `npm run typecheck` — Typecheck server and client
- `npm run lint` — Run ESLint (includes design-token restrictions)
- `npm run check:design` — Verify zero banned styling patterns
- `npm test` — Run Vitest integration suite
- `npm run bootstrap:admin` — Create the initial admin account from `.env` (does not seed demo data)

## Deployment

See [DEPLOYMENT.md](./DEPLOYMENT.md) for Vercel (frontend), Render/Railway (backend), Supabase, and Cloudinary setup.
