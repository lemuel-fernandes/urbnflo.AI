/**
 * Bengaluru city-wide digital twin.
 *
 * The 12 rows in `junctions` are the *instrumented* sites: they carry live
 * signal mode, status and queue length. To model the whole city we combine
 * those with the real OpenStreetMap signal inventory in
 * `lib/twin/bengaluru-signals.json` (1,384 nodes, regenerable with
 * `pnpm build:signals`).
 *
 * For every occupied grid cell the twin derives a typical queue from the
 * hour-of-day profile and local signal density, blends in the managed queue
 * when the cell is next to an instrumented junction, and runs the same trained
 * GBDT delay model used by /insights and route planning. The output is a
 * congestion probability per cell plus distinct hotspots — not decorative fake
 * data.
 */
import signalData from './bengaluru-signals.json'
import { cityFlowIndex, loadCityState, type CityIncident, type CityState } from '@/lib/city-state'
import { getMl } from '@/lib/ml/registry'
import { predictJunctionDelay, type JunctionSnapshot, type PredictionContext } from '@/lib/ml/predict'
import { haversineKm } from '@/lib/services'
import { expectedQueueMeters, historicalIndexForHour, levelFor, type CongestionLevel } from '@/lib/traffic-profile'

type SignalFile = {
  meta: {
    source: string
    license: string
    licenseUrl: string
    query: string
    bbox: number[]
    timestamp: string | null
    count: number
    generatedAt: string
  }
  signals: number[][]
}

const DATA = signalData as SignalFile
const SIGNALS: [number, number][] = DATA.signals.map(([lat, lon]) => [lat, lon])

export const TWIN_CELL_DEG = 0.01

const [MIN_LAT, MIN_LON, MAX_LAT, MAX_LON] = DATA.meta.bbox as [number, number, number, number]
const ROWS = Math.ceil((MAX_LAT - MIN_LAT) / TWIN_CELL_DEG)
const COLS = Math.ceil((MAX_LON - MIN_LON) / TWIN_CELL_DEG)

type GridCell = {
  id: string
  row: number
  col: number
  lat: number
  lon: number
  signalCount: number
  /** Signal density smoothed over neighbouring cells, normalised 0..1. */
  roadPressure: number
}

function buildGrid(): GridCell[] {
  const counts = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(0))
  for (const [lat, lon] of SIGNALS) {
    const row = Math.floor((lat - MIN_LAT) / TWIN_CELL_DEG)
    const col = Math.floor((lon - MIN_LON) / TWIN_CELL_DEG)
    if (row < 0 || col < 0 || row >= ROWS || col >= COLS) continue
    counts[row][col]++
  }

  // Kernel density: the cell itself counts fully, neighbours at half weight.
  // This keeps single isolated signals from looking like hotspots while dense
  // corridors (Outer Ring Road, KR Puram, Silk Board) stand out.
  let maxDensity = 1
  const densities: number[][] = counts.map((row, r) =>
    row.map((count, c) => {
      let density = count
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue
          const rr = r + dr
          const cc = c + dc
          if (rr < 0 || cc < 0 || rr >= ROWS || cc >= COLS) continue
          density += 0.5 * counts[rr][cc]
        }
      }
      if (density > maxDensity) maxDensity = density
      return density
    }),
  )
  const logMax = Math.log1p(maxDensity)

  const cells: GridCell[] = []
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const count = counts[row][col]
      if (count === 0) continue
      cells.push({
        id: `z-${row}-${col}`,
        row,
        col,
        lat: Math.round((MIN_LAT + (row + 0.5) * TWIN_CELL_DEG) * 1e4) / 1e4,
        lon: Math.round((MIN_LON + (col + 0.5) * TWIN_CELL_DEG) * 1e4) / 1e4,
        signalCount: count,
        roadPressure: Math.round((Math.log1p(densities[row][col]) / logMax) * 1000) / 1000,
      })
    }
  }
  return cells
}

const GRID = buildGrid()

export type TwinCell = {
  id: string
  lat: number
  lon: number
  label: string
  probability: number
  congestionIndex: number
  delaySeconds: number
  delayMinutes: number
  level: CongestionLevel
  queueMeters: number
  signalCount: number
  incidentCount: number
  nearestJunction: { id: string; name: string; distanceKm: number } | null
}

