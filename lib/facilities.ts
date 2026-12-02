import { db, ensureDatabase } from '@/lib/db'
import { facility as facilityTable } from '@/lib/db/schema'
import { toFacility } from '@/lib/serialize'
import { haversineKm } from '@/lib/services'
import type { FacilityKind, FacilityRecord, LatLon } from '@/lib/types'

/**
 * Shared facility discovery: merges live OpenStreetMap (Overpass) results with
 * the curated database fallback, de-duplicated by name. Used by the nearby
 * listings API and the staff drive-time ranking API so both stay in sync.
 */

export const VALID_KINDS: FacilityKind[] = ['hospital', 'fire-station', 'police-station']

/** Overpass tag mapping for each facility kind. */
export const OVERPASS_TAGS: Record<FacilityKind, string[]> = {
  hospital: ['amenity=hospital', 'amenity=clinic', 'healthcare=hospital'],
  'fire-station': ['amenity=fire_station'],
  'police-station': ['amenity=police'],
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

export type OsmFacility = {
  id: string
  name: string
  kind: FacilityKind
  lat: number
  lon: number
  phone: string | null
  address: string | null
}

/** Query OpenStreetMap via Overpass for emergency facilities near a point. */
export async function fetchOsmFacilities(origin: LatLon, kinds: FacilityKind[], radiusKm = 14): Promise<OsmFacility[]> {
  const radiusM = Math.round(radiusKm * 1000)
  const tests = kinds.flatMap((kind) => OVERPASS_TAGS[kind].map((tag) => `node(${tag})(around:${radiusM},${origin.lat},${origin.lon});`))
  const testsWay = kinds.flatMap((kind) => OVERPASS_TAGS[kind].map((tag) => `way(${tag})(around:${radiusM},${origin.lat},${origin.lon});`))
  const query = `[out:json][timeout:25];(${tests.join('')}${testsWay.join('')});out center 80;`

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(25000),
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
        const addressParts = [
          tags['addr:housenumber'],
          tags['addr:street'],
          tags['addr:suburb'],
        ].filter(Boolean)
        facilities.push({
          id: `osm-${el.type}-${el.id}`,
          name,
          kind,
          lat,
          lon,
          phone: tags.phone ?? tags['contact:phone'] ?? tags['emergency:phone'] ?? null,
          address: addressParts.join(', ') || tags['addr:full'] || null,
        })
      }
      if (facilities.length > 0) return facilities
    } catch {
      // try next endpoint
    }
  }
  return []
}

/** Load the curated database facilities (auto-creates tables first). */
export async function loadDbFacilities(): Promise<FacilityRecord[]> {
  await ensureDatabase()
  const rows = await db.select().from(facilityTable)
  return rows.map(toFacility)
}

/** Merge OSM + DB facilities for the given kinds, de-duplicated by name. */
export function mergeFacilities(osm: OsmFacility[], dbFacilities: FacilityRecord[], kinds: FacilityKind[]): OsmFacility[] {
  const seen = new Set<string>()
  const merged: OsmFacility[] = []
  for (const f of [...osm, ...dbFacilities.filter((f) => kinds.includes(f.kind))]) {
    const key = `${f.kind}:${f.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(f)
  }
  return merged
}

/** One-call helper: discover facilities around a point (live + curated). */
export async function discoverFacilities(
  origin: LatLon,
  kinds: FacilityKind[],
  radiusKm = 14,
): Promise<{ facilities: OsmFacility[]; live: boolean; osmCount: number }> {
  const [osm, dbFacilities] = await Promise.all([fetchOsmFacilities(origin, kinds, radiusKm), loadDbFacilities()])
  const facilities = mergeFacilities(osm, dbFacilities, kinds)
  return { facilities, live: osm.length > 0, osmCount: osm.length }
}
