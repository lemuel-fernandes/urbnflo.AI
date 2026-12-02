import { NextResponse } from 'next/server'
import { gte, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { auditLog } from '@/lib/db/schema'
import { cityFlowIndex, loadCityState } from '@/lib/city-state'

/**
 * City-wide KPIs for the command-center headers.
 *
 * Every number comes from the live city state: PostgreSQL when reachable, the
 * shipped catalog otherwise (with `source` + `warning` telling the UI which).
 * The flow feed is TomTom when keyed and a documented simulation when not.
 */
export async function GET() {
  const [state, flow] = await Promise.all([loadCityState(), cityFlowIndex()])

  let audit24h = 0
  try {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(gte(auditLog.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)))
    audit24h = count
  } catch {
    // Audit log lives only in PostgreSQL — the KPI panel shows 0 in demo mode.
    audit24h = 0
  }

  const congestionPct =
    flow.index != null ? Math.max(0, Math.min(100, Math.round(flow.index * 100))) : 0

  return NextResponse.json(
    {
      traffic: {
        currentSpeedKph: flow.speedKph ?? 0,
        freeFlowSpeedKph: flow.freeFlowKph ?? 0,
        live: flow.live,
        source: flow.source,
        congestionPct,
      },
      incidents: {
        open: state.incidents.filter((incident) => incident.status !== 'resolved').length,
        resolved: state.incidents.filter((incident) => incident.status === 'resolved').length,
        critical: state.incidents.filter((incident) => incident.status === 'dispatched').length,
      },
      fleet: state.fleet,
      junctions: {
        total: state.junctions.length,
        online: state.junctions.filter((junction) => junction.status === 'online').length,
        degraded: state.junctions.filter((junction) => junction.status === 'degraded').length,
        offline: state.junctions.filter((junction) => junction.status === 'offline').length,
      },
      audit24h,
      source: state.source,
      warning: state.warning,
      updatedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const dynamic = 'force-dynamic'