export type TwinJourney = {
  id: string
  name: string
  lat: number
  lon: number
  mode: string
  status: string
  queueMeters: number
  probability: number
  congestionIndex: number
  delayMinutes: number
  level: CongestionLevel
}

export type TwinSnapshot = {
  generatedAt: string
  hour: number
  isNow: boolean
  rainIntensity: number
  dataSource: CityState['source']
  warning?: string
  signals: {
    total: number
    source: string
    license: string
    licenseUrl: string
    timestamp: string | null
    bbox: [number, number, number, number]
  }
  grid: { cellSizeDeg: number; rows: number; cols: number; occupied: number }
  model: { algorithm: string; testMae: number; testR2: number; trainedAt: string }
  traffic: { speedKph: number | null; freeFlowKph: number | null; live: boolean; source: string; congestionPct: number }
  stats: {
    signalCount: number
    highRiskCells: number
    averageProbability: number
    peakProbability: number
    peakLabel: string
  }
  cells: TwinCell[]
  hotspots: TwinCell[]
  junctions: TwinJourney[]
}

function nearestOf(point: { lat: number; lon: number }, junctions: JunctionSnapshot[]) {
  let best: { junction: JunctionSnapshot; km: number } | null = null
  for (const junction of junctions) {
    const km = haversineKm(point, junction)
    if (!best || km < best.km) best = { junction, km }
  }
  return best
}

/** Greedy spatial suppression so hotspots are distinct places, not one blob. */
function distinctHotspots(cells: TwinCell[], minSeparationKm = 1.6, limit = 10): TwinCell[] {
  const picked: TwinCell[] = []
  for (const cell of cells) {
    if (cell.probability < 0.35) continue
    if (picked.every((existing) => haversineKm(existing, cell) >= minSeparationKm)) {
      picked.push(cell)
      if (picked.length >= limit) break
    }
  }
  return picked
}

