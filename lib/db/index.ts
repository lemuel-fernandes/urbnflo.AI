import { connect } from 'node:net'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'

export { schema }

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
  // Fail fast so AI/demo endpoints can fall back instead of hanging forever
  // when the database host is unreachable.
  connectionTimeoutMillis: 8000,
  // All tables live in the default `public` schema. Pin it at connection time
  // because hosted providers (Neon, Supabase) may inject other schemas into
  // search_path. Passing it as a libpq option avoids running an extra query on
  // every connect, which pg deprecates when issued from the connect callback.
  // Pin the timezone too: the DDL uses `timestamp` (no tz) with `now()`
  // defaults, so a server with a local timezone would store a different wall
  // clock than the UTC `Date` values written by the app.
  options: '-c search_path=public -c timezone=UTC',
})

// pg emits 'error' on idle clients when a connection drops or the host is
// unreachable. Without a listener Node treats that as an unhandled 'error'
// event and crashes the request, which would defeat degraded mode. Log and
// keep serving; queries still fail and callers fall back as documented.
pool.on('error', (error) => {
  console.warn('[urbanflow] database pool error:', error.message)
})

const DDL = `
  CREATE TABLE IF NOT EXISTS public."user" (
    "id" text PRIMARY KEY,
    "name" text NOT NULL,
    "email" text NOT NULL UNIQUE,
    "emailVerified" boolean NOT NULL DEFAULT false,
    "image" text,
    "role" text NOT NULL DEFAULT 'public-user',
    "banned" boolean NOT NULL DEFAULT false,
    "banReason" text,
    "banExpires" timestamp,
    "createdAt" timestamp NOT NULL DEFAULT now(),
    "updatedAt" timestamp NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS public."session" (
    "id" text PRIMARY KEY,
    "expiresAt" timestamp NOT NULL,
    "token" text NOT NULL UNIQUE,
    "createdAt" timestamp NOT NULL DEFAULT now(),
    "updatedAt" timestamp NOT NULL DEFAULT now(),
    "ipAddress" text,
    "userAgent" text,
    "userId" text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public."account" (
    "id" text PRIMARY KEY,
    "accountId" text NOT NULL,
    "providerId" text NOT NULL,
    "userId" text NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamp,
    "refreshTokenExpiresAt" timestamp,
    "scope" text,
    "password" text,
    "createdAt" timestamp NOT NULL DEFAULT now(),
    "updatedAt" timestamp NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS public."verification" (
    "id" text PRIMARY KEY,
    "identifier" text NOT NULL,
    "value" text NOT NULL,
    "expiresAt" timestamp NOT NULL,
    "createdAt" timestamp DEFAULT now(),
    "updatedAt" timestamp DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS public."incidents" (
    "id" text PRIMARY KEY,
    "title" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "kind" text NOT NULL DEFAULT 'other',
    "severity" text NOT NULL DEFAULT 'medium',
    "status" text NOT NULL DEFAULT 'reported',
    "lat" double precision NOT NULL,
    "lon" double precision NOT NULL,
    "address" text,
    "reported_by" text,
    "reported_by_name" text,
    "assignee" text,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS "incidents_status_idx" ON public."incidents" ("status");
  CREATE TABLE IF NOT EXISTS public."junctions" (
    "id" text PRIMARY KEY,
    "name" text NOT NULL,
    "lat" double precision NOT NULL,
    "lon" double precision NOT NULL,
    "mode" text NOT NULL DEFAULT 'adaptive',
    "status" text NOT NULL DEFAULT 'online',
    "queue_meters" integer NOT NULL DEFAULT 0,
    "updated_at" timestamp NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS public."vehicles" (
    "id" text PRIMARY KEY,
    "callsign" text NOT NULL UNIQUE,
    "type" text NOT NULL DEFAULT 'ambulance',
    "status" text NOT NULL DEFAULT 'available',
    "home_station" text NOT NULL DEFAULT 'Central',
    "lat" double precision,
    "lon" double precision,
    "crew" integer NOT NULL DEFAULT 2,
    "odometer_km" integer NOT NULL DEFAULT 0,
    "updated_at" timestamp NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS public."audit_log" (
    "id" text PRIMARY KEY,
    "actor" text NOT NULL,
    "actor_role" text,
    "action" text NOT NULL,
    "detail" text NOT NULL DEFAULT '',
    "created_at" timestamp NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS "audit_created_idx" ON public."audit_log" ("created_at");
  CREATE TABLE IF NOT EXISTS public."facilities" (
    "id" text PRIMARY KEY,
    "name" text NOT NULL,
    "kind" text NOT NULL,
    "lat" double precision NOT NULL,
    "lon" double precision NOT NULL,
    "phone" text,
    "address" text
  );
`

let readyPromise: Promise<void> | null = null

let reachability: { at: number; up: boolean } | null = null

/**
 * Cached liveness probe. Auth session lookups are skipped while the database is
 * unreachable. It uses a TCP connect rather than a SQL query on purpose: pg
 * rejects with an AggregateError, and Next's server-component error inspector
 * throws while formatting that error even though the caller catches it. A raw
 * socket keeps degraded mode (public pages, ML, catalog data) serving instead
 * of turning every render into a 500.
 */
export async function isDatabaseReachable(): Promise<boolean> {
  const ttl = reachability?.up ? 30_000 : 2_000
  if (reachability && Date.now() - reachability.at < ttl) return reachability.up

  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!url) return false

  const up = await new Promise<boolean>((resolve) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      resolve(true) // Unparseable URL: let pg report the real configuration error.
      return
    }
    const socket = connect({
      host: parsed.hostname,
      port: Number(parsed.port || 5432),
      timeout: 1_500,
    })
    const done = (result: boolean) => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })

  reachability = { at: Date.now(), up }
  return up
}

/** Marks the database down so the next session lookup re-probes immediately. */
export function markDatabaseUnreachable(): void {
  reachability = { at: Date.now(), up: false }
}

/** Creates every table once per process; safe to await from any entrypoint. */
export function ensureDatabase(): Promise<void> {
  readyPromise ??= pool
    .query(DDL)
    .then(() => undefined)
    .catch((error) => {
      readyPromise = null
      throw error
    })
  return readyPromise
}

export const db = drizzle(pool, { schema })

export type Db = typeof db
