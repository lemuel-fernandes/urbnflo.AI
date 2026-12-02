import { NextResponse } from 'next/server'
import { fetchTrafficFlow, hasTomTom, simulatedTrafficFlow } from '@/lib/services'
import { CITY_CENTER as CITY } from '@/lib/city-data'
import type { LiveTrafficResponse } from '@/lib/types'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const lat = Number(url.searchParams.get('lat') ?? CITY.lat) || CITY.lat
  const lon = Number(url.searchParams.get('lon') ?? CITY.lon) || CITY.lon

  // TomTom when configured, the documented simulation otherwise — including
  // when a live call fails, so the panel always has a usable sample.
  const flow = (hasTomTom() ? await fetchTrafficFlow({ lat, lon }) : null) ?? simulatedTrafficFlow()
  const payload: LiveTrafficResponse = {
    live: flow.live,
    source: flow.live ? 'tomtom' : 'simulated',
    updatedAt: new Date().toISOString(),
    metrics: {
      currentSpeedKph: flow.currentSpeedKph,
      freeFlowSpeedKph: flow.freeFlowSpeedKph,
      confidence: flow.confidence,
      roadClosure: flow.roadClosure,
    },
    city: CITY,
  }

  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
}
