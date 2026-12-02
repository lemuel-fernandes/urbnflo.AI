'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type LiveNavPosition = {
  lat: number
  lon: number
  accuracy: number | null
  speedKph: number | null
  heading: number | null
}

export type LiveNavState = {
  /** Live GPS position (null until tracking starts). */
  position: LiveNavPosition | null
  error: string
  tracking: boolean
  /** Kilometres remaining along the planned route. */
  remainingKm: number | null
  /** Minutes remaining, using live GPS speed when available. */
  remainingMin: number | null
  /** Portion of the route geometry already traveled (for the white path). */
  traveledGeometry: [number, number][]
  /** True when GPS moved > 120 m off the planned route. */
  offRoute: boolean
  /** True when within 80 m of the destination. */
  arrived: boolean
  /** How the live state is computed. */
  source: 'gps' | 'idle'
}

type Point = { lat: number; lon: number }

/** Haversine distance in metres. */
function distanceMeters(a: Point, b: Point): number {
  const R = 6371000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = ((b.lon - a.lon) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Minimum distance from point p to segment ab, in metres. */
function distanceToSegmentMeters(p: Point, a: Point, b: Point): number {
  // Work in approximate planar coordinates (metres) around p.
  const toXY = (q: Point) => ({
    x: (q.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180) * 111320,
    y: (q.lat - p.lat) * 110540,
  })
  const ax = 0
  const ay = 0
  const bx = toXY(b).x
  const by = toXY(b).y
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return distanceMeters(p, a)
  let t = -(ax * dx + ay * dy) / len2 // projection of p(=0,0) onto ab
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx
  const cy = ay + t * dy
  return Math.hypot(cx, cy)
}

/** Index+snap point of the nearest position on the route polyline. */
function projectOnRoute(pos: Point, route: [number, number][]): { index: number; t: number; distM: number } {
  let best = { index: 0, t: 0, distM: Infinity }
  for (let i = 0; i < route.length - 1; i++) {
    const a: Point = { lat: route[i][1], lon: route[i][0] }
    const b: Point = { lat: route[i + 1][1], lon: route[i + 1][0] }
    const d = distanceToSegmentMeters(pos, a, b)
    if (d < best.distM) {
      // parameter t along the segment for snapping
      const toXY = (q: Point) => ({
        x: (q.lon - pos.lon) * Math.cos((pos.lat * Math.PI) / 180) * 111320,
        y: (q.lat - pos.lat) * 110540,
      })
      const ax = toXY(a).x
      const ay = toXY(a).y
      const bx = toXY(b).x
      const by = toXY(b).y
      const dx = bx - ax
      const dy = by - ay
      const len2 = dx * dx + dy * dy
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -((ax * dx + ay * dy) / len2)))
      best = { index: i, t, distM: d }
    }
  }
  return best
}

/**
 * Live GPS navigation tracker.
 * - `start(routeGeometry, destination)` begins `watchPosition` tracking.
 * - Computes remaining distance/ETA by projecting the GPS position onto the
 *   planned route polyline and summing the remaining legs.
 * - Flags off-route when > 120 m away so the caller can re-route.
 * - Flags arrival when within 80 m of the destination.
 */
