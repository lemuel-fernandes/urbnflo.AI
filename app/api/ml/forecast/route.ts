import { NextResponse } from 'next/server'
import { cityFlowIndex, loadCityState } from '@/lib/city-state'
import { forecastJunction, predictJunctionDelay, type JunctionSnapshot } from '@/lib/ml/predict'
import { getMl } from '@/lib/ml/registry'

/**
 * 24-hour junction delay forecast from the trained GBDT model.
 *
 * GET /api/ml/forecast?junctionId=jxn-silk&hours=24
 * Falls back to the worst junction when no id is given, and to the built-in
 * demo catalog when PostgreSQL is unavailable.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const hours = Math.min(48, Math.max(6, Number(searchParams.get('hours') ?? 24) || 24))
  const requestedId = searchParams.get('junctionId')

  const [state, flow] = await Promise.all([loadCityState(), cityFlowIndex()])
  if (state.junctions.length === 0) {
    return NextResponse.json({ error: 'No junctions available to forecast.' }, { status: 404 })
  }

  const context = { incidents: state.incidents, liveFlowIndex: flow.index }
  const withPredictions = state.junctions.map((junction: JunctionSnapshot) => ({
    junction,
    prediction: predictJunctionDelay(junction, context),
  }))
  const selected =
    withPredictions.find((entry) => entry.junction.id === requestedId) ??
    withPredictions.slice().sort((a, b) => b.prediction.delaySeconds - a.prediction.delaySeconds)[0]

  const forecast = forecastJunction(selected.junction, context, hours)
  const bundle = getMl()

  return NextResponse.json(
    {
      ...forecast,
      junction: {
        id: selected.junction.id,
        name: selected.junction.name,
        lat: selected.junction.lat,
        lon: selected.junction.lon,
        mode: selected.junction.mode,
        status: selected.junction.status,
        queueMeters: selected.junction.queueMeters,
      },
      now: selected.prediction,
      options: withPredictions
        .slice()
        .sort((a, b) => b.prediction.delaySeconds - a.prediction.delaySeconds)
        .map((entry) => ({
          id: entry.junction.id,
          name: entry.junction.name,
          delayMinutes: entry.prediction.delayMinutes,
        })),
      model: {
        algorithm: bundle.delay.algorithm,
        testMae: bundle.evaluation.test.mae,
        testR2: bundle.evaluation.test.r2,
        residualSeconds: bundle.residualSeconds,
        trainedAt: bundle.delay.trainedAt,
      },
      traffic: {
        liveFlowIndex: flow.index,
        live: flow.live,
        source: flow.source,
        speedKph: flow.speedKph,
        freeFlowKph: flow.freeFlowKph,
      },
      dataSource: state.source,
      warning: state.warning,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
