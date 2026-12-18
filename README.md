# TeleVault — Unlimited Telegram-Backed Cloud Drive

TeleVault gives you a modern multi-user cloud drive interface (folders, instant search, tags, thumbnails, seekable video/audio streaming, PDF/code previews, and password-protected share links) while storing every raw file payload inside your private **Telegram channels** via **MTProto** (`@mtcute/node`).

---

## Architecture

- **`apps/web`** — Next.js 15 App Router UI (deploys free to **Vercel**)
- **`apps/api`** — Fastify 5 + `@mtcute/node` streaming & MTProto backend (deploys free to **Render** via `render.yaml`)
- **`packages/db`** — **PostgreSQL** + Prisma 6 schema with `pg_trgm` GIN trigram search index (hosted free on **Neon** or local Docker Postgres)
- **`packages/shared`** — Shared Zod schemas, MIME/category classification, HTTP Range & 4 KB MTProto slice planner

### Key Capabilities

- **Bring Your Own Telegram**: Sign in with Telegram QR scan or Phone + OTP + 2FA (SRP). Your MTProto session string is encrypted at rest using **AES-256-GCM**.
- **Private Storage Channels**: Auto-create a private `TeleVault Storage` channel or link an existing channel you own/admin.
- **Bot Worker Pool**: Add `@BotFather` bot tokens in Settings — TeleVault auto-promotes each bot on your storage channel(s) and load-balances uploads/streams across them (with automatic `FLOOD_WAIT` failover back to your user session).
- **>2 GB Transparent Multi-Part Splitting**: Uploads stream in resumable **8 MB browser chunks** and automatically split files larger than **1.95 GB** into ordered Telegram messages.
- **Seekable Byte-Range Streaming**: Serves `HTTP 206 Partial Content` streams aligned to Telegram's 4 KB MTProto boundaries, with automatic `FILE_REFERENCE_EXPIRED` refresh.
- **Cross-Domain Auth & Streaming**: Supports both `SameSite=None; Secure` cookies and `Bearer` / query-scoped streaming tokens so `*.vercel.app` ↔ `*.onrender.com` works seamlessly even when browsers block third-party cookies.

---

## Prerequisites

1. **Node.js 22+** and **npm 10+**
2. **Telegram API Credentials (`API_ID` & `API_HASH`)**:
   - Go to [https://my.telegram.org](https://my.telegram.org) → **API development tools** → create an app to receive `api_id` and `api_hash`.
3. **PostgreSQL Database**: Free **Neon** database ([https://neon.tech](https://neon.tech)) or local Docker (`docker compose up -d`).

---

## Quickstart (Local Development)

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Start local PostgreSQL (or skip if pointing `DATABASE_URL` to Neon):**
   ```bash
   docker compose up -d
   ```

3. **Create `.env` from `.env.example` and populate keys:**
   ```bash
   cp .env.example .env
   ```
   Generate `MASTER_ENCRYPTION_KEY` and `JWT_SECRET`:
   ```bash
   node -e "console.log('MASTER_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
   node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
   ```
   Fill in `DATABASE_URL`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `MASTER_ENCRYPTION_KEY`, and `JWT_SECRET` in `.env`.

4. **Apply database migrations:**
   ```bash
   npm run db:generate
   npm run db:migrate:deploy
   ```

5. **Build shared packages & launch API + Web:**
   ```bash
   npm run build:packages
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000), scan the QR code (or sign in via phone), and create your storage channel.

---

## \$0 Cloud Deployment (Neon + Render Free + Vercel)

### 1. Database — Neon PostgreSQL (\$0)
1. Create a free project on [https://neon.tech](https://neon.tech).
2. Copy the **pooled or direct connection string** (`postgresql://...?sslmode=require`).

### 2. Backend API — Render Free (`render.yaml`)
1. Push this repo to GitHub.
2. In Render Dashboard → **New → Blueprint** → select your GitHub repo (uses [render.yaml](render.yaml)).
3. Fill in the secret environment variables prompted by Render:
   - `DATABASE_URL`: Your Neon connection string
   - `TELEGRAM_API_ID` & `TELEGRAM_API_HASH`: From `my.telegram.org`
   - `MASTER_ENCRYPTION_KEY`: 64-char hex key
   - `JWT_SECRET`: 32+ char random secret
   - `CORS_ORIGIN`: Your Vercel frontend URL (e.g. `https://televault.vercel.app`, update after Step 3 if needed)
4. Deploy and copy your Render URL (e.g. `https://televault-api.onrender.com`).

> [!NOTE]
> Render Free spins down after 15 minutes of inactivity (~20–30s cold wake on the first request) and has 512 MB RAM (`NODE_OPTIONS=--max-old-space-size=384` is preconfigured in `render.yaml`).

### 3. Frontend UI — Vercel (\$0)
1. In Vercel → **Add New Project** → import the same GitHub repo.
2. Set **Root Directory** to `apps/web` (Vercel reads [apps/web/vercel.json](apps/web/vercel.json) automatically).
3. Add Environment Variables:
   - `NEXT_PUBLIC_API_URL` = `https://televault-api.onrender.com`
   - `API_INTERNAL_URL` = `https://televault-api.onrender.com`
4. Deploy, then copy your `https://*.vercel.app` URL into `CORS_ORIGIN` on Render.

### 4. (Optional) Google Drive → Telegram Transfer Setup
1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Configure **OAuth consent screen** (External → add your Google account under Test Users if in Testing mode).
3. Create **Credentials → OAuth client ID → Web application** and add Authorized Redirect URIs:
   - Local dev: `http://localhost:4000/api/integrations/google/callback`
   - Production (Render): `https://<your-render-api>.onrender.com/api/integrations/google/callback`
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` on your API (`.env` / Render env vars).
5. Open **Google Drive** in the TeleVault sidebar, connect your Google account, pick files or folders, and click **Transfer Selected**.

### 5. Zero-Bandwidth Migrations via Colab Turbo Worker (`colab/televault_worker.ipynb`)
To migrate tens or hundreds of gigabytes from Google Drive → Telegram **without using Render bandwidth or your home internet**:
1. Open [colab/televault_worker.ipynb](colab/televault_worker.ipynb) in [Google Colab](https://colab.research.google.com/) and run the single cell.
2. Wait ~20s — it prints a temporary tunnel link (`https://....trycloudflare.com#secret=...`) with **no manual login required in Colab**.
3. Paste that link into **TeleVault → Google Drive → Colab Turbo Worker** and click **Connect Worker**.
4. Select any Google Drive files or folders in TeleVault and transfer — Colab streams Google Drive → Telegram directly at datacenter speed and sends only tiny JSON progress/metadata callbacks back to your API.

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run Fastify API (`:4000`) and Next.js Web (`:3000`) concurrently |
| `npm run build` | Build `@televault/shared`, `@televault/db`, `apps/api`, and `apps/web` |
| `npm run test` | Run Vitest unit suites across `packages/shared` and `apps/api` |
| `npm run typecheck` | Run `tsc --noEmit` across all 4 workspaces |
| `npm run db:migrate:deploy` | Apply PostgreSQL migrations cleanly |
