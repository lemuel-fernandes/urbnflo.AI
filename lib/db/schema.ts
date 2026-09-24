import { boolean, doublePrecision, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * All tables are declared unqualified. The connection sets `search_path` to
 * `auth, public` (see lib/db/index.ts), so better-auth tables land in the
 * `auth` schema when the role is allowed to create it, and in `public`
 * otherwise. Application tables follow whichever schema is active, keeping
 * every query consistent without hard-coding a schema name.
 */

// --- Better Auth tables -----------------------------------------------------

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull().default(false),
  image: text('image'),
  role: text('role').notNull().default('public-user'),
  banned: boolean('banned').notNull().default(false),
  banReason: text('banReason'),
  banExpires: timestamp('banExpires'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expiresAt').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  userId: text('userId').notNull(),
})

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('accountId').notNull(),
  providerId: text('providerId').notNull(),
  userId: text('userId').notNull(),
  accessToken: text('accessToken'),
  refreshToken: text('refreshToken'),
  idToken: text('idToken'),
  accessTokenExpiresAt: timestamp('accessTokenExpiresAt'),
  refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expiresAt').notNull(),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
})

// --- Application tables -----------------------------------------------------

export const incident = pgTable(
  'incidents',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    kind: text('kind').notNull().default('other'),
    severity: text('severity').notNull().default('medium'),
    status: text('status').notNull().default('reported'),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    address: text('address'),
    reportedBy: text('reported_by'),
    reportedByName: text('reported_by_name'),
    assignee: text('assignee'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('incidents_status_idx').on(t.status)],
)

export const junction = pgTable('junctions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lon: doublePrecision('lon').notNull(),
  mode: text('mode').notNull().default('adaptive'),
  status: text('status').notNull().default('online'),
  queueMeters: integer('queue_meters').notNull().default(0),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const vehicle = pgTable('vehicles', {
  id: text('id').primaryKey(),
  callsign: text('callsign').notNull().unique(),
  type: text('type').notNull().default('ambulance'),
  status: text('status').notNull().default('available'),
  homeStation: text('home_station').notNull().default('Central'),
  lat: doublePrecision('lat'),
  lon: doublePrecision('lon'),
  crew: integer('crew').notNull().default(2),
  odometerKm: integer('odometer_km').notNull().default(0),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actor: text('actor').notNull(),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    detail: text('detail').notNull().default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt)],
)

export const facility = pgTable('facilities', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  lat: doublePrecision('lat').notNull(),
  lon: doublePrecision('lon').notNull(),
  phone: text('phone'),
  address: text('address'),
})
