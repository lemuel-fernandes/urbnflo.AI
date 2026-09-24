import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'

export { schema }

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
})

// All tables live in the default `public` schema. Pin it explicitly because
// hosted providers (Neon, Supabase) may inject other schemas into search_path.
pool.on('connect', (client) => {
  void client.query('SET search_path TO public')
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
