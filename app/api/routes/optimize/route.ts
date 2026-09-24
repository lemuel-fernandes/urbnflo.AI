import { NextResponse } from 'next/server'
import { asc } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { incident as incidentTable, junction as junctionTable } from '@/lib/db/schema'
import { calculateRoute, geocode, haversineKm, osrmRouteLeg, straightLineRoute } from '@/lib/services'
import type { LatLon } from '@/lib/services'
import {
  buildGraph,
  dijkstra,
  historicalCongestion,
  predictJunction,
  type GraphNode,
  type JunctionInput,
} from '@/lib/traffic-model'

const CONNECT_RADIUS_KM = 5.5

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
      : start.toLowerCase() === 'current location'
        ? null
        : await geocode(start)

  const destination = await geocode(end)
  if (!origin || !destination) {
    return NextResponse.json(
      { summary: 'We could not locate one of those places. Try a Bangalore landmark or street name.', live: false },
      { status: 200 },
    )
  }

  await ensureDatabase()
  const [junctionRows, incidentRows] = await Promise.all([
    db.select().from(junctionTable).orderBy(asc(junctionTable.name)),
    db.select().from(incidentTable),
  ])

  const junctionInputs: JunctionInput[] = junctionRows.map((j) => ({
    id: j.id,
    name: j.name,
    lat: j.lat,
    lon: j.lon,
    mode: j.mode as JunctionInput['mode'],
    status: j.status as JunctionInput['status'],
    queueMeters: j.queueMeters,
    updatedAt: j.updatedAt.toISOString(),
  }))

  // Live city flow gives the "live" half of the prediction blend.
  const live = await getLiveIndex(origin)
  const incidentInputs = incidentRows
    .filter((i) => i.status !== 'resolved')
    .map((i) => ({ id: i.id, lat: i.lat, lon: i.lon, severity: i.severity as 'low' | 'medium' | 'high', status: i.status }))

  const predictions = new Map(
    junctionInputs.map((j) => [j.id, predictJunction(j, { incidents: incidentInputs, liveIndex: live.index })]),
  )

  // --- Build the junction graph: terminals + junctions within reach --------
  const nodes: GraphNode[] = [
    { id: '__start', point: origin, terminal: true, name: start },
    { id: '__end', point: destination, terminal: true, name: end },
    ...junctionInputs.map((j) => ({ id: j.id, point: { lat: j.lat, lon: j.lon }, terminal: false, name: j.name })),
  ]
  const nodeById = new Map(nodes.map((n) => [n.id, n]))

  // OSRM legs for every plausible edge (real road distance + geometry).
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
  const startJn = nearestJunction(origin, junctionInputs)
  const endJn = nearestJunction(destination, junctionInputs)
  if (startJn) {
    legPairs.add(`__start→${startJn.id}`)
    legPairs.add(`${startJn.id}→__start`)
  }
  if (endJn) {
    legPairs.add(`__end→${endJn.id}`)
    legPairs.add(`${endJn.id}→__end`)
  }

  const legEntries = await Promise.all(
    [...legPairs].map(async (pair) => {
      const [fromId, toId] = pair.split('→')
      const from = nodeById.get(fromId)
      const to = nodeById.get(toId)
      if (!from || !to) return null
      const leg = await osrmRouteLeg(from.point, to.point)
      return leg ? [pair, { distanceKm: leg.distanceKm, freeFlowSeconds: leg.freeFlowSeconds, geometry: leg.geometry }] as const : null
    }),
  )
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
    `Best path ${start} → ${end}`,
    `${bestPath ? bestPath.totalDurationMinutes : direct.durationMinutes} min total`,
    `${bestPath ? bestPath.totalDistanceKm : direct.distanceKm} km`,
    directHasJunctions ? `crossing ${bestPath!.nodeIds.length - 2} junctions` : null,
    junctionDelays > 60 ? `${Math.round(junctionDelays / 60)} min of predicted signal delay` : null,
  ].filter(Boolean)

  return NextResponse.json(
    {
      live: true,
      source: direct.source,
      updatedAt: new Date().toISOString(),
      predictionBasis: `${hist.label} · historical profile blended with live flow (${Math.round(hist.index * 100)}%)`,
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

/** City-wide live flow index (0..1) used to blend with history. */
async function getLiveIndex(point: LatLon): Promise<{ index: number | null; source: string }> {
  try {
    const { fetchTrafficFlow, hasTomTom, simulatedTrafficFlow } = await import('@/lib/services')
    const flow = hasTomTom() ? await fetchTrafficFlow(point) : simulatedTrafficFlow()
    if (!flow || flow.freeFlowSpeedKph <= 0) return { index: null, source: 'none' }
    const index = Math.min(1, Math.max(0, 1 - flow.currentSpeedKph / flow.freeFlowSpeedKph))
    return { index, source: flow.live ? 'tomtom' : 'simulated' }
  } catch {
    return { index: null, source: 'none' }
  }
}

export const runtime = 'nodejs'
export const maxDuration = 60
