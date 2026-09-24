# UrbanFlow AI 🚦

**Bangalore Traffic Command Center** — a full-stack city mobility platform that blends live traffic feeds, a historical congestion model, and Dijkstra-based best-path routing over a junction graph. It ships four role-based workspaces: public route planning, traffic operations, emergency response, and city administration.

> Everything runs without paid API keys: routing falls back to OSRM and traffic falls back to a simulation when the optional TomTom key is absent.

---

## ✨ Features

- **Predictive junction model** — every junction carries a 24-hour historical congestion profile (Bangalore peak-hour patterns), blended 55/45 with a live flow index, plus queue pressure, signal mode/status, and nearby open incidents to predict the crossing delay *right now*.
- **Best-path routing** — builds a junction graph where edges are real OSRM road legs and the cost is **cumulative predicted time**, then runs Dijkstra. Compared side-by-side against the plain shortest route with minutes saved.
- **Incident management** — report, dispatch, and resolve incidents with geocoding (TomTom → Nominatim fallback), severity/kind taxonomy, and a full audit trail.
- **Junction controls** — operators flip signal modes (`adaptive / fixed / manual`), mark junctions `online / degraded / offline`, and update live queue lengths.
- **Fleet tracking** — ambulances, fire engines, and patrol units with status, crew, and odometer data.
- **Emergency routing** — ranks the nearest hospitals / fire stations / police stations by **drive time** (OSRM), not straight-line distance.
- **Live facilities** — merges OpenStreetMap Overpass results with a curated database fallback.
- **Live conditions map** — MapLibre map with traffic metrics, routes, markers, and incident overlays.
- **Admin suite** — role management, user access, and a system-wide audit log with RBAC enforced on every API route.