export async function buildCityTwin(options: {
  hour?: number
  rainIntensity?: number
  now?: Date
} = {}): Promise<TwinSnapshot> {
  const now = options.now ?? new Date()
  const hour = Math.max(0, Math.min(23, Math.round(options.hour ?? now.getHours())))
  const rainIntensity = Math.max(0, Math.min(1, options.rainIntensity ?? 0))
  const isNow = hour === now.getHours()
  const at = new Date(now)
  at.setHours(hour, 0, 0, 0)

  const [state, flow] = await Promise.all([loadCityState(), cityFlowIndex()])
  const openIncidents: CityIncident[] = state.incidents.filter((incident) => incident.status !== 'resolved')

  // Incidents only affect the present hour: the twin is a planning view, not a
  // claim that today's breakdown will still be there at 3am.
  const context: PredictionContext = {
    incidents: isNow ? openIncidents : [],
    liveFlowIndex: isNow ? flow.index : null,
    rainIntensity,
    at,
  }
  const historical = historicalIndexForHour(hour)
  const typicalQueue = expectedQueueMeters(historical)
  const incidentsForModel = context.incidents

  const cells: TwinCell[] = GRID.map((cell) => {
    const nearest = nearestOf(cell, state.junctions)
    const managed = nearest && nearest.km <= 1.2 ? nearest.junction : null
    // Signal density is log-normalised, so square it to stop every dense cell
    // from sitting at the maximum queue. Typical peak queue then ranges from
    // ~120 m to ~410 m instead of a flat 576 m wall.
    const pressure = cell.roadPressure ** 2
    const derivedQueue = typicalQueue * (0.25 + 0.6 * pressure)
    // Live telemetry is only valid for the present hour. For planning hours the
    // twin must not pretend this morning's 480 m queue still exists at 3am.
    const queueMeters = Math.round(
      isNow && managed ? derivedQueue * 0.45 + managed.queueMeters * 0.55 : derivedQueue,
    )

    const snapshot: JunctionSnapshot = {
      id: cell.id,
      name: `${cell.id} · ${cell.signalCount} signals`,
      lat: cell.lat,
      lon: cell.lon,
      mode: managed?.mode ?? 'adaptive',
      status: managed?.status ?? 'online',
      queueMeters,
    }
    const prediction = predictJunctionDelay(snapshot, context)
    const zoneCode = `${cell.row + 1}-${cell.col + 1}`
    const label =
      nearest && nearest.km <= 3 ? `${nearest.junction.name} · zone ${zoneCode}` : `Zone ${zoneCode}`
    const incidentCount = incidentsForModel.filter(
      (incident) => haversineKm(cell, incident) <= 2,
    ).length
    // Logistic likelihood of heavy congestion from the model's predicted delay,
    // midpoint 340 s, so the heatmap keeps its resolution at peak instead of
    // clamping every cell to 1.0.
    const probability = 1 / (1 + Math.exp(-((prediction.delaySeconds - 340) / 80)))

    return {
      id: cell.id,
      lat: cell.lat,
      lon: cell.lon,
      label,
      probability: Math.round(probability * 1000) / 1000,
      congestionIndex: prediction.congestionIndex,
      delaySeconds: prediction.delaySeconds,
      delayMinutes: prediction.delayMinutes,
      level: levelFor(probability),
      queueMeters,
      signalCount: cell.signalCount,
      incidentCount,
      nearestJunction: nearest
        ? {
            id: nearest.junction.id,
            name: nearest.junction.name,
            distanceKm: Math.round(nearest.km * 10) / 10,
          }
        : null,
    }
  })

  cells.sort((a, b) => b.probability - a.probability)
  const hotspots = distinctHotspots(cells)
  const junctions: TwinJourney[] = state.junctions
    .map((junction) => {
      const prediction = predictJunctionDelay(junction, context)
      return {
        id: junction.id,
        name: junction.name,
        lat: junction.lat,
        lon: junction.lon,
        mode: junction.mode,
        status: junction.status,
        queueMeters: junction.queueMeters,
        probability: Math.round((prediction.congestionIndex / 100) * 1000) / 1000,
        congestionIndex: prediction.congestionIndex,
        delayMinutes: prediction.delayMinutes,
        level: prediction.level,
      }
    })
    .sort((a, b) => b.probability - a.probability)

  const peak = cells[0]
  const averageProbability =
    cells.length === 0 ? 0 : cells.reduce((sum, cell) => sum + cell.probability, 0) / cells.length
  const bundle = getMl()

  return {
    generatedAt: now.toISOString(),
    hour,
    isNow,
    rainIntensity,
    dataSource: state.source,
    warning: state.warning,
    signals: {
      total: SIGNALS.length,
      source: DATA.meta.source,
      license: DATA.meta.license,
      licenseUrl: DATA.meta.licenseUrl,
      timestamp: DATA.meta.timestamp,
      bbox: [MIN_LAT, MIN_LON, MAX_LAT, MAX_LON],
    },
    grid: {
      cellSizeDeg: TWIN_CELL_DEG,
      rows: ROWS,
      cols: COLS,
      occupied: cells.length,
    },
    model: {
      algorithm: bundle.delay.algorithm,
      testMae: bundle.evaluation.test.mae,
      testR2: bundle.evaluation.test.r2,
      trainedAt: bundle.delay.trainedAt,
    },
    traffic: {
      speedKph: flow.speedKph,
      freeFlowKph: flow.freeFlowKph,
      live: flow.live,
      source: flow.source,
      congestionPct: flow.index == null ? 0 : Math.round(flow.index * 100),
    },
    stats: {
      signalCount: SIGNALS.length,
      highRiskCells: cells.filter((cell) => cell.probability >= 0.6).length,
      averageProbability: Math.round(averageProbability * 1000) / 1000,
      peakProbability: peak?.probability ?? 0,
      peakLabel: peak?.label ?? '—',
    },
    cells,
    hotspots,
    junctions,
  }
}

/** Static inventory for the map legend / methodology view. */
export function twinInventory() {
  return {
    signals: SIGNALS.length,
    meta: DATA.meta,
    grid: { cellSizeDeg: TWIN_CELL_DEG, rows: ROWS, cols: COLS, occupied: GRID.length },
  }
}
