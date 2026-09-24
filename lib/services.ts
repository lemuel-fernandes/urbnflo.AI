export type LatLon = { lat: number; lon: number }

export type RouteResult = {
  origin: LatLon
  destination: LatLon
  distanceKm: number
  durationMinutes: number
  trafficDelayMinutes: number
  geometry: [number, number][]
  source: 'tomtom' | 'osrm'
  arrivalTime?: string
}

const TOMTOM_KEY = () => process.env.TOMTOM_API_KEY

export function hasTomTom() {
  return Boolean(TOMTOM_KEY())
}

// ---------------------------------------------------------------------------
// Geocoding — TomTom first, Nominatim (OpenStreetMap) fallback
// ---------------------------------------------------------------------------

export async function geocode(query: string): Promise<LatLon | null> {
  if (!query.trim()) return null
  const key = TOMTOM_KEY()
  if (key) {
    try {
      const response = await fetch(
        `https://api.tomtom.com/search/2/geocode/${encodeURIComponent(`${query}, Bangalore, India`)}.json?limit=1&key=${key}`,
        { next: { revalidate: 300 } },
      )
      if (response.ok) {
        const data = await response.json()
        const position = data.results?.[0]?.position
        if (position) return { lat: position.lat, lon: position.lon }
      }
    } catch {
      // fall through to Nominatim
    }
  }
  return geocodeOsm(query)
}

export async function geocodeOsm(query: string): Promise<LatLon | null> {
  if (!query.trim()) return null
  try {
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&viewbox=77.25,13.35,77.85,12.70&q=' +
      encodeURIComponent(`${query}, Bangalore, India`)
    const response = await fetch(url, {
      headers: { 'User-Agent': 'UrbanFlowAI/1.0 (city mobility dashboard)' },
      next: { revalidate: 600 },
    })
    if (!response.ok) return null
    const results = (await response.json()) as { lat: string; lon: string }[]
    if (!results[0]) return null
    return { lat: Number(results[0].lat), lon: Number(results[0].lon) }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Routes — TomTom first, OSRM fallback
// ---------------------------------------------------------------------------

export async function calculateRoute(origin: LatLon, destination: LatLon): Promise<RouteResult | null> {
  const key = TOMTOM_KEY()
  if (key) {
    try {
      const response = await fetch(
        `https://api.tomtom.com/routing/1/calculateRoute/${origin.lat},${origin.lon}:${destination.lat},${destination.lon}/json?traffic=true&travelMode=car&routeType=fastest&computeBestOrder=false&key=${key}`,
        { next: { revalidate: 30 } },
      )
      if (response.ok) {
        const data = await response.json()
        const route = data.routes?.[0]
        const summary = route?.summary
        if (summary) {
          const points: [number, number][] = (route.legs?.[0]?.points ?? []).map((p: { longitude: number; latitude: number }) => [p.longitude, p.latitude])
          return {
            origin,
            destination,
            distanceKm: Number((summary.lengthInMeters / 1000).toFixed(1)),
            durationMinutes: Math.round(summary.travelTimeInSeconds / 60),
            trafficDelayMinutes: Math.round((summary.trafficDelayInSeconds ?? 0) / 60),
            geometry: points,
            source: 'tomtom',
            arrivalTime: summary.arrivalTime,
          }
        }
      }
    } catch {
      // fall through to OSRM
    }
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?overview=full&geometries=geojson&alternatives=true`
    const response = await fetch(url, { next: { revalidate: 30 } })
    if (!response.ok) return null
    const data = await response.json()
    const route = data.routes?.[0]
    if (!route) return null
    const geometry: [number, number][] = route.geometry.coordinates
    return {
      origin,
      destination,
      distanceKm: Number((route.distance / 1000).toFixed(1)),
      durationMinutes: Math.max(1, Math.round(route.duration / 60)),
      trafficDelayMinutes: 0,
      geometry,
      source: 'osrm',
      arrivalTime: new Date(Date.now() + route.duration * 1000).toISOString(),
    }
  } catch {
    return null
  }
}

/**
 * One road segment between two nearby points (a graph "leg").
 * Used to build the junction graph edges with real road geometry.
 */
export type RouteLeg = { distanceKm: number; freeFlowSeconds: number; geometry: [number, number][] }

/** Short OSRM leg between two nearby points. Returns null when unreachable. */
export async function osrmRouteLeg(a: LatLon, b: LatLon): Promise<RouteLeg | null> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const data = await response.json()
    const route = data.routes?.[0]
    if (!route) return null
    return {
      distanceKm: route.distance / 1000,
      freeFlowSeconds: route.duration,
      geometry: route.geometry.coordinates as [number, number][],
    }
  } catch {
    return null
  }
}

/** Estimates a road-ish detour factor when a routing provider is unreachable. */
export function straightLineRoute(origin: LatLon, destination: LatLon): RouteResult {
  const distanceKm = haversineKm(origin, destination) * 1.35
  const durationMinutes = Math.max(2, Math.round((distanceKm / 24) * 60))
  return {
    origin,
    destination,
    distanceKm: Number(distanceKm.toFixed(1)),
    durationMinutes,
    trafficDelayMinutes: 0,
    geometry: [
      [origin.lon, origin.lat],
      [destination.lon, destination.lat],
    ],
    source: 'osrm',
  }
}

// ---------------------------------------------------------------------------
// Traffic flow
// ---------------------------------------------------------------------------

export type TrafficFlow = {
  live: boolean
  currentSpeedKph: number
  freeFlowSpeedKph: number
  confidence: number
  roadClosure: boolean
  updatedAt: string
}

export async function fetchTrafficFlow(point: LatLon): Promise<TrafficFlow | null> {
  const key = TOMTOM_KEY()
  if (!key) return null
  try {
    const response = await fetch(
      `https://api.tomtom.com/traffic/services/4/flowSegmentData/relative0/10/json?point=${point.lat},${point.lon}&unit=KMPH&key=${key}`,
      { cache: 'no-store' },
    )
    if (!response.ok) return null
    const data = await response.json()
    const flow = data.flowSegmentData
    if (!flow) return null
    return {
      live: true,
      currentSpeedKph: flow.currentSpeed,
      freeFlowSpeedKph: flow.freeFlowSpeed,
      confidence: flow.confidence ?? 0.7,
      roadClosure: Boolean(flow.roadClosure),
      updatedAt: new Date().toISOString(),
    }
  } catch {
    return null
  }
}

/** Offline/simulated flow used when no TomTom key is configured. */
export function simulatedTrafficFlow(): TrafficFlow {
  const freeFlow = 55
  const wave = Math.sin(Date.now() / (1000 * 120)) // slow 2-minute congestion wave
  const jitter = Math.random() * 6
  const current = Math.round(freeFlow * (0.52 + 0.18 * wave) + jitter)
  return {
    live: false,
    currentSpeedKph: current,
    freeFlowSpeedKph: freeFlow,
    confidence: 0.72,
    roadClosure: false,
    updatedAt: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export function haversineKm(a: LatLon, b: LatLon): number {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = ((b.lon - a.lon) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