## 🧰 Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | [Next.js 16](https://nextjs.org) (App Router, React 19, Server Components, Route Handlers) |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS v4 + `tw-animate-css`, custom dark command-center theme |
| UI | Base UI, shadcn-style component conventions, [lucide-react](https://lucide.dev) icons |
| Database | PostgreSQL via [Drizzle ORM](https://orm.drizzle.team) + `node-postgres` pool |
| Auth | [Better Auth](https://better-auth.com) — email/password, sessions, roles, ban support |
| Maps | [MapLibre GL JS](https://maplibre.org) with free OpenStreetMap raster tiles (no token needed) |
| Routing data | OSRM (public demo server) with optional TomTom Routing API |
| Traffic data | Optional TomTom Traffic Flow API → simulated fallback |
| Geocoding | TomTom Geocoding → Nominatim (OpenStreetMap) fallback |
| Facilities | OpenStreetMap Overpass API with curated DB fallback |
| Analytics | Vercel Analytics (production only) |
| Package manager | pnpm (Corepack-pinned) |

## 📋 Prerequisites

- **Node.js ≥ 20** (tested on Node 24)
- **pnpm** — enable via Corepack: `corepack enable`
- **PostgreSQL** — any instance (local Docker, Neon, Supabase, …)

## 🚀 Getting Started

### 1. Install dependencies

```bash
corepack enable
pnpm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | ✅ | PostgreSQL connection string. `DATABASE_URL_UNPOOLED` takes precedence when both are set (serverless-friendly direct connection). |
| `BETTER_AUTH_SECRET` | ✅ prod | Secret for signing sessions — `openssl rand -base64 32`. Dev falls back to a hard-coded string. |
| `BETTER_AUTH_URL` | ⚙️ | App base URL, default `http://localhost:3000`; inferred on Vercel. |
| `TOMTOM_API_KEY` | ⭕ optional | Enables live traffic + TomTom routing/geocoding. Without it, OSRM + simulation are used. |

### 3. Run it

```bash
pnpm dev          # http://localhost:3000
```

There is **no migration step**: tables are created and demo data seeded automatically on first boot (`ensureDatabase()` + `seed()` run once per process from `lib/db/index.ts` / `lib/db/seed.ts`).

Production:

```bash
pnpm build
pnpm start
```

### 4. Sign in

Demo accounts are seeded with password **`Demo@1234`**:

| Role | Email | Lands on |
| --- | --- | --- |
| Admin | `admin@urbanflow.city` | `/admin` |
| Traffic Operator | `operator@urbanflow.city` | `/traffic` |
| Emergency Responder | `staff@urbanflow.city` | `/respond` |
| Public Citizen | `citizen@urbanflow.city` | `/plan` |

You can also create a public account at `/sign-up` (new sign-ups always get the `public-user` role; admins promote from **User Access**).

## 🔐 Roles & Workspaces

| Role | Home | Pages | Can do |
| --- | --- | --- | --- |
| `admin` | `/admin` | Overview, `/admin/users`, `/admin/audit` (+ staff pages) | Everything: change user roles, read audit log, junction & fleet control, incident board |
| `traffic-operator` | `/traffic` | Live traffic, `/traffic/junctions` | Signal modes, junction status/queues, live flow monitoring |
| `service-staff` | `/respond` | `/respond`, `/respond/incidents` | Emergency facility routing by drive time, dispatch/resolve incidents, fleet status |
| `public-user` | `/plan` | `/plan`, `/plan/live` | Route planning with junction-delay predictions, live city conditions |

Enforcement is layered: server components call `requireRole(...)`, and every API route calls `requireApiUser(request, [roles])` — see `lib/roles.ts` and `lib/api.ts`.

## 🔌 API Reference

All endpoints return JSON; mutating routes require a session (Better Auth cookie) and the listed roles.

| Method | Endpoint | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/stats` | — | City KPIs: traffic flow, incidents, fleet, junctions, audit-24h |
| `GET/POST` | `/api/incidents` | GET any · POST any signed-in | List (last 100) / report an incident (auto-geocoded) |
| `GET/PATCH` | `/api/incidents/[id]` | staff | Fetch / dispatch / resolve an incident |
| `GET` | `/api/junctions` | — | All signalised junctions |
| `PATCH` | `/api/junctions` | admin, operator | Update signal mode, status, queue length |
| `GET` | `/api/fleet` | — | Vehicles + fleet summary |
| `PATCH` | `/api/fleet` | admin, service-staff | Vehicle status changes |
| `GET` | `/api/routes/optimize` | — | Best path vs. shortest route (`?start=&end=&lat=&lon=`) |
| `GET` | `/api/routes/facility-routes` | — | Nearest facilities ranked by drive time (`?lat=&lon=&kinds=`) |
| `GET` | `/api/facilities/nearby` | — | Live OSM facilities + DB fallback by distance/bearing |
| `GET` | `/api/traffic/live` | — | Current flow for a point (`?lat=&lon=`), TomTom or simulated |
| `GET/PATCH` | `/api/users` | admin | List users with session counts / change a role |
| `GET` | `/api/audit` | admin | Last 50 audit entries + 24h count |
| `*` | `/api/auth/[...all]` | — | Better Auth handler (sign-in/up/out, sessions) |

## 🧠 How the Prediction Works

1. **Historical profile** — a 24-entry hourly congestion curve models Bangalore's morning (~9 am) and evening (~6:30 pm) peaks, linearly interpolated for smoothness (`lib/traffic-model.ts`).
2. **Live blend** — the city flow index (`1 − currentSpeed/freeFlowSpeed`) is mixed 55% history / 45% live.
3. **Modifiers** — signal mode (manual ×1.35, fixed ×1.18), junction status (offline ×1.9, degraded ×1.45), queue delay (~1.2 m/s discharge), and open incidents within 2.2 km (high +220 s, medium +110 s, low +45 s).
4. **Graph search** — junctions are connected to their ≤ 3 nearest neighbours within 5.5 km via real OSRM road legs; Dijkstra minimises total predicted seconds, and the result is compared against the plain fastest route.

## 🗄️ Database Schema

Auto-created on boot (`lib/db/index.ts` DDL) and typed in `lib/db/schema.ts`:

| Table | Purpose |
| --- | --- |
| `user`, `session`, `account`, `verification` | Better Auth tables (roles + ban fields on `user`) |
| `incidents` | Traffic incidents with geo, severity, status, assignee |
| `junctions` | Signalised junctions: mode, status, queue meters |
| `vehicles` | Fleet: callsign, type, status, crew, odometer |
| `facilities` | Curated hospitals / fire / police stations |
| `audit_log` | Every privileged action (actor, role, action, detail) |

## 📁 Project Structure

```
app/
  page.tsx                 # Role-based redirect
  sign-in/, sign-up/       # Auth screens
  plan/                    # Public route planner + live conditions
  traffic/                 # Operator dashboard + junction controls
  respond/                 # Emergency routing + incident board
  admin/                   # Overview, user access, audit log
  api/                     # 12 route handlers (see API Reference)
components/
  auth-form.tsx            # Shared sign-in/up form
  dashboard/               # 4 role dashboards + shell + UI primitives
  map/urbanflow-map.tsx    # MapLibre map (markers, routes, alternatives)
lib/
  auth.ts, auth-client.ts  # Better Auth server + client
  db/                      # Drizzle schema, pooled client, auto-DDL, seeding
  traffic-model.ts         # Congestion prediction + graph/Dijkstra engine
  services.ts              # TomTom/OSRM/Nominatim/Overpass integrations
  api.ts, roles.ts         # API guards + audit writer, RBAC helpers
  types.ts, serialize.ts   # Shared domain types and row mappers
```

## 🛠️ Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the dev server on port 3000 |
| `pnpm build` | Production build |
| `pnpm start` | Run the production build |
| `corepack pnpm exec tsc --noEmit` | Typecheck |

## ☁️ Deploying to Vercel

1. Push the repo and import it into Vercel.
2. Set `DATABASE_URL` (or `DATABASE_URL_UNPOOLED`), `BETTER_AUTH_SECRET`, and optionally `TOMTOM_API_KEY`.
3. `BETTER_AUTH_URL` / trusted origins are inferred from `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` automatically.
4. Deploy — tables and demo data are created on first request.

## ⚠️ Notes & Limitations

- Demo passwords are public by design — change them or remove seeding before any real deployment.
- The default Better Auth secret is a dev convenience only; always set `BETTER_AUTH_SECRET` in production.
- OSRM uses the free public demo server (rate-limited); TomTom and self-hosted OSRM are drop-in upgrades.
- Nominatim/Overpass public endpoints require a descriptive User-Agent and fair-use limits apply.
