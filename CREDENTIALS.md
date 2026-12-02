# Demo login credentials

All demo accounts use the password `Demo@1234`.

The app creates the tables and seeds these accounts during startup, before it
accepts requests. No manual setup is needed.

| Role | Email | Password | Lands on |
| --- | --- | --- | --- |
| Admin | `admin@urbanflow.city` | `Demo@1234` | `/admin` |
| Traffic Operator | `operator@urbanflow.city` | `Demo@1234` | `/traffic` |
| Emergency Responder | `staff@urbanflow.city` | `Demo@1234` | `/respond` |
| Public Citizen | `citizen@urbanflow.city` | `Demo@1234` | `/plan` |

## Sign in

1. Run `docker compose up --build`, or `pnpm dev` with a reachable PostgreSQL.
2. Open http://localhost:3000. It redirects to `/sign-in`.
3. Use any row above; you are sent to that role's workspace.

New sign-ups at `/sign-up` always receive the `public-user` role. An admin can
promote them under Admin > User Access.

## Other workspaces

- `/twin` is public. It shows the city-wide congestion heatmap, hour playback
  and hotspots over the OpenStreetMap signal inventory.
- `/insights` is for admin, traffic operator and emergency responder accounts.
  It contains the forecast, risk ranking, model card and triage playground.
  Only admins see the retrain button.
- Every dashboard has an SOS bar (100, 101, 108, 112), emergency contacts and
  incident reporting.

## How seeding works

- `instrumentation.ts` calls `lib/db/seed.ts` during server startup.
- `lib/db/index.ts` creates the tables if they do not exist.
- Demo users are inserted if missing. Their role, name and verification state
  are kept in sync with the table above, and their password is reset to
  `Demo@1234`, so these accounts always work.
- Other users and application data are left alone.

## Troubleshooting

1. Check the containers: `docker compose ps`. Both `urbanflow-db` and
   `urbanflow-web` should be running.
2. Read the app log: `docker compose logs web`. A successful boot prints
   `[urbanflow] database ready`.
3. If the database was created by an older build, reset it:
   `docker compose down -v && docker compose up --build`. This deletes saved
   data and reseeds the demo accounts.
4. Running on the host? `docker compose up -d db`, then make sure `.env.local`
   contains
   `DATABASE_URL=postgresql://urbanflow:urbanflow@localhost:5432/urbanflow`.
5. Too many failed attempts return HTTP 429. Wait a minute and retry.

Passwords are intentionally public for the demo. Set a real
`BETTER_AUTH_SECRET` and remove or change these accounts before a production
deployment.
