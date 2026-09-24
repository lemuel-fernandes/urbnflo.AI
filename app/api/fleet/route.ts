import { NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { vehicle } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'
import { toVehicle } from '@/lib/serialize'
import type { VehicleRecord } from '@/lib/types'

export async function GET() {
  await ensureDatabase()
  const rows = await db.select().from(vehicle).orderBy(asc(vehicle.callsign))
  const vehicles: VehicleRecord[] = rows.map(toVehicle)
  const summary = {
    total: vehicles.length,
    available: vehicles.filter((v) => v.status === 'available').length,
    enRoute: vehicles.filter((v) => v.status === 'en-route').length,
    maintenance: vehicles.filter((v) => v.status === 'maintenance').length,
    ambulances: vehicles.filter((v) => v.type === 'ambulance').length,
    fireEngines: vehicles.filter((v) => v.type === 'fire-engine').length,
    patrol: vehicles.filter((v) => v.type === 'patrol').length,
    crewOnDuty: vehicles.filter((v) => v.status !== 'maintenance').reduce((sum, v) => sum + v.crew, 0),
  }
  return NextResponse.json({ vehicles, summary }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PATCH(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin', 'service-staff'])
  if (!user) return response

  const body = await request.json().catch(() => null) as { id?: string; status?: string } | null
  if (!body?.id) return NextResponse.json({ error: 'Vehicle id is required.' }, { status: 400 })
  if (!body.status || !['available', 'en-route', 'maintenance'].includes(body.status)) {
    return NextResponse.json({ error: 'Unknown vehicle status.' }, { status: 400 })
  }

  const [updated] = await db
    .update(vehicle)
    .set({ status: body.status, updatedAt: new Date() })
    .where(eq(vehicle.id, body.id))
    .returning()

  if (!updated) return NextResponse.json({ error: 'Vehicle not found.' }, { status: 404 })

  await writeAudit({ actor: user.name, actorRole: user.role, action: 'fleet.status', detail: `${updated.callsign} → ${updated.status}` })

  return NextResponse.json({ vehicle: toVehicle(updated) })
}
