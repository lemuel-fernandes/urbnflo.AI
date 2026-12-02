export type LatLon = { lat: number; lon: number }

/** Route geometry from the routing APIs: [lon, lat] pairs. */
export type RouteGeometry = [number, number][]

const MAX_WAYPOINTS = 9

function format(point: LatLon): string {
  return `${point.lat},${point.lon}`
}

/** Evenly spaced sample that keeps the order of the original list. */
function sample<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items
  const step = items.length / count
  return Array.from({ length: count }, (_, index) => items[Math.floor(index * step)])
}

/** Rough metres between two points; only used to drop duplicated endpoints. */
function distanceMeters(a: LatLon, b: LatLon): number {
  const dLat = (a.lat - b.lat) * 111_320
  const dLon = (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLon)
}

/**
 * Builds a Google Maps directions URL that follows this route as closely as the
 * URL API allows: origin and destination plus up to nine evenly spaced
 * intermediate waypoints (either the router's own waypoints or sampled geometry).
 */
export function googleMapsRouteUrl({
  origin,
  destination,
  geometry,
  waypoints,
  travelMode = 'driving',
}: {
  origin: LatLon
  destination: LatLon
  geometry?: RouteGeometry | null
  waypoints?: LatLon[] | null
  travelMode?: 'driving' | 'walking' | 'bicycling' | 'transit'
}): string {
  const params = new URLSearchParams({
    api: '1',
    origin: format(origin),
    destination: format(destination),
    travelmode: travelMode,
  })

  const candidates = waypoints?.length
    ? waypoints
    : (geometry ?? []).map(([lon, lat]) => ({ lat, lon }))

  const middle = candidates.filter(
    (point) => distanceMeters(point, origin) > 30 && distanceMeters(point, destination) > 30,
  )
  const picked = sample(middle, MAX_WAYPOINTS)
  if (picked.length > 0) params.set('waypoints', picked.map(format).join('|'))

  return `https://www.google.com/maps/dir/?${params.toString()}`
}
