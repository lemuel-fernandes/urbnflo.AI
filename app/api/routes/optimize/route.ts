import { NextResponse } from 'next/server'
import { cityFlowIndex, loadCityState } from '@/lib/city-state'
import { calculateRoute, geocode, haversineKm, osrmRouteLeg, straightLineRoute } from '@/lib/services'
import type { LatLon, RouteLeg } from '@/lib/services'
import { predictJunctions, type IncidentSnapshot, type JunctionSnapshot } from '@/lib/ml/predict'
import { getMl } from '@/lib/ml/registry'
import {
  AVG_CITY_SPEED_KMH,
  buildGraph,
  dijkstra,
  historicalCongestion,
  predictJunction,
  type GraphNode,
  type IncidentInput,
  type JunctionInput,
  type JunctionPrediction,
} from '@/lib/traffic-model'

const CONNECT_RADIUS_KM = 5.5
/** Junctions beyond this distance are never connected to a terminal point. */
const TERMINAL_LINK_RADIUS_KM = 12
/** OSRM leg calls are chunked so the free demo server is not hammered. */
const LEG_CHUNK_SIZE = 6

function nearestJunction(point: LatLon, junctions: JunctionInput[]): JunctionInput | null {
  let best: JunctionInput | null = null
  let bestKm = Infinity
  for (const j of junctions) {
    const km = haversineKm(point, j)
    if (km < bestKm) {
      bestKm = km
      best = j
    }
  }
  return bestKm <= CONNECT_RADIUS_KM ? best : null
}

