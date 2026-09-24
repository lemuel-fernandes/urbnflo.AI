import { sql } from 'drizzle-orm'
import { hashPassword } from 'better-auth/crypto'
import { db, ensureDatabase, pool } from './index'
import { facility, incident, junction, user, vehicle } from './schema'

export const DEMO_PASSWORD = 'Demo@1234'

const DEMO_STAFF = [
  { email: 'admin@urbanflow.city', name: 'City Admin', role: 'admin' },
  { email: 'operator@urbanflow.city', name: 'Traffic Operator', role: 'traffic-operator' },
  { email: 'staff@urbanflow.city', name: 'Emergency Responder', role: 'service-staff' },
  { email: 'citizen@urbanflow.city', name: 'Public Citizen', role: 'public-user' },
]

const INCIDENTS = [
  { id: 'inc-silk-01', title: 'Multi-vehicle collision', description: 'Two cars and a bus involved, right lane blocked.', kind: 'collision', severity: 'high', status: 'dispatched', lat: 12.9177, lon: 77.6245, address: 'Silk Board Junction' },
  { id: 'inc-orrr-02', title: 'Vehicle breakdown', description: 'Truck stalled on the service road, heavy queue building.', kind: 'breakdown', severity: 'medium', status: 'reported', lat: 12.9352, lon: 77.7011, address: 'Marathahalli Bridge' },
  { id: 'inc-krg-03', title: 'Flooding reported', description: 'Water logging after rain, buses diverted.', kind: 'flood', severity: 'high', status: 'reported', lat: 12.9420, lon: 77.6170, address: 'Koramangala 80 Feet Road' },
  { id: 'inc-mg-04', title: 'Signal outage', description: 'Junction signal dark, traffic constable on site.', kind: 'signal', severity: 'low', status: 'resolved', lat: 12.9753, lon: 77.6066, address: 'MG Road / Anil Kumble Circle' },
]

const JUNCTIONS = [
  { id: 'jxn-silk', name: 'Silk Board Junction', lat: 12.9177, lon: 77.6245, mode: 'adaptive', status: 'online', queueMeters: 420 },
  { id: 'jxn-marath', name: 'Marathahalli Junction', lat: 12.9592, lon: 77.7011, mode: 'fixed', status: 'online', queueMeters: 260 },
  { id: 'jxn-hebbal', name: 'Hebbal Flyover Loop', lat: 13.0358, lon: 77.5970, mode: 'adaptive', status: 'degraded', queueMeters: 510 },
  { id: 'jxn-krg', name: 'Koramangala Sony Signal', lat: 12.9420, lon: 77.6170, mode: 'adaptive', status: 'online', queueMeters: 180 },
  { id: 'jxn-mekhri', name: 'Mekhri Circle', lat: 13.0100, lon: 77.5810, mode: 'manual', status: 'online', queueMeters: 310 },
  { id: 'jxn-krpuram', name: 'KR Puram Cable Bridge', lat: 13.0055, lon: 77.6782, mode: 'adaptive', status: 'offline', queueMeters: 0 },
]

const VEHICLES = [
  { id: 'veh-01', callsign: 'AMB-101', type: 'ambulance', status: 'available', homeStation: 'Central', lat: 12.9600, lon: 77.6100, crew: 3, odometerKm: 84210 },
  { id: 'veh-02', callsign: 'AMB-102', type: 'ambulance', status: 'en-route', homeStation: 'Central', lat: 12.9230, lon: 77.6260, crew: 2, odometerKm: 62150 },
  { id: 'veh-03', callsign: 'FIRE-201', type: 'fire-engine', status: 'available', homeStation: 'Ulsoor', lat: 12.9820, lon: 77.6230, crew: 6, odometerKm: 45980 },
  { id: 'veh-04', callsign: 'FIRE-202', type: 'fire-engine', status: 'maintenance', homeStation: 'Ulsoor', lat: 12.9822, lon: 77.6232, crew: 0, odometerKm: 128400 },
  { id: 'veh-05', callsign: 'PATROL-301', type: 'patrol', status: 'en-route', homeStation: 'South', lat: 12.9100, lon: 77.6400, crew: 2, odometerKm: 30450 },
  { id: 'veh-06', callsign: 'PATROL-302', type: 'patrol', status: 'available', homeStation: 'East', lat: 12.9700, lon: 77.7100, crew: 2, odometerKm: 52220 },
]

