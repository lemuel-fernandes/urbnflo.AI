import { NextResponse } from 'next/server'
import { cityFlowIndex, loadCityState } from '@/lib/city-state'
import { buildInsights } from '@/lib/ml/insights'
import { forecastJunction } from '@/lib/ml/predict'

/**
 * City-wide AI insights: risk ranking, anomalies, incident hotspots (DBSCAN),
 * model-driven recommendations and a 12-hour forecast for the worst junction.
 *
 * Read-only aggregate data — the same scope the public junction/incident
 * endpoints expose (no reporter identities are included).
 */
export async function GET() {
  const [state, flow] = await Promise.all([loadCityState(), cityFlowIndex()])
  const context = { incidents: state.incidents, liveFlowIndex: flow.index }
  const insights = buildInsights(
    state.junctions,
    state.incidents.map((incident) => ({ ...incident, title: incident.title })),
    context,
    state.source,
  )

  const worst = state.junctions.find((junction) => junction.id === insights.rankings[0]?.junctionId)
  const forecast = worst ? forecastJunction(worst, context, 12) : null

  return NextResponse.json(
    {
      ...insights,
      forecast: forecast
        ? {
            junctionId: forecast.junctionId,
            junctionName: forecast.name,
            narrative: forecast.narrative,
            points: forecast.points,
          }
        : null,
      traffic: {
        speedKph: flow.speedKph,
        freeFlowKph: flow.freeFlowKph,
        live: flow.live,
        source: flow.source,
      },
      fleet: state.fleet,
      warning: state.warning,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