function synthLeg(a: LatLon, b: LatLon): RouteLeg {
  const distanceKm = haversineKm(a, b) * 1.32
  return {
    distanceKm,
    freeFlowSeconds: (distanceKm / AVG_CITY_SPEED_KMH) * 3600,
    geometry: [
      [a.lon, a.lat],
      [b.lon, b.lat],
    ],
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const start = searchParams.get('start')?.trim()
  const end = searchParams.get('end')?.trim()
  const currentLat = Number(searchParams.get('lat'))
  const currentLon = Number(searchParams.get('lon'))

  if (!start || !end) {
    return NextResponse.json({ error: 'Start and end locations are required.' }, { status: 400 })
  }

  const origin: { lat: number; lon: number } | null =
    Number.isFinite(currentLat) && Number.isFinite(currentLon) && (currentLat !== 0 || currentLon !== 0)
      ? { lat: currentLat, lon: currentLon }
      : start.toLowerCase() === 'current location' ? null : await geocode(start)

  // Exact destination coordinates (e.g. a selected facility marker) skip geocoding.
  const endLat = Number(searchParams.get('endLat'))
  const endLon = Number(searchParams.get('endLon'))
  const destination: { lat: number; lon: number } | null =
    Number.isFinite(endLat) && Number.isFinite(endLon) && (endLat !== 0 || endLon !== 0)
      ? { lat: endLat, lon: endLon }
      : await geocode(end)
  if (!origin || !destination) {
    return NextResponse.json(
      { summary: 'We could not locate one of those places. Try a Bangalore landmark or street name.', live: false },
      { status: 200 },
    )
  }

  // Live city state (PostgreSQL when reachable, shipped catalog otherwise) and
  // the live flow index used to blend history with observed congestion.
  const [state, live] = await Promise.all([loadCityState(), cityFlowIndex(origin)])
  if (state.junctions.length === 0) {
    return NextResponse.json({ error: 'No junctions are registered for routing.' }, { status: 503 })
  }

  const junctionInputs: JunctionInput[] = state.junctions.map((j) => ({
    id: j.id,
    name: j.name,
    lat: j.lat,
    lon: j.lon,
    mode: j.mode,
    status: j.status,
    queueMeters: j.queueMeters,
  }))

  const incidentInputs: IncidentInput[] = state.incidents
    .filter((i) => i.status !== 'resolved')
    .map((i) => ({ id: i.id, lat: i.lat, lon: i.lon, severity: i.severity as 'low' | 'medium' | 'high', status: i.status }))

  // Junction delays come from the trained GBDT model. If training/inference is
  // unavailable (for example on a memory-constrained host) the documented
  // rule-based model takes over, so routing never falls over.
  let predictions: Map<string, JunctionPrediction>
  let modelInfo: { algorithm: string; testMae: number | null; source: 'ml' | 'heuristic' }
  try {
    predictions = predictWithModel(state.junctions, state.incidents, live.index)
    const bundle = getMl()
    modelInfo = { algorithm: bundle.delay.algorithm, testMae: bundle.evaluation.test.mae, source: 'ml' }
  } catch {
    predictions = new Map(
      junctionInputs.map((j) => [j.id, predictJunction(j, { incidents: incidentInputs, liveIndex: live.index })]),
    )
    modelInfo = { algorithm: 'rule-based congestion model (ML fallback)', testMae: null, source: 'heuristic' }
  }

  // --- Build the junction graph: terminals + junctions within reach --------
  const nodes: GraphNode[] = [
    { id: '__start', point: origin, terminal: true, name: start },
    { id: '__end', point: destination, terminal: true, name: end },
    ...junctionInputs.map((j) => ({ id: j.id, point: { lat: j.lat, lon: j.lon }, terminal: false, name: j.name })),
  ]
  const nodeById = new Map(nodes.map((n) => [n.id, n]))

  // OSRM legs for every plausible edge (real road distance + geometry).
  // Falls back to synthetic straight-line legs (detour factor × city speed)
  // when OSRM is unreachable, so the graph never ends up edgeless/disconnected.
  const legPairs = new Set<string>()
  for (const j of junctionInputs) {
    const neighbours = junctionInputs
      .filter((o) => o.id !== j.id && haversineKm(j, o) <= CONNECT_RADIUS_KM)
      .sort((a, b) => haversineKm(j, a) - haversineKm(j, b))
      .slice(0, 3) // keep the 3 nearest junctions as neighbours
    for (const n of neighbours) {
      legPairs.add(`${j.id}→${n.id}`)
      legPairs.add(`${n.id}→${j.id}`)
    }
  }
  // Minimum spanning tree over the junctions (Prim's) — guarantees the graph
  // stays connected even when junctions are sparse (real seed data is 8-18 km
  // apart, which would otherwise leave several junctions completely isolated).
  if (junctionInputs.length > 1) {
    const inTree = new Set<string>([junctionInputs[0].id])
    const rest = junctionInputs.slice(1)
    while (rest.length > 0) {
      let bestPair: { from: JunctionInput; to: JunctionInput; km: number } | null = null
      for (const inside of junctionInputs) {
        if (!inTree.has(inside.id)) continue
        for (const outside of rest) {
          const km = haversineKm(inside, outside)
          if (!bestPair || km < bestPair.km) bestPair = { from: inside, to: outside, km }
        }
      }
      if (!bestPair) break
      legPairs.add(`${bestPair.from.id}→${bestPair.to.id}`)
      legPairs.add(`${bestPair.to.id}→${bestPair.from.id}`)
      inTree.add(bestPair.to.id)
      rest.splice(
        rest.findIndex((j) => j.id === bestPair!.to.id),
        1,
      )
    }
  }

  // Terminals ALWAYS connect to their nearest junction, even when it is far
  // (long trips like the airport must still yield a cumulative-time path).
  // A middle junction inside TERMINAL_LINK_RADIUS_KM is linked too so OSRM
  // geometry can bridge the long final/first leg.
  const startJn = nearestJunction(origin, junctionInputs)
  const endJn = nearestJunction(destination, junctionInputs)
  const linkJn = (point: LatLon): JunctionInput[] => {
    const near = junctionInputs
      .filter((j) => haversineKm(point, j) <= TERMINAL_LINK_RADIUS_KM)
      .sort((a, b) => haversineKm(point, a) - haversineKm(point, b))
      .slice(0, 3)
    if (near.length === 0) {
      // Nothing within the link radius — guarantee a connection to the closest.
      const closest = junctionInputs
        .slice()
        .sort((a, b) => haversineKm(point, a) - haversineKm(point, b))[0]
      return closest ? [closest] : []
    }
    return near
  }
  const startLinks = startJn ? [startJn, ...linkJn(origin).filter((j) => j.id !== startJn.id).slice(0, 2)] : linkJn(origin)
  const endLinks = endJn ? [endJn, ...linkJn(destination).filter((j) => j.id !== endJn.id).slice(0, 2)] : linkJn(destination)
  for (const j of startLinks) {
    legPairs.add(`__start→${j.id}`)
    legPairs.add(`${j.id}→__start`)
  }
  for (const j of endLinks) {
    legPairs.add(`__end→${j.id}`)
    legPairs.add(`${j.id}→__end`)
  }

  const legEntries: (readonly [string, RouteLeg] | null)[] = []
  const pairs = [...legPairs]
  for (let i = 0; i < pairs.length; i += LEG_CHUNK_SIZE) {
    const chunk = pairs.slice(i, i + LEG_CHUNK_SIZE)
    const chunkResults = await Promise.all(
      chunk.map(async (pair) => {
        const [fromId, toId] = pair.split('→')
        const from = nodeById.get(fromId)
        const to = nodeById.get(toId)
        if (!from || !to) return null
        const leg = await osrmRouteLeg(from.point, to.point)
        return [pair, leg ?? synthLeg(from.point, to.point)] as const
      }),
    )
    legEntries.push(...chunkResults)
  }
  const legs = new Map(legEntries.filter((x): x is NonNullable<typeof x> => x !== null))

  const neighboursOf = (node: GraphNode): GraphNode[] => {
    const list: GraphNode[] = []
    for (const n of nodes) {
      if (n.id === node.id) continue
      const key = `${node.id}→${n.id}`
      if (legs.has(key)) list.push(n)
    }
    return list
  }
  const adjacency = buildGraph(nodes, predictions, legs, neighboursOf)

  // --- Path 1: cumulative predicted time through junctions (best path) -----
  const bestPath = dijkstra(nodes, adjacency, '__start', '__end')

  // --- Path 2: plain shortest/direct route for comparison ------------------
  const direct = (await calculateRoute(origin, destination)) ?? straightLineRoute(origin, destination)
  const directHasJunctions = bestPath ? bestPath.nodeIds.length > 2 : false
  const junctionDelays = bestPath
    ? bestPath.hops.map((h) => h.junctionDelaySeconds).reduce((a, b) => a + b, 0)
    : 0

  const hist = historicalCongestion()
  const predictedTotal = bestPath?.totalDurationMinutes ?? null
  const saved = predictedTotal != null ? direct.durationMinutes - predictedTotal : 0

  const summaryParts = [
    `Junction-aware path ${start} → ${end}`,
    `${bestPath ? bestPath.totalDurationMinutes : direct.durationMinutes} min total`,
    `${bestPath ? bestPath.totalDistanceKm : direct.distanceKm} km`,
    directHasJunctions ? `crossing ${bestPath!.nodeIds.length - 2} junctions` : null,
    junctionDelays > 60 ? `${Math.round(junctionDelays / 60)} min of predicted signal delay` : null,
    saved > 1
      ? `${saved} min faster than the direct route`
      : saved < -1
        ? `direct route is ${Math.abs(saved)} min faster`
        : null,
  ].filter(Boolean)

  return NextResponse.json(
    {
      live: true,
      source: direct.source,
      updatedAt: new Date().toISOString(),
      predictionBasis: `${hist.label} · ${modelInfo.source === 'ml' ? 'GBDT delay model' : 'rule-based model'} blended with live flow (${live.index != null ? Math.round(live.index * 100) : 'n/a'}%)`,
      model: {
        algorithm: modelInfo.algorithm,
        testMaeSeconds: modelInfo.testMae,
        source: modelInfo.source,
      },
      dataSource: state.source,
      warning: state.warning,
      summary: `${summaryParts.join(' · ')}.`,
      best: bestPath
        ? {
            strategy: 'cumulative-time' as const,
            distanceKm: bestPath.totalDistanceKm,
            durationMinutes: bestPath.totalDurationMinutes,
            junctionsCrossed: bestPath.nodeIds.length - 2,
            junctionDelayMinutes: Math.round(junctionDelays / 6) / 10,
            geometry: bestPath.geometry,
            hops: bestPath.hops.map((h, i) => ({
              ...h,
              cumulativeMinutes: bestPath.cumulativeMinutes[i + 1],
            })),
            waypoints: bestPath.points,
          }
        : null,
      direct: {
        strategy: 'shortest' as const,
        distanceKm: direct.distanceKm,
        durationMinutes: direct.durationMinutes,
        trafficDelayMinutes: direct.trafficDelayMinutes,
        geometry: direct.geometry,
        arrivalTime: direct.arrivalTime,
      },
      comparison: {
        timeSavedMinutes: saved,
        faster: saved > 1 ? 'best' : saved < -1 ? 'direct' : 'equal',
      },
      junctions: [...predictions.values()]
        .sort((a, b) => b.congestionIndex - a.congestionIndex)
        .slice(0, 8)
        .map((p) => ({
          id: p.junctionId,
          name: p.name,
          congestionIndex: p.congestionIndex,
          level: p.level,
          delayMinutes: Math.round(p.delaySeconds / 6) / 10,
          reason: p.reason,
          lat: junctionInputs.find((j) => j.id === p.junctionId)?.lat ?? 0,
          lon: junctionInputs.find((j) => j.id === p.junctionId)?.lon ?? 0,
        })),
      origin,
      destination,
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}

/**
 * Runs the trained delay model for every junction and adapts its output to the
 * shape the routing graph expects (it only needs delaySeconds, but the reason
 * strings and congestion index are surfaced in the API response).
 */
function predictWithModel(
  junctions: JunctionSnapshot[],
  incidents: IncidentSnapshot[],
  liveFlowIndex: number | null,
): Map<string, JunctionPrediction> {
  const predictions = predictJunctions(junctions, { incidents, liveFlowIndex })
  const heuristicIncidents: IncidentInput[] = incidents.map((incident) => ({
    id: incident.id,
    lat: incident.lat,
    lon: incident.lon,
    severity: incident.severity as 'low' | 'medium' | 'high',
    status: incident.status,
  }))
  const entries = junctions.map((junction): [string, JunctionPrediction] => {
    const prediction = predictions.get(junction.id)
    if (!prediction) {
      return [
        junction.id,
        predictJunction(junction, { incidents: heuristicIncidents, liveIndex: liveFlowIndex }),
      ]
    }
    const reasonParts = [
      `GBDT ${prediction.level}`,
      `queue ${prediction.queueMeters} m`,
    ]
    if (prediction.incidentCount > 0) reasonParts.push(`${prediction.incidentCount} nearby incident(s)`)
    if (junction.status !== 'online') reasonParts.push(`${junction.status} signal`)
    return [
      junction.id,
      {
        junctionId: junction.id,
        name: junction.name,
        delaySeconds: prediction.delaySeconds,
        congestionIndex: prediction.congestionIndex,
        level: prediction.level,
        basis: liveFlowIndex != null ? 'live+historical' : 'historical',
        reason: reasonParts.join(' · '),
      },
    ]
  })
  return new Map(entries)
}

export const runtime = 'nodejs'
export const maxDuration = 60
