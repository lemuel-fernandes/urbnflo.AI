import { NextResponse } from 'next/server'
import { discoverFacilities, VALID_KINDS } from '@/lib/facilities'
import { haversineKm } from '@/lib/services'
import { rankFacilitiesByDriveTime, type FacilityRouteEstimate } from '@/lib/traffic-model'
import type { FacilityKind, LatLon } from '@/lib/types'

/**
 * Staff endpoint: given the responder's position, return the DRIVE time and
 * distance to every nearest hospital / fire station / police station
 * (ranked by drive time, not straight line), including contact details.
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

  const { facilities } = await discoverFacilities(origin, effectiveKinds)
  const candidates = facilities
    .filter((f) => haversineKm(origin, f) <= 30)
    .sort((a, b) => haversineKm(origin, a) - haversineKm(origin, b))
    .slice(0, 12)
    .map((f) => ({
      id: f.id,
      kind: f.kind as string,
      name: f.name,
      lat: f.lat,
      lon: f.lon,
      phone: f.phone,
      address: f.address,
    }))

  const ranked = await rankFacilitiesByDriveTime(origin, candidates, 10)

  // Attach the contact details back onto the ranked results.
  const estimates: (FacilityRouteEstimate & { phone: string | null; address: string | null })[] = ranked.map((r) => ({
    ...r,
    phone: candidates.find((c) => c.id === r.facilityId)?.phone ?? null,
    address: candidates.find((c) => c.id === r.facilityId)?.address ?? null,
  }))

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
