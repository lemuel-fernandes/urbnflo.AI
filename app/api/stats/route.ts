import { NextResponse } from 'next/server'
import { gte, sql } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { auditLog, incident, junction, vehicle } from '@/lib/db/schema'
import { fetchTrafficFlow, hasTomTom, simulatedTrafficFlow } from '@/lib/services'

export async function GET() {
  await ensureDatabase()

  const [incidentsRows, vehicleRows, junctionRows] = await Promise.all([
    db.select({ status: incident.status }).from(incident),
    db.select({ status: vehicle.status, type: vehicle.type, crew: vehicle.crew }).from(vehicle),
    db.select({ status: junction.status }).from(junction),
  ])

  const openIncidents = incidentsRows.filter((r) => r.status !== 'resolved').length
  const criticalIncidents = incidentsRows.filter((r) => r.status === 'dispatched').length

  const [{ count: audit24h }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(gte(auditLog.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)))

  const flow = hasTomTom() ? await fetchTrafficFlow({ lat: 12.9352, lon: 77.6412 }) : simulatedTrafficFlow()

  const fleet = {
    total: vehicleRows.length,
    available: vehicleRows.filter((v) => v.status === 'available').length,
    enRoute: vehicleRows.filter((v) => v.status === 'en-route').length,
    maintenance: vehicleRows.filter((v) => v.status === 'maintenance').length,
    ambulances: vehicleRows.filter((v) => v.type === 'ambulance').length,
    fireEngines: vehicleRows.filter((v) => v.type === 'fire-engine').length,
    patrol: vehicleRows.filter((v) => v.type === 'patrol').length,
    crewOnDuty: vehicleRows.filter((v) => v.status !== 'maintenance').reduce((sum, v) => sum + v.crew, 0),
  }

  return NextResponse.json(
    {
      traffic: {
        currentSpeedKph: flow?.currentSpeedKph ?? 28,
        freeFlowSpeedKph: flow?.freeFlowSpeedKph ?? 55,
        live: flow?.live ?? false,
        congestionPct: Math.max(0, Math.min(100, Math.round((1 - (flow?.currentSpeedKph ?? 28) / (flow?.freeFlowSpeedKph ?? 55)) * 100))),
      },
      incidents: {
        open: openIncidents,
        resolved: incidentsRows.filter((r) => r.status === 'resolved').length,
        critical: criticalIncidents,
      },
      fleet,
      junctions: {
        total: junctionRows.length,
        online: junctionRows.filter((j) => j.status === 'online').length,
        degraded: junctionRows.filter((j) => j.status === 'degraded').length,
        offline: junctionRows.filter((j) => j.status === 'offline').length,
      },
      audit24h,
      updatedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const dynamic = 'force-dynamic'
