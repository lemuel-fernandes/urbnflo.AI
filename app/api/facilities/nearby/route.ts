import { NextResponse } from 'next/server'
import { db, ensureDatabase } from '@/lib/db'
import { facility } from '@/lib/db/schema'
import { toFacility } from '@/lib/serialize'
import { haversineKm } from '@/lib/services'
import type { FacilityKind, LatLon, NearbyFacility, NearbyResponse } from '@/lib/types'

const BEARINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const
const VALID_KINDS: FacilityKind[] = ['hospital', 'fire-station', 'police-station']

/** Overpass tag mapping for each facility kind. */
const OVERPASS_TAGS: Record<FacilityKind, string[]> = {
  hospital: ['amenity=hospital', 'amenity=clinic', 'healthcare=hospital'],
  'fire-station': ['amenity=fire_station'],
  'police-station': ['amenity=police'],
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

type OsmFacility = {
  id: string
  name: string
  kind: FacilityKind
  lat: number
  lon: number
  phone: string | null
  address: string | null
}

function bearingFor(from: LatLon, to: LatLon): (typeof BEARINGS)[number] {
  const dLon = ((to.lon - from.lon) * Math.PI) / 180
  const lat1 = (from.lat * Math.PI) / 180
  const lat2 = (to.lat * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  const index = Math.round((((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) / 45) % 8
  return BEARINGS[index]
}

/** Query OpenStreetMap via Overpass for emergency facilities near a point. */
async function fetchOsmFacilities(origin: LatLon, kinds: FacilityKind[], radiusKm = 12): Promise<OsmFacility[]> {
  const radiusM = Math.round(radiusKm * 1000)
  const tests = kinds.flatMap((kind) => OVERPASS_TAGS[kind].map((tag) => `node(${tag})(around:${radiusM},${origin.lat},${origin.lon});`))
  const query = `[out:json][timeout:20];(${tests.join('')});out body 60;`

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) continue
      const data = (await response.json()) as {
        elements?: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[]
      }
      const facilities: OsmFacility[] = []
      for (const el of data.elements ?? []) {
        const tags = el.tags ?? {}
        const lat = el.lat ?? el.center?.lat
        const lon = el.lon ?? el.center?.lon
        const name = tags.name?.trim()
        if (lat == null || lon == null || !name) continue
        const kind: FacilityKind = tags.amenity === 'fire_station' ? 'fire-station' : tags.amenity === 'police' ? 'police-station' : 'hospital'
        if (!kinds.includes(kind)) continue
        facilities.push({
          id: `osm-${el.id}`,
          name,
          kind,
          lat,
          lon,
          phone: tags.phone ?? tags['contact:phone'] ?? tags['emergency:phone'] ?? null,
          address: [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ') || null,
        })
      }
      if (facilities.length > 0) return facilities
    } catch {
      // try next endpoint
    }
  }
  return []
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
  const [osmFacilities, dbRows] = await Promise.all([
    fetchOsmFacilities(origin, effectiveKinds),
    db.select().from(facility),
  ])

  const seen = new Set<string>()
  const merged: OsmFacility[] = []
  for (const f of [...osmFacilities, ...dbRows.map(toFacility).filter((f) => effectiveKinds.includes(f.kind))]) {
    const key = `${f.kind}:${f.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(f)
  }

  const results: NearbyFacility[] = merged
    .map((f) => ({
      facility: f as NearbyFacility['facility'],
      distanceKm: Number(haversineKm(origin, f).toFixed(2)),
      bearing: bearingFor(origin, f),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 14)

  const payload: NearbyResponse & { osmCount: number } = {
    origin,
    filters: kinds,
    results,
    live: osmFacilities.length > 0,
    osmCount: osmFacilities.length,
  }
  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } })
}

export const runtime = 'nodejs'
export const maxDuration = 30
