import { NextResponse } from 'next/server'
import { db, ensureDatabase } from '@/lib/db'
import { facility } from '@/lib/db/schema'
import { toFacility } from '@/lib/serialize'
import { haversineKm } from '@/lib/services'
import { rankFacilitiesByDriveTime, type FacilityRouteEstimate } from '@/lib/traffic-model'
import type { FacilityKind, LatLon } from '@/lib/types'

const VALID_KINDS: FacilityKind[] = ['hospital', 'fire-station', 'police-station']

/**
 * Staff endpoint: given the responder's position, return the DRIVE time and
 * distance to every nearest hospital / fire station / police station
 * (ranked by drive time, not straight line).
 */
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

  await ensureDatabase()
  const rows = await db.select().from(facility)
  const candidates = rows
    .filter((row) => effectiveKinds.includes(row.kind as FacilityKind))
    .map((row) => {
      const f = toFacility(row)
      return { id: f.id, kind: f.kind as string, name: f.name, lat: f.lat, lon: f.lon }
    })
    .filter((f) => haversineKm(origin, f) <= 30)
    .slice(0, 10)

  const estimates: FacilityRouteEstimate[] = await rankFacilitiesByDriveTime(origin, candidates, 8)

  return NextResponse.json(
    {
      origin,
      filters: effectiveKinds,
      results: estimates,
      updatedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const maxDuration = 45
