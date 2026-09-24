/**
 * UrbanFlow traffic prediction + best-path routing.
 *
 * 1. Prediction: every junction carries a 24h historical congestion profile
 *    (built from Bangalore peak-hour patterns). Combined with live queue data
 *    and open incidents, we predict the delay of crossing each junction right now.
 * 2. Routing: OSRM gives the real road geometry between neighbouring junctions
 *    (a "leg"). Dijkstra over the junction graph finds the path that minimises
 *    the CUMULATIVE predicted time — not the shortest distance.
 */
import { haversineKm, osrmRouteLeg } from '@/lib/services'
import type { LatLon } from '@/lib/services'

// ---------------------------------------------------------------------------
// Historical congestion model
// ---------------------------------------------------------------------------

export type CongestionLevel = 'free' | 'light' | 'moderate' | 'heavy' | 'severe'

export type JunctionPrediction = {
  junctionId: string
  name: string
  /** Predicted extra seconds of delay to cross this junction right now. */
  delaySeconds: number
  /** 0-100 congestion index for this junction at this time. */
  congestionIndex: number
  level: CongestionLevel
  /** How the prediction was made. */
  basis: 'live+historical' | 'historical'
  /** Human explanation, e.g. "Evening peak · historical avg 84% · live queue 420 m". */
  reason: string
}

export type EdgePrediction = {
  from: string
  to: string
  junctionId: string
  junctionName: string
  delaySeconds: number
}

/**
 * Hour-of-day congestion multipliers modelled on Bangalore's traffic patterns
 * (morning peak ~9am, evening peak ~6:30pm, quiet overnight). Index = hour.
 */
const HISTORICAL_PROFILE = [
  0.30, 0.22, 0.16, 0.12, 0.15, 0.28, 0.52, 0.78, 0.94, 1.00, 0.88, 0.74,
  0.70, 0.72, 0.70, 0.68, 0.76, 0.90, 1.00, 0.96, 0.82, 0.68, 0.52, 0.38,
] as const

/** Base seconds to cross a signalised junction at free flow. */
const BASE_CROSS_SECONDS = 14

export function historicalCongestion(date = new Date()): { index: number; label: string } {
  const hour = date.getHours() + date.getMinutes() / 60
  const i0 = Math.floor(hour) % 24
  const i1 = (i0 + 1) % 24
  const frac = hour - Math.floor(hour)
  // Linear interpolation between hourly samples keeps the curve smooth.
  const index = HISTORICAL_PROFILE[i0] * (1 - frac) + HISTORICAL_PROFILE[i1] * frac
  const label =
    hour >= 8.5 && hour <= 11 ? 'Morning peak'
      : hour >= 16.5 && hour <= 20 ? 'Evening peak'
        : hour >= 12 && hour < 16.5 ? 'Midday flow'
          : hour >= 20 || hour < 5 ? 'Late-night flow'
            : 'Early build-up'
  return { index, label }
}

export function levelFor(index: number): CongestionLevel {
  if (index >= 0.85) return 'severe'
  if (index >= 0.6) return 'heavy'
  if (index >= 0.35) return 'moderate'
  if (index >= 0.15) return 'light'
  return 'free'
}

export type JunctionInput = {
  id: string
  name: string
  lat: number
  lon: number
  /** Signal mode — manual junctions have extra human delay. */
  mode: 'adaptive' | 'fixed' | 'manual'
  status: 'online' | 'degraded' | 'offline'
  queueMeters: number
  updatedAt?: string
}

/** Open incidents near a junction raise its predicted delay. */
export type IncidentInput = { id: string; lat: number; lon: number; severity: 'low' | 'medium' | 'high'; status: string }

const MODE_FACTOR: Record<JunctionInput['mode'], number> = { adaptive: 1.0, fixed: 1.18, manual: 1.35 }
const STATUS_FACTOR: Record<JunctionInput['status'], number> = { online: 1.0, degraded: 1.45, offline: 1.9 }
const SEVERITY_DELAY: Record<'low' | 'medium' | 'high', number> = { low: 45, medium: 110, high: 220 }

/** Live queue → extra seconds (queues clear at roughly 1.2 m/s). */
function queueDelaySeconds(queueMeters: number): number {
  return Math.min(400, queueMeters / 1.2)
}

