<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# LifeShare BloodConnect

Full-stack blood donor, urgent request, and blood bank inventory platform built with React, Vite, Express, and PostgreSQL (with local SQLite fallback for development/tests).

## Run Locally

**Prerequisites:** Node.js `>= 22`

1. Install dependencies:
   `npm install`
2. Configure environment variables in `.env` (see `.env.example`)
3. Run the app:
   `npm run dev`
4. Run typecheck, build, and tests:
   `npm run lint && npm run build && npm test`

## Deploy to Vercel

This repository is configured for Vercel via [vercel.json](vercel.json) and [api/[...path].ts](api/[...path].ts):

1. Connect a **PostgreSQL** database (e.g. Neon Postgres, Prisma Postgres, or Supabase from the Vercel Marketplace) so `DATABASE_URL` (or `DATABASE_URL_POOLED` / `POSTGRES_URL`) is injected.
2. Add required Environment Variables in **Vercel Project Settings → Environment Variables**:
   - `DATABASE_URL` (or `DATABASE_URL_POOLED` / `POSTGRES_URL`)
   - `SESSION_SECRET` (random 32+ byte hex secret so login cookies persist across cold starts)
   - `ADMIN_EMAIL` & `ADMIN_PASSWORD` (recommended for persistent administrator sign-in)
   - Optional Firebase Cloud Messaging keys (`VITE_FIREBASE_*` and `FIREBASE_*`) if push notifications are enabled.
3. Deploy with `vercel` or by pushing to your connected Git repository (`npm run build` outputs `dist/`, and `/api/*` + `/firebase-messaging-sw.js` are served by the Express Vercel Function).
