# UrbanFlow

UrbanFlow is a traffic operations app for Bengaluru. It combines traffic monitoring, junction controls, incident reporting and dispatch, drive-time routing for emergency response, a city-wide congestion view and an optional forecasting model.

The app has four role-based workspaces (public, traffic operator, emergency responder, admin) built with Next.js App Router, PostgreSQL, Drizzle, Better Auth and MapLibre.

## Features

- **Traffic monitoring** with TomTom flow data when a key is configured. Without a key the app uses a clearly labelled simulation.
- **Route planning** that ranks routes by predicted total time, including delay at each junction, and compares them with the shortest-distance route.
- **Incident workflow**: report, triage suggestion, dispatch, resolve, and an audit trail for every action.
- **Junction controls**: signal mode (adaptive, fixed, manual), online status and queue length.
- **Emergency routing**: hospitals, fire stations and police stations ranked by drive time, with contacts and GPS tracking.
- **Digital twin** (`/twin`): congestion estimates across 1,384 mapped OpenStreetMap traffic signals, with an hour scrubber and a rain scenario.
- **AI insights** (`/insights`): delay ranking, forecast with an uncertainty band, anomalies, incident clusters and model counterfactuals.
- **Optional copilot**: uses an OpenAI-compatible LLM when configured, otherwise answers from the current city state with a deterministic rule engine.
- **Admin**: user roles, audit log, junction and fleet control, model retraining.

## Stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16 (App Router, React 19, route handlers) |
| Language | TypeScript |
| Styling | Tailwind CSS v4 |
| Database | PostgreSQL with Drizzle ORM |
| Auth | Better Auth (email/password, roles, sessions) |
| Maps | MapLibre GL JS with OpenStreetMap raster tiles |
| Routing | OSRM public demo server; optional TomTom |
| Traffic | Optional TomTom Flow API, otherwise simulation |
| Geocoding | TomTom, then Nominatim |
| Facilities | OpenStreetMap Overpass with a local fallback list |
| City inventory | OpenStreetMap `highway=traffic_signals` (ODbL) |
| Models | GBDT regression, TF-IDF plus logistic regression, DBSCAN, implemented locally |

## Team and contributions

UrbanFlow was built by a four-person team. Lemuel led the project and wrote the majority of the codebase; the rest of the work was divided across the other three members.

| Member | Role | Main areas | Share of work |
| --- | --- | --- | --- |
| **Lemuel** | Project lead | Architecture, database schema and seeding, auth and roles, API routes, ML models, digital twin, TomTom/LLM integrations, Docker and deployment, review of all merged work | ~60% |
| **Prem** | Team member | Traffic operator and admin dashboards, junction controls, fleet management, user-access and audit screens | ~15% |
| **Nandini** | Team member | Public-facing side: route planning, live navigation, incident reporting, `/twin` and `/insights` front-end | ~15% |
| **Chiranth** | Team member | Emergency responder workspace, facility routing, analytics presentation, testing and documentation | ~10% |

Overall split: roughly **60%** to the project lead and **40%** shared across the other three members. The percentages are an indication of workload, not a claim of line counts; features overlap because everything was reviewed and integrated together.

## Run with Docker

```bash
docker compose up --build
```

This starts PostgreSQL and the app, creates the tables and seeds the demo accounts. Open http://localhost:3000.

```bash
docker compose up -d          # background
docker compose logs -f web    # app and seed logs
docker compose down           # stop, keep data
docker compose down -v        # stop and delete the database volume
```

The database is available at `postgresql://urbanflow:urbanflow@localhost:5432/urbanflow`. Override `POSTGRES_PORT`, `WEB_PORT` or `APP_URL` in `.env` if needed.

## Run locally

Requirements: Node.js 20 or newer, pnpm, and PostgreSQL.

No PostgreSQL installed? Start one inside the project instead:

```bash
corepack pnpm db:local    # PostgreSQL 17 on localhost:5432, data in .tmp/pgdata
```

Leave that running and use a second terminal for the app:

```bash
corepack enable
corepack pnpm install
cp .env.example .env.local
# set DATABASE_URL in .env.local
corepack pnpm dev
```

On Windows, `corepack enable` may fail with `EPERM` when Node.js is under `C:\Program Files`. Prefix commands with `corepack` instead (`corepack pnpm install`, `corepack pnpm dev`) — no admin rights needed.

The app creates tables and seeds accounts on startup. There is no migration step.

Production:

