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
# Add your Supabase DATABASE_URL and Cloudinary credentials to .env
# Run supabase/schema.sql in your Supabase SQL Editor
npm run seed
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:4000` (`GET /api/health`)

## Scripts

- `npm run dev` — Run server and client concurrently
- `npm run build` — Build server and client for production
- `npm run typecheck` — Typecheck server and client
- `npm run lint` — Run ESLint (includes design-token restrictions)
- `npm run check:design` — Verify zero banned styling patterns
- `npm test` — Run Vitest integration suite
- `npm run seed` — Seed dev admin, 10 owners, 10 participants, and queued auctions

## Deployment

See [DEPLOYMENT.md](./DEPLOYMENT.md) for Vercel (frontend), Render/Railway (backend), Supabase, and Cloudinary setup.
