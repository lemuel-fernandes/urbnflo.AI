import { NextResponse } from 'next/server'
import { discoverFacilities, VALID_KINDS } from '@/lib/facilities'
import { haversineKm } from '@/lib/services'
import type { FacilityKind, LatLon, NearbyFacility, NearbyResponse } from '@/lib/types'

const BEARINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const

function bearingFor(from: LatLon, to: LatLon): (typeof BEARINGS)[number] {
  const dLon = ((to.lon - from.lon) * Math.PI) / 180
  const lat1 = (from.lat * Math.PI) / 180
  const lat2 = (to.lat * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  const index = Math.round((((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) / 45) % 8
  return BEARINGS[index]
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const lat = Number(url.searchParams.get('lat'))
  const lon = Number(url.searchParams.get('lon'))
  const kinds = (url.searchParams.get('kinds') ?? 'hospital,fire-station,police-station')
    .split(',')
    .map((k) => k.trim())
    .filter((k): k is FacilityKind => VALID_KINDS.includes(k as FacilityKind))

  const origin: LatLon =
    Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)
      ? { lat, lon }
      : { lat: 12.9352, lon: 77.6412 }

  const effectiveKinds = kinds.length > 0 ? kinds : [...VALID_KINDS]

  // Live OSM facilities + curated DB fallback, merged and de-duplicated by name.
  const { facilities: merged, live, osmCount } = await discoverFacilities(origin, effectiveKinds)

  const results: NearbyFacility[] = merged
    .map((f) => ({
      facility: f as NearbyFacility['facility'],
      distanceKm: Number(haversineKm(origin, f).toFixed(2)),
      bearing: bearingFor(origin, f),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 20)

  const payload: NearbyResponse & { osmCount: number } = {
    origin,
    filters: kinds,
    results,
    live,
    osmCount,
  }
  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } })
}

export const runtime = 'nodejs'
export const maxDuration = 30
