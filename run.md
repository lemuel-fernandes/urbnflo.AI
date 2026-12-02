# Running UrbanFlow — step by step

UrbanFlow is a Next.js 16 app (React 19) that needs a PostgreSQL database. Tables and the demo accounts are created automatically on server start, so there is **no migration or seed command to run**.

Two supported ways to run it:

- [Option A — Docker](#option-a--docker-recommended) (easiest: database + app in one command)
- [Option B — Local install](#option-b--local-install-node--pnpm--postgresql)

Pick one. Do not run both against the same database at the same time unless you intend to.

---

## Option A — Docker (recommended)

### Step 1. Install Docker

Install Docker Desktop (Windows/macOS) or Docker Engine + Compose plugin (Linux). Verify:

```bash
docker --version
docker compose version
```

Both commands must print a version. Docker Desktop must be **running**.

### Step 2. (Optional) Create an `.env` for overrides

The defaults work out of the box. Only do this if you need a different port or keys:

```bash
cp .env.example .env
```

Useful overrides in `.env`:

| Variable | Default | Use it when |
| --- | --- | --- |
| `WEB_PORT` | `3000` | Port 3000 is already taken |
| `POSTGRES_PORT` | `5432` | Port 5432 is already taken |
| `APP_URL` | `http://localhost:3000` | You changed `WEB_PORT` |
| `BETTER_AUTH_SECRET` | dev placeholder | Any real/shared deployment |
| `TOMTOM_API_KEY` | empty | You want live traffic instead of simulation |

Note: `DATABASE_URL` is built from `POSTGRES_*` inside Compose — do not point it at `localhost` for the container.

### Step 3. Build and start

From the project root:

```bash
docker compose up --build
```

This does three things: starts PostgreSQL 17, builds the app image, then starts the app once the database passes its healthcheck.

### Step 4. Wait for the ready log

```bash
docker compose logs -f web
```

Wait for:

```
[urbanflow] database ready — tables exist, demo accounts seeded
```

Press `Ctrl+C` to stop following logs (the containers keep running if you started with `-d`).

### Step 5. Open the app

Go to **http://localhost:3000** — it redirects to `/sign-in`.

Verify the stack is healthy:

```bash
curl http://localhost:3000/api/health
```

### Step 6. Sign in

All demo accounts use the password `Demo@1234`:

| Role | Email | Lands on |
| --- | --- | --- |
| Admin | `admin@urbanflow.city` | `/admin` |
| Traffic operator | `operator@urbanflow.city` | `/traffic` |
| Emergency responder | `staff@urbanflow.city` | `/respond` |
| Public user | `citizen@urbanflow.city` | `/plan` |

`/twin` is public and needs no account.

### Step 7. Day-to-day commands

```bash
docker compose up -d          # start in background
docker compose ps             # check both containers are running
docker compose logs -f web    # app logs
docker compose restart web    # restart app after env changes
docker compose down           # stop, keep database data
docker compose down -v        # stop and DELETE the database volume
docker compose up --build     # rebuild after code or dependency changes
```

The database is also reachable from your host at `postgresql://urbanflow:urbanflow@localhost:5432/urbanflow`.

---

## Option B — Local install (Node + pnpm + PostgreSQL)

### Step 1. Install Node.js 20 or newer

```bash
node -v
```

Next.js 16 needs Node 20+. Node 22 or 24 is recommended.

### Step 2. Enable pnpm

The repo pins `pnpm@12.3.4` via `package.json`, so use Corepack:

```bash
corepack enable
corepack prepare pnpm@12.3.4 --activate
pnpm -v
```

**Windows note:** if `corepack enable` fails with `EPERM: operation not permitted, open 'C:\Program Files\nodejs\pnpx'`, Node.js lives in a protected folder and you do not have admin rights. Skip `corepack enable` and prefix commands with `corepack` instead — this works without admin:

```bash
corepack pnpm -v
corepack pnpm install
corepack pnpm dev
```

### Step 3. Get a PostgreSQL database

Pick whichever is easiest:

**B0. No PostgreSQL and no Docker? Use the built-in helper (verified on this machine):**

```bash
corepack pnpm db:local
```

This starts a real PostgreSQL 17 server on `localhost:5432` from the project's own dev dependency (`embedded-postgres`), with the user, password and database read from `DATABASE_URL`. Data is stored in `.tmp/pgdata` (already gitignored) and survives restarts. Leave this terminal open and run the app in a second terminal. Delete `.tmp/pgdata` to wipe the database.

**B1. Docker just for the database (no local Postgres install):**

```bash
docker compose up -d db
```

This gives you `postgresql://urbanflow:urbanflow@localhost:5432/urbanflow`.

**B2. Locally installed PostgreSQL:**

```sql
CREATE USER urbanflow WITH PASSWORD 'urbanflow';
CREATE DATABASE urbanflow OWNER urbanflow;
```

No schema setup needed — the app creates its tables at startup.

**B3. A hosted PostgreSQL** (Neon, Supabase, Railway, etc.): copy the connection string it gives you, and set `DATABASE_URL_UNPOOLED` if the provider offers a separate direct (non-pooled) URL — it takes precedence over `DATABASE_URL`.

### Step 4. Install dependencies

```bash
corepack pnpm install
```

### Step 5. Create `.env.local`

```bash
cp .env.example .env.local
```

Edit `.env.local` and set at minimum:

```env
DATABASE_URL=postgresql://urbanflow:urbanflow@localhost:5432/urbanflow
BETTER_AUTH_SECRET=<paste output of: openssl rand -base64 32>
BETTER_AUTH_URL=http://localhost:3000
```

Optional keys (leave blank to use the built-in fallbacks):

```env
TOMTOM_API_KEY=          # live traffic, TomTom routing and geocoding
LLM_API_KEY=             # OpenAI-compatible copilot; later set LLM_BASE_URL and LLM_MODEL
ZAI_API_KEY=             # Z.ai shortcut
OPENAI_API_KEY=          # OpenAI shortcut
```

Without `TOMTOM_API_KEY`, traffic is simulated and every screen labels it as such. Without an LLM key the copilot answers from local rules.

### Step 6. Start the dev server

```bash
corepack pnpm dev
```

The server logs `[urbanflow] database ready — tables exist, demo accounts seeded` before accepting requests.

If the database is unreachable, the app still boots in degraded mode (public pages and the model work; sign-in and saved data do not). Fix `DATABASE_URL` and restart.

### Step 7. Open and sign in

Open **http://localhost:3000**, sign in with any account from the table in Option A Step 6 (`Demo@1234` for all).

### Step 8. Production-style run (optional)

```bash
corepack pnpm build
corepack pnpm start
```

`pnpm start` serves the build on port 3000.

---

## Verifying the build

Run these from the project root:

```bash
corepack pnpm exec tsc --noEmit   # typecheck
corepack pnpm build               # production build
curl http://localhost:3000/api/health
```

---

## Other scripts

| Command | What it does |
| --- | --- |
| `corepack pnpm dev` | Development server with hot reload |
| `corepack pnpm build` | Production build |
| `corepack pnpm start` | Serve the production build |
| `corepack pnpm db:local` | Start a project-local PostgreSQL 17 (no Docker, no admin install) |
| `corepack pnpm build:signals` | Rebuild the OpenStreetMap traffic-signal inventory used by `/twin` (network call to Overpass; the committed data already works) |

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `docker: command not found` | Install Docker Desktop / Engine and restart your terminal, or use Option B |
| `pnpm: command not found` | Use `corepack pnpm <cmd>`, or install pnpm with `npm i -g pnpm@12.3.4` |
| `corepack enable` fails with `EPERM` | Node.js is in `C:\Program Files`; skip `corepack enable` and prefix every command with `corepack` |
| No PostgreSQL installed and no admin rights | `corepack pnpm db:local` (Option B, step B0) |
| App starts but sign-in fails | `DATABASE_URL` is wrong or the database is down. Check `docker compose logs web`, or for Option B confirm `corepack pnpm db:local` is still running. `/api/health` reports `database: up/down` |
| `port is already allocated` | Another service holds 3000/5432. Set `WEB_PORT=3001` (and `APP_URL` to match) or `POSTGRES_PORT=5433`, then `docker compose up --build`. For Option B, change the port in `DATABASE_URL` and restart `db:local` |
| Schema from an older build behaves oddly | `docker compose down -v && docker compose up --build` (deletes data, reseeds accounts) |
| Hundreds of failed logins | Rate limit returns HTTP 429; wait a minute |
| Login works locally but not via LAN IP | Add the origin to `TRUSTED_ORIGINS` (e.g. `http://192.168.1.10:3000`) and set `BETTER_AUTH_URL` accordingly |
| Map tiles blank | MapLibre loads OpenStreetMap raster tiles from the internet — check network/proxy access |
| Traffic numbers say "simulated" | Expected without `TOMTOM_API_KEY` |

---

## What the database startup actually does

1. `instrumentation.ts` runs `lib/db/seed.ts` before the server accepts requests.
2. `lib/db/index.ts` creates tables if they do not exist.
3. Demo users are inserted if missing, with their role/name/verification kept in sync and password reset to `Demo@1234`.
4. Existing application data and other users are left untouched.
5. Seeding retries up to `DB_BOOT_ATTEMPTS` (default 10) times, `DB_BOOT_RETRY_MS` (default 1500 ms) apart.

There is no separate `migrate` or `seed` command in this project.

---

## Before a real deployment

- Set a strong `BETTER_AUTH_SECRET`.
- Remove or change the public demo accounts.
- Set `BETTER_AUTH_URL` / `APP_URL` and `TRUSTED_ORIGINS` to your real domain.
- Use a managed PostgreSQL and a non-default `POSTGRES_PASSWORD`.
- Be aware the copilot rate limit and model cache are per process — use a shared store for multiple instances.