const FACILITIES = [
  { id: 'fac-hos-1', name: 'Manipal Hospital, Old Airport Road', kind: 'hospital', lat: 12.9580, lon: 77.6490, phone: '080 2502 4444', address: '98 Hal Airport Rd, Kodihalli' },
  { id: 'fac-hos-2', name: 'St. John’s Medical College Hospital', kind: 'hospital', lat: 12.9300, lon: 77.6200, phone: '080 2206 5000', address: 'Sarjapur Road, Koramangala' },
  { id: 'fac-hos-3', name: 'Fortis Hospital, Bannerghatta', kind: 'hospital', lat: 12.9080, lon: 77.5980, phone: '080 6621 4444', address: 'Bannerghatta Main Rd' },
  { id: 'fac-fire-1', name: 'Fire Station — Ulsoor', kind: 'fire-station', lat: 12.9820, lon: 77.6230, phone: '101', address: 'Ulsoor Lake Rd' },
  { id: 'fac-fire-2', name: 'Fire Station — Koramangala', kind: 'fire-station', lat: 12.9350, lon: 77.6130, phone: '101', address: '7th Block, Koramangala' },
  { id: 'fac-pol-1', name: 'Koramangala Police Station', kind: 'police-station', lat: 12.9345, lon: 77.6210, phone: '100', address: '80 Feet Rd, 6th Block' },
  { id: 'fac-pol-2', name: 'Indiranagar Police Station', kind: 'police-station', lat: 12.9720, lon: 77.6400, phone: '100', address: '80 Feet Rd, Indiranagar' },
]

async function seedUsers() {
  const passwordHash = await hashPassword(DEMO_PASSWORD)
  for (const staff of DEMO_STAFF) {
    await db
      .insert(user)
      .values({ id: crypto.randomUUID(), name: staff.name, email: staff.email, role: staff.role, emailVerified: true })
      .onConflictDoNothing({ target: user.email })
    // Keep exactly one credential account per demo user, with the demo password.
    await pool.query(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password")
         SELECT $1, $2, 'credential', u."id", $3 FROM "user" u
         WHERE u."email" = $4
           AND NOT EXISTS (
             SELECT 1 FROM "account" a
             WHERE a."userId" = u."id" AND a."providerId" = 'credential'
           )
         ON CONFLICT DO NOTHING`,
      [crypto.randomUUID(), crypto.randomUUID(), passwordHash, staff.email],
    )
    await pool.query(
      `UPDATE "account" SET "password" = $1
         WHERE "providerId" = 'credential'
           AND "userId" = (SELECT "id" FROM "user" WHERE "email" = $2)
           AND ("password" IS NULL OR "password" <> $1)`,
      [passwordHash, staff.email],
    )
  }
}

let seedPromise: Promise<void> | null = null

/** Runs once per process: creates tables, then inserts demo data if missing. */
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

  const [{ count: incidentCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(incident)
  if (incidentCount === 0) {
    await db.insert(incident).values(INCIDENTS.map((i) => ({ ...i, reportedByName: 'Control room feed' }))).onConflictDoNothing()
  }

  const [{ count: junctionCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(junction)
  if (junctionCount === 0) await db.insert(junction).values(JUNCTIONS).onConflictDoNothing()

  const [{ count: vehicleCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(vehicle)
  if (vehicleCount === 0) await db.insert(vehicle).values(VEHICLES).onConflictDoNothing()

  const [{ count: facilityCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(facility)
  if (facilityCount === 0) await db.insert(facility).values(FACILITIES).onConflictDoNothing()
}