export function predictJunction(
  junction: JunctionInput,
  opts: { incidents?: IncidentInput[]; liveIndex?: number | null; now?: Date } = {},
): JunctionPrediction {
  const { index: histIndex, label } = historicalCongestion(opts.now ?? new Date())
  const incidents = (opts.incidents ?? []).filter(
    (i) => i.status !== 'resolved' && haversineKm(i, junction) <= 2.2,
  )
  const incidentSeconds = incidents.reduce((sum, i) => sum + SEVERITY_DELAY[i.severity], 0)
  const modeFactor = MODE_FACTOR[junction.mode]
  const statusFactor = STATUS_FACTOR[junction.status]
  const queueSeconds = queueDelaySeconds(junction.queueMeters)

  // Blend: historical expectation + observed queue pressure (live) when available.
  const livePressure = opts.liveIndex != null ? opts.liveIndex : null
  const blended = livePressure != null ? 0.55 * histIndex + 0.45 * livePressure : histIndex

  const delaySeconds = Math.round(
    (BASE_CROSS_SECONDS * (1 + 2.2 * blended) * modeFactor * statusFactor + queueSeconds + incidentSeconds),
  )
  const congestionIndex = Math.round(Math.min(100, blended * 100))
  const parts = [label, `historical avg ${Math.round(histIndex * 100)}%`]
  if (livePressure != null) parts.push(`live flow ${livePressure != null ? Math.round(livePressure * 100) : 0}%`)
  if (junction.queueMeters > 0) parts.push(`queue ${junction.queueMeters} m`)
  if (incidentSeconds > 0) parts.push(`${incidents.length} nearby incident${incidents.length > 1 ? 's' : ''}`)
  if (junction.status !== 'online') parts.push(`${junction.status} signal`)

  return {
    junctionId: junction.id,
    name: junction.name,
    delaySeconds,
    congestionIndex,
    level: levelFor(blended),
    basis: livePressure != null ? 'live+historical' : 'historical',
    reason: parts.join(' · '),
  }
}

// ---------------------------------------------------------------------------
// Junction graph + Dijkstra (cumulative predicted time)
// ---------------------------------------------------------------------------

export type GraphNode = {
  id: string
  point: LatLon
  /** True for start/end waypoints (no crossing penalty). */
  terminal: boolean
  name?: string
}

export type GraphEdge = {
  to: string
  /** Real road distance in km (OSRM geometry when available, else detour factor). */
  distanceKm: number
  /** Free-flow travel seconds along the road. */
  freeFlowSeconds: number
  /** Extra seconds added at `to` junction (predicted crossing delay). */
  junctionDelaySeconds: number
  geometry?: [number, number][]
}

export type ShortestPathResult = {
  nodeIds: string[]
  points: LatLon[]
  geometry: [number, number][]
  totalDistanceKm: number
  totalDurationMinutes: number
  /** Per-hop detail: which junction was crossed and its predicted delay. */
  hops: { from: string; to: string; junctionName: string; junctionDelaySeconds: number; distanceKm: number }[]
  /** Cumulative arrival timestamps for each node, ISO strings. */
  cumulativeMinutes: number[]
}

const AVG_CITY_SPEED_KMH = 26 // typical Bangalore arterial speed

export function buildGraph(
  nodes: GraphNode[],
  predictions: Map<string, JunctionPrediction>,
  legs: Map<string, { distanceKm: number; freeFlowSeconds: number; geometry?: [number, number][] }>,
  neighbours: (node: GraphNode) => GraphNode[],
): Map<string, GraphEdge[]> {
  const adjacency = new Map<string, GraphEdge[]>()
  for (const node of nodes) {
    const edges: GraphEdge[] = []
    for (const other of neighbours(node)) {
      if (other.id === node.id) continue
      const leg = legs.get(`${node.id}→${other.id}`)
      const distanceKm = leg?.distanceKm ?? haversineKm(node.point, other.point) * 1.32
      const freeFlowSeconds = leg?.freeFlowSeconds ?? (distanceKm / AVG_CITY_SPEED_KMH) * 3600
      const prediction = predictions.get(other.id)
      edges.push({
        to: other.id,
        distanceKm,
        freeFlowSeconds,
        junctionDelaySeconds: other.terminal ? 0 : prediction?.delaySeconds ?? BASE_CROSS_SECONDS,
        geometry: leg?.geometry,
      })
    }
    adjacency.set(node.id, edges)
  }
  return adjacency
}

