import { sql } from 'drizzle-orm'
import { hashPassword } from 'better-auth/crypto'
import { db, ensureDatabase, pool } from './index'
import { facility, junction, user } from './schema'
// Only static configuration is seeded. Incidents, vehicles and signal state are
// operational records and are never invented on boot.
import { FACILITIES, JUNCTIONS } from '@/lib/city-data'

export const DEMO_PASSWORD = 'Demo@1234'

const DEMO_STAFF = [
  { email: 'admin@urbanflow.city', name: 'City Admin', role: 'admin' },
  { email: 'operator@urbanflow.city', name: 'Traffic Operator', role: 'traffic-operator' },
  { email: 'staff@urbanflow.city', name: 'Emergency Responder', role: 'service-staff' },
  { email: 'citizen@urbanflow.city', name: 'Public Citizen', role: 'public-user' },
]


async function seedUsers() {
  const passwordHash = await hashPassword(DEMO_PASSWORD)
  for (const staff of DEMO_STAFF) {
    await db
      .insert(user)
      .values({ id: crypto.randomUUID(), name: staff.name, email: staff.email, role: staff.role, emailVerified: true })
      .onConflictDoNothing({ target: user.email })
    // Demo accounts are part of the public docs, so keep their role and
    // verification state matching CREDENTIALS.md even if a previous boot (or a
    // self sign-up with the same address) left them different. Other users are
    // never touched.
    await pool.query(
      `UPDATE "user" SET "name" = $1, "role" = $2, "emailVerified" = true WHERE "email" = $3`,
      [staff.name, staff.role, staff.email],
    )
    // Keep exactly one credential account per demo user, with the demo password.
    // Better Auth requires account.accountId === user.id for credential accounts.
    await pool.query(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password")
         SELECT $1, u."id", 'credential', u."id", $2 FROM "user" u
         WHERE u."email" = $3
           AND NOT EXISTS (
             SELECT 1 FROM "account" a
             WHERE a."userId" = u."id" AND a."providerId" = 'credential'
           )
         ON CONFLICT DO NOTHING`,
      [crypto.randomUUID(), passwordHash, staff.email],
    )
    await pool.query(
      `UPDATE "account" SET "password" = $1
         WHERE "providerId" = 'credential'
           AND "userId" = (SELECT "id" FROM "user" WHERE "email" = $2)
           AND ("password" IS NULL OR "password" <> $1)`,
      [passwordHash, staff.email],
    )
  }
  // Repair any credential accounts whose accountId doesn't match the user id
  // (older seeds used a random UUID, which Better Auth treats as "user not found").
  await pool.query(
    `UPDATE "account" SET "accountId" = "userId"
       WHERE "providerId" = 'credential' AND "accountId" <> "userId"`,
  )
  // Clear sessions signed with an older secret/password so they cannot linger
  // after a credential repair. Users simply sign in again.
  await pool.query(
    `DELETE FROM "session" WHERE "expiresAt" < now()`,
  )
}

let seedPromise: Promise<void> | null = null

/** Runs once per process: creates tables, then inserts configuration and demo accounts if missing. */
export function seed(): Promise<void> {
  seedPromise ??= (async () => {
    await ensureDatabase()
    await seedIfEmpty()
  })().catch((error) => {
    seedPromise = null
    throw error
  })
  return seedPromise
}

export async function seedIfEmpty() {
  await seedUsers()

  const [{ count: junctionCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(junction)
  if (junctionCount === 0) await db.insert(junction).values(JUNCTIONS).onConflictDoNothing()

  const [{ count: facilityCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(facility)
  if (facilityCount === 0) await db.insert(facility).values(FACILITIES).onConflictDoNothing()
}