```bash
corepack pnpm build
corepack pnpm start
```

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. `DATABASE_URL_UNPOOLED` takes precedence. |
| `BETTER_AUTH_SECRET` | Production | Session signing secret. Development falls back to a fixed value. |
| `BETTER_AUTH_URL` | No | App base URL, default `http://localhost:3000`. |
| `TOMTOM_API_KEY` | No | Live traffic, TomTom routing and geocoding. |
| `LLM_API_KEY` | No | OpenAI-compatible key for the copilot. Set `LLM_BASE_URL` and `LLM_MODEL` too. |
| `ZAI_API_KEY` | No | Z.ai shortcut (`https://api.z.ai/api/paas/v4`, `glm-4-flash`). |
| `OPENAI_API_KEY` | No | OpenAI shortcut (`https://api.openai.com/v1`, `gpt-4o-mini`). |

## Accounts

The seed creates four accounts, all with the password `Demo@1234`:

| Role | Email | Home |
| --- | --- | --- |
| Admin | `admin@urbanflow.city` | `/admin` |
| Traffic operator | `operator@urbanflow.city` | `/traffic` |
| Emergency responder | `staff@urbanflow.city` | `/respond` |
| Public user | `citizen@urbanflow.city` | `/plan` |

New sign-ups at `/sign-up` receive the `public-user` role. An admin can promote them under User Access.

## Roles

| Role | Pages | Main actions |
| --- | --- | --- |
| `admin` | `/admin`, `/admin/users`, `/admin/audit`, `/insights`, `/twin` | User roles, audit log, junctions, fleet, model retraining |
| `traffic-operator` | `/traffic`, `/traffic/junctions`, `/insights`, `/twin` | Signal modes, junction status and queues |
| `service-staff` | `/respond`, `/respond/incidents`, `/insights`, `/twin` | Facility routing, dispatch and resolve incidents |
| `public-user` | `/plan`, `/plan/live`, `/twin` | Route planning, incident reporting, emergency contacts |

Server pages use `requireRole` from `lib/roles.ts`; API routes use `requireApiUser` from `lib/api.ts`.

## API

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Dependency status |
| `GET` | `/api/stats` | Public | City KPIs |
| `GET` | `/api/twin` | Public | Digital twin snapshot (`hour`, `rain`) |
| `GET` | `/api/ml/model` | Public | Model card and metrics |
| `GET` | `/api/ml/insights` | Public | Rankings, forecast, anomalies, hotspots |
| `GET` | `/api/ml/forecast` | Public | Junction forecast (`junctionId`, `hours`) |
| `POST` | `/api/ml/triage` | Public | Classify incident text |
| `POST` | `/api/ml/train` | Admin | Retrain models |
| `GET/POST` | `/api/ai/chat` | Public | Copilot status and answers |
| `GET/POST` | `/api/incidents` | Signed in (GET public) | List and report incidents |
| `GET/PATCH` | `/api/incidents/[id]` | Staff | Read, dispatch, resolve |
| `GET/PATCH` | `/api/junctions` | PATCH: admin, operator | Junction state |
| `GET/PATCH` | `/api/fleet` | PATCH: admin, staff | Fleet status |
| `GET` | `/api/routes/optimize` | Public | Best path vs shortest route |
| `GET` | `/api/routes/facility-routes` | Public | Facilities ranked by drive time |
| `GET` | `/api/facilities/nearby` | Public | Nearby facilities with contacts |
| `GET` | `/api/traffic/live` | Public | Current flow for a point |
| `GET/PATCH` | `/api/users` | Admin | List users and change roles |
| `GET` | `/api/audit` | Admin | Audit log |

## Data and limitations

- The seed contains demo user accounts plus junction and facility configuration only. Incidents and fleet records are empty until someone creates them in the app.
- Without `TOMTOM_API_KEY`, traffic flow is simulated and every screen labels it as simulated.
- The delay model trains on a documented synthetic dataset, not measured Bengaluru traffic. The model card states this. Replace `lib/ml/dataset.ts` to train on a real feed.
- OSRM uses the public demo server and is rate limited. TomTom or a self-hosted OSRM instance can be used instead.
- Nominatim and Overpass are public services with fair-use limits and require a descriptive User-Agent.
- The copilot rate limit and the model cache are per process. Use a shared store for multi-instance deployments.
- The digital twin reads a committed OpenStreetMap signal inventory, so it does not call Overpass at runtime.
- `/twin` is viewable without an account because it exposes public city data only.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the development server |
| `pnpm db:local` | Start a project-local PostgreSQL (no Docker or system install needed) |
| `pnpm build` | Production build |
| `pnpm start` | Run the production build |
| `pnpm build:signals` | Refresh the OSM signal inventory |
| `corepack pnpm exec tsc --noEmit` | Typecheck |