export function useLiveNavigation() {
  const [position, setPosition] = useState<LiveNavPosition | null>(null)
  const [error, setError] = useState('')
  const [tracking, setTracking] = useState(false)
  const [remainingKm, setRemainingKm] = useState<number | null>(null)
  const [remainingMin, setRemainingMin] = useState<number | null>(null)
  const [traveledGeometry, setTraveledGeometry] = useState<[number, number][]>([])
  const [offRoute, setOffRoute] = useState(false)
  const [arrived, setArrived] = useState(false)

  const routeRef = useRef<[number, number][]>([])
  const destinationRef = useRef<Point | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const traveledIndexRef = useRef(0)
  const prevPosRef = useRef<LiveNavPosition | null>(null)
  const plannedMinutesRef = useRef<number | null>(null)
  const totalKmRef = useRef(0)

  const routeLengthKm = useCallback((route: [number, number][]): number => {
    let total = 0
    for (let i = 0; i < route.length - 1; i++) {
      total += distanceMeters({ lat: route[i][1], lon: route[i][0] }, { lat: route[i + 1][1], lon: route[i + 1][0] })
    }
    return total / 1000
  }, [])

  const computeProgress = useCallback((pos: LiveNavPosition) => {
    const route = routeRef.current
    if (route.length < 2) return

    const proj = projectOnRoute(pos, route)

    // Off-route check: only when we've had a fix and are consistently far away.
    setOffRoute(proj.distM > 120)

    // Arrival check.
    const dest = destinationRef.current
    if (dest) setArrived(distanceMeters(pos, dest) <= 80)

    // Remaining distance: snap point → rest of the polyline.
    let remaining = 0
    const a: Point = { lat: route[proj.index][1], lon: route[proj.index][0] }
    const b: Point = { lat: route[proj.index + 1][1], lon: route[proj.index + 1][0] }
    remaining += distanceMeters(
      { lat: a.lat + (b.lat - a.lat) * proj.t, lon: a.lon + (b.lon - a.lon) * proj.t },
      b,
    )
    for (let i = proj.index + 1; i < route.length - 1; i++) {
      const p1: Point = { lat: route[i][1], lon: route[i][0] }
      const p2: Point = { lat: route[i + 1][1], lon: route[i + 1][0] }
      remaining += distanceMeters(p1, p2)
    }
    setRemainingKm(Number((remaining / 1000).toFixed(1)))

    // ETA: live GPS speed when reliable; else scale the planned duration by
    // the remaining fraction of the route; else a 22 km/h city average.
    const speedKph = pos.speedKph && pos.speedKph > 2 ? pos.speedKph : null
    const remainingKmRaw = remaining / 1000
    let minutes: number
    if (speedKph) {
      minutes = (remainingKmRaw / speedKph) * 60
    } else if (plannedMinutesRef.current != null && totalKmRef.current > 0.1) {
      minutes = plannedMinutesRef.current * (remainingKmRaw / totalKmRef.current)
    } else {
      minutes = (remainingKmRaw / 22) * 60
    }
    setRemainingMin(Math.max(1, Math.round(minutes)))

    // Traveled geometry: points up to the snap point.
    const traveled: [number, number][] = route.slice(0, proj.index + 1).map((c) => [c[0], c[1]])
    traveled.push([pos.lon, pos.lat])
    setTraveledGeometry(traveled)
  }, [])

  const onPosition = useCallback(
    (geo: GeolocationPosition) => {
      const pos: LiveNavPosition = {
        lat: geo.coords.latitude,
        lon: geo.coords.longitude,
        accuracy: geo.coords.accuracy ?? null,
        speedKph: geo.coords.speed != null ? geo.coords.speed * 3.6 : null,
        heading: geo.coords.heading ?? null,
      }
      // Basic accuracy filter: ignore fixes worse than 100 m.
      if (pos.accuracy != null && pos.accuracy > 100) {
        setError('Weak GPS signal — move to an open area for a better fix.')
        return
      }
      setError('')
      prevPosRef.current = pos
      setPosition(pos)
      computeProgress(pos)
    },
    [computeProgress],
  )

  const start = useCallback(
    (routeGeometry: [number, number][], destination: Point, opts?: { plannedMinutes?: number | null }) => {
      routeRef.current = routeGeometry
      destinationRef.current = destination
      traveledIndexRef.current = 0
      plannedMinutesRef.current = opts?.plannedMinutes ?? null
      totalKmRef.current = routeLengthKm(routeGeometry)
      // Seed the readouts immediately so the live bar is useful before the
      // first GPS fix arrives.
      setRemainingKm(Number(totalKmRef.current.toFixed(1)))
      setRemainingMin(opts?.plannedMinutes ?? null)
      setTraveledGeometry([])
      setArrived(false)
      setOffRoute(false)

      if (!('geolocation' in navigator)) {
        setError('This browser does not support live location tracking.')
        return
      }
      if (watchIdRef.current != null) navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = navigator.geolocation.watchPosition(onPosition, (geoError) => {
        setError(
          geoError.code === geoError.PERMISSION_DENIED
            ? 'Location permission denied — allow location access for live tracking.'
            : 'Live location unavailable. Move outdoors and try again.',
        )
      }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 })
      setTracking(true)
      setError('')
    },
    [onPosition, routeLengthKm],
  )

  const stop = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    setTracking(false)
    setPosition(null)
    setRemainingKm(null)
    setRemainingMin(null)
    setTraveledGeometry([])
    setOffRoute(false)
    setArrived(false)
    routeRef.current = []
    destinationRef.current = null
  }, [])

  // Update the route without restarting the watch (auto-reroute keeps GPS alive).
  const updateRoute = useCallback(
    (routeGeometry: [number, number][], destination: Point, opts?: { plannedMinutes?: number | null }) => {
      routeRef.current = routeGeometry
      destinationRef.current = destination
      plannedMinutesRef.current = opts?.plannedMinutes ?? null
      totalKmRef.current = routeLengthKm(routeGeometry)
      if (!prevPosRef.current) {
        setRemainingKm(Number(totalKmRef.current.toFixed(1)))
        setRemainingMin(opts?.plannedMinutes ?? null)
      }
      if (prevPosRef.current) computeProgress(prevPosRef.current)
    },
    [computeProgress, routeLengthKm],
  )

  useEffect(() => {
    return () => {
      if (watchIdRef.current != null) navigator.geolocation.clearWatch(watchIdRef.current)
    }
  }, [])

  const state: LiveNavState = {
    position,
    error,
    tracking,
    remainingKm,
    remainingMin,
    traveledGeometry,
    offRoute,
    arrived,
    source: tracking ? 'gps' : 'idle',
  }
  return { ...state, start, stop, updateRoute }
}
