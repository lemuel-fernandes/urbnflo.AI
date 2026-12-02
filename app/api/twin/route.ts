import { NextResponse } from 'next/server'
import { buildCityTwin } from '@/lib/twin/city-twin'

/**
 * Bengaluru digital twin snapshot.
 *
 * GET /api/twin?hour=18&rain=0
 *   hour — 0..23 (default: current local hour)
 *   rain — 0..1 monsoon intensity (default 0)
 *
 * Returns every occupied 0.01° cell with its model-derived congestion
 * probability, plus distinct hotspots and the 12 instrumented junctions.
 * Public read-only city data; no user data is included.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawHour = searchParams.get('hour')
  const rawRain = searchParams.get('rain')

  const parsedHour = rawHour == null || rawHour === '' ? undefined : Number(rawHour)
  const hour =
    parsedHour != null && Number.isFinite(parsedHour)
      ? Math.max(0, Math.min(23, Math.round(parsedHour)))
      : undefined
  const parsedRain = rawRain == null || rawRain === '' ? 0 : Number(rawRain)
  const rainIntensity = Number.isFinite(parsedRain) ? Math.max(0, Math.min(1, parsedRain)) : 0

  try {
    const snapshot = await buildCityTwin({ hour, rainIntensity })
    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    return NextResponse.json(
      { error: `The digital twin could not build a snapshot (${detail}).` },
      { status: 503 },
    )
  }
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
