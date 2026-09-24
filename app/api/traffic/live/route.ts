import { NextResponse } from 'next/server'
import { fetchTrafficFlow, hasTomTom, simulatedTrafficFlow } from '@/lib/services'
import type { LiveTrafficResponse } from '@/lib/types'

const CITY_CENTER = { lat: 12.9352, lon: 77.6412 }

export async function GET(request: Request) {
  const url = new URL(request.url)
  const lat = Number(url.searchParams.get('lat') ?? CITY_CENTER.lat) || CITY_CENTER.lat
  const lon = Number(url.searchParams.get('lon') ?? CITY_CENTER.lon) || CITY_CENTER.lon

  const flow = hasTomTom() ? await fetchTrafficFlow({ lat, lon }) : simulatedTrafficFlow()
  const payload: LiveTrafficResponse = {
    live: flow?.live ?? false,
    source: flow?.live ? 'tomtom' : 'simulated',
    updatedAt: new Date().toISOString(),
    metrics: {
      currentSpeedKph: flow?.currentSpeedKph ?? 28,
      freeFlowSpeedKph: flow?.freeFlowSpeedKph ?? 55,
      confidence: flow?.confidence ?? 0.7,
      roadClosure: flow?.roadClosure ?? false,
    },
    city: CITY_CENTER,
  }

  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
}