/** Dijkstra minimising cumulative predicted seconds. */
export function dijkstra(
  nodes: GraphNode[],
  adjacency: Map<string, GraphEdge[]>,
  startId: string,
  endId: string,
): ShortestPathResult | null {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  if (!byId.has(startId) || !byId.has(endId)) return null

  const dist = new Map<string, number>()
  const prev = new Map<string, { node: string; edge: GraphEdge }>()
  const visited = new Set<string>()
  for (const n of nodes) dist.set(n.id, Infinity)
  dist.set(startId, 0)

  while (true) {
    let current: string | null = null
    let best = Infinity
    for (const [id, d] of dist) {
      if (!visited.has(id) && d < best) {
        best = d
        current = id
      }
    }
    if (current == null) break
    if (current === endId) break
    visited.add(current)

    for (const edge of adjacency.get(current) ?? []) {
      if (visited.has(edge.to)) continue
      const candidate = (dist.get(current) ?? Infinity) + edge.freeFlowSeconds + edge.junctionDelaySeconds
      if (candidate < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, candidate)
        prev.set(edge.to, { node: current, edge })
      }
    }
  }

  if (!Number.isFinite(dist.get(endId) ?? Infinity)) return null

  // Reconstruct.
  const chain: { node: string; edge: GraphEdge }[] = []
  let cursor = endId
  while (cursor !== startId) {
    const step = prev.get(cursor)
    if (!step) return null
    chain.unshift({ node: cursor, edge: step.edge })
    cursor = step.node
  }

  const nodeIds = [startId, ...chain.map((c) => c.node)]
  const points = nodeIds.map((id) => byId.get(id)!.point)
  const geometry: [number, number][] = []
  const hops: ShortestPathResult['hops'] = []
  let totalDistanceKm = 0
  const cumulative: number[] = [0]

  chain.forEach((step, i) => {
    const fromNode = byId.get(i === 0 ? startId : nodeIds[i])!
    const toNode = byId.get(step.node)!
    if (step.edge.geometry && step.edge.geometry.length > 1) {
      // Drop duplicate first coordinate when stitching segments.
      const seg = geometry.length === 0 ? step.edge.geometry : step.edge.geometry.slice(1)
      geometry.push(...seg)
    } else {
      if (geometry.length === 0) geometry.push([fromNode.point.lon, fromNode.point.lat])
      geometry.push([toNode.point.lon, toNode.point.lat])
    }
    totalDistanceKm += step.edge.distanceKm
    hops.push({
      from: fromNode.name ?? fromNode.id,
      to: toNode.name ?? toNode.id,
      junctionName: toNode.name ?? toNode.id,
      junctionDelaySeconds: step.edge.junctionDelaySeconds,
      distanceKm: Number(step.edge.distanceKm.toFixed(2)),
    })
    cumulative.push(cumulative[i] + step.edge.freeFlowSeconds / 60 + step.edge.junctionDelaySeconds / 60)
  })

  const totalSeconds = dist.get(endId)!
  return {
    nodeIds,
    points,
    geometry,
    totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    totalDurationMinutes: Math.max(1, Math.round(totalSeconds / 60)),
    hops,
    cumulativeMinutes: cumulative.map((m) => Math.round(m * 10) / 10),
  }
}

// ---------------------------------------------------------------------------
// Facility routing helpers (staff): nearest facilities by DRIVE time
// ---------------------------------------------------------------------------

export type FacilityRouteEstimate = {
  facilityId: string
  facilityKind: string
  facilityName: string
  lat: number
  lon: number
  distanceKm: number
  durationMinutes: number
  source: 'osrm' | 'estimate'
}

/**
 * Given an origin and candidate facilities, return drive time/distance for each.
 * Uses OSRM route calls (short, uncached) — bounded by the caller.
 */
export async function rankFacilitiesByDriveTime(
  origin: LatLon,
  facilities: { id: string; kind: string; name: string; lat: number; lon: number }[],
  maxResults = 8,
): Promise<FacilityRouteEstimate[]> {
  const estimates = await Promise.all(
    facilities.map(async (f) => {
      const straight = haversineKm(origin, f)
      if (straight > 25) {
        // Too far for emergency response — cheap estimate, skip OSRM.
        const distanceKm = straight * 1.35
        return {
          facilityId: f.id,
          facilityKind: f.kind,
          facilityName: f.name,
          lat: f.lat,
          lon: f.lon,
          distanceKm: Number(distanceKm.toFixed(1)),
          durationMinutes: Math.round((distanceKm / 26) * 60),
          source: 'estimate' as const,
        }
      }
      const leg = await osrmRouteLeg(origin, f)
      if (leg) {
        return {
          facilityId: f.id,
          facilityKind: f.kind,
          facilityName: f.name,
          lat: f.lat,
          lon: f.lon,
          distanceKm: Number(leg.distanceKm.toFixed(1)),
          durationMinutes: Math.max(1, Math.round(leg.freeFlowSeconds / 60)),
          source: 'osrm' as const,
        }
      }
      const distanceKm = straight * 1.35
      return {
        facilityId: f.id,
        facilityKind: f.kind,
        facilityName: f.name,
        lat: f.lat,
        lon: f.lon,
        distanceKm: Number(distanceKm.toFixed(1)),
        durationMinutes: Math.round((distanceKm / 26) * 60),
        source: 'estimate' as const,
      }
    }),
  )
  return estimates.sort((a, b) => a.durationMinutes - b.durationMinutes).slice(0, maxResults)
}
