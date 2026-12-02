/**
 * Inference layer: turns the trained delay model into the numbers the product
 * uses — live junction delays, 24-hour forecasts, anomaly scores and what-if
 * counterfactuals for signal-plan changes.
 */
import { haversineKm } from '@/lib/services'
import { historicalIndexForHour, levelFor, expectedQueueMeters, type CongestionLevel } from '@/lib/traffic-profile'
import {
  encodeDelayFeatures,
  queueAfterHours,
  severityWeight,
  toVector,
  type DelayFeatureInput,
  type JunctionModeInput,
  type JunctionStatusInput,
} from '@/lib/ml/features'
import { predictOne } from '@/lib/ml/regression'
import { getMl } from '@/lib/ml/registry'

export type JunctionSnapshot = {
  id: string
  name: string
  lat: number
  lon: number
  mode: JunctionModeInput
  status: JunctionStatusInput
  queueMeters: number
}

export type IncidentSnapshot = {
  id: string
  lat: number
  lon: number
  severity: 'low' | 'medium' | 'high' | string
  status: string
}

export type PredictionContext = {
  incidents: IncidentSnapshot[]
  /** Observed city congestion index 0..1; null → historical profile only. */
  liveFlowIndex: number | null
  rainIntensity?: number
  at?: Date
}

export type JunctionDelayPrediction = {
  junctionId: string
  name: string
  lat: number
  lon: number
  delaySeconds: number
  delayMinutes: number
  congestionIndex: number
  level: CongestionLevel
  queueMeters: number
  incidentCount: number
  incidentWeight: number
  /** Predicted delay if the junction ran a clean adaptive plan. */
  idealDelaySeconds: number
}

const INCIDENT_RADIUS_KM = 2.2

export function incidentsNear(junction: { lat: number; lon: number }, incidents: IncidentSnapshot[]) {
  return incidents.filter(
    (incident) => incident.status !== 'resolved' && haversineKm(incident, junction) <= INCIDENT_RADIUS_KM,
  )
}

function clampDelay(seconds: number): number {
  return Math.max(6, Math.min(1200, Math.round(seconds)))
}

/**
 * Maps predicted delay seconds onto the 0-100 congestion index used in the UI.
 * Calibrated on the model's observed range (≈30 s free flow to ≈800 s severe)
 * so the index does not pin at 100 as soon as a queue passes 310 s.
 */
export function congestionIndexFromDelay(delaySeconds: number): number {
  return Math.max(1, Math.min(100, Math.round(((delaySeconds - 20) / 700) * 100)))
}

function featuresFor(
  junction: JunctionSnapshot,
  near: IncidentSnapshot[],
  context: PredictionContext,
  options: { hour: number; dayOfWeek: number; queueMeters: number; mode?: JunctionModeInput; status?: JunctionStatusInput },
): DelayFeatureInput {
  return {
    hour: options.hour,
    dayOfWeek: options.dayOfWeek,
    queueMeters: options.queueMeters,
    mode: options.mode ?? junction.mode,
    status: options.status ?? junction.status,
    incidentWeight: severityWeight(near.map((incident) => incident.severity)),
    incidentCount: near.length,
    liveFlowIndex: context.liveFlowIndex,
    rainIntensity: context.rainIntensity ?? 0,
  }
}

export function predictJunctionDelay(
  junction: JunctionSnapshot,
  context: PredictionContext,
): JunctionDelayPrediction {
  const bundle = getMl()
  const at = context.at ?? new Date()
  const near = incidentsNear(junction, context.incidents)
  const base = featuresFor(junction, near, context, {
    hour: at.getHours(),
    dayOfWeek: at.getDay(),
    queueMeters: junction.queueMeters,
  })
  const delaySeconds = clampDelay(predictOne(bundle.delay, toVector(encodeDelayFeatures(base))))

  const idealContext: PredictionContext = { ...context, incidents: near.slice(0, 0) }
  const ideal = featuresFor(junction, [], idealContext, {
    hour: at.getHours(),
    dayOfWeek: at.getDay(),
    queueMeters: Math.min(junction.queueMeters, 90),
    mode: 'adaptive',
    status: 'online',
  })
  const idealDelaySeconds = clampDelay(predictOne(bundle.delay, toVector(encodeDelayFeatures(ideal))))
  const congestionIndex = congestionIndexFromDelay(delaySeconds)

  return {
    junctionId: junction.id,
    name: junction.name,
    lat: junction.lat,
    lon: junction.lon,
    delaySeconds,
    delayMinutes: Math.round((delaySeconds / 60) * 10) / 10,
    congestionIndex,
    level: levelFor(congestionIndex / 100),
    queueMeters: junction.queueMeters,
    incidentCount: near.length,
    incidentWeight: Math.round(severityWeight(near.map((incident) => incident.severity)) * 100) / 100,
    idealDelaySeconds,
  }
}

export function predictJunctions(
  junctions: JunctionSnapshot[],
  context: PredictionContext,
): Map<string, JunctionDelayPrediction> {
  return new Map(junctions.map((junction) => [junction.id, predictJunctionDelay(junction, context)]))
}

export type ForecastPoint = {
  /** ISO timestamp for the forecast hour. */
  at: string
  hour: number
  delaySeconds: number
  delayMinutes: number
  congestionIndex: number
  level: CongestionLevel
  /** 80% prediction interval from the model's residual error. */
  low: number
  high: number
}

export type JunctionForecast = {
  junctionId: string
  name: string
  generatedAt: string
  model: string
  hours: number
  points: ForecastPoint[]
  peak: ForecastPoint | null
  narrative: string
}

export function forecastJunction(
  junction: JunctionSnapshot,
  context: PredictionContext,
  hours = 24,
): JunctionForecast {
  const bundle = getMl()
  const now = context.at ?? new Date()
  const points: ForecastPoint[] = []

  for (let step = 0; step < hours; step++) {
    const target = new Date(now.getTime() + step * 60 * 60 * 1000)
    const hour = target.getHours()
    // Queue relaxes towards (or builds up to) the typical queue for that hour.
    const queueMeters = Math.round(
      queueAfterHours(junction.queueMeters, now.getHours(), hour) * (step === 0 ? 1 : 0.92),
    )
    // Incidents are assumed cleared after two hours.
    const near = step < 2 ? incidentsNear(junction, context.incidents) : []
    const input = featuresFor(junction, near, context, {
      hour,
      dayOfWeek: target.getDay(),
      queueMeters,
    })
    // Flow forecast: revert to the historical expectation for later hours.
    input.liveFlowIndex = step === 0 ? context.liveFlowIndex : historicalIndexForHour(hour)
    const delaySeconds = clampDelay(predictOne(bundle.delay, toVector(encodeDelayFeatures(input))))
    const spread = 1.28 * bundle.residualSeconds * Math.sqrt(1 + step / 18)
    const congestionIndex = congestionIndexFromDelay(delaySeconds)
    points.push({
      at: target.toISOString(),
      hour,
      delaySeconds,
      delayMinutes: Math.round((delaySeconds / 60) * 10) / 10,
      congestionIndex,
      level: levelFor(congestionIndex / 100),
      low: clampDelay(delaySeconds - spread),
      high: clampDelay(delaySeconds + spread),
    })
  }

  const peak = points.reduce<ForecastPoint | null>(
    (worst, point) => (!worst || point.delaySeconds > worst.delaySeconds ? point : worst),
    null,
  )
  const first = points[0]
  const narrative = peak
    ? `Predicted delay at ${junction.name} rises from ${first.delayMinutes} min now to a peak of ${peak.delayMinutes} min around ${formatHour(peak.hour)} (${peak.level}).`
    : `No forecast available for ${junction.name}.`

  return {
    junctionId: junction.id,
    name: junction.name,
    generatedAt: now.toISOString(),
    model: bundle.delay.algorithm,
    hours,
    points,
    peak,
    narrative,
  }
}

export type JunctionAnomaly = {
  junctionId: string
  name: string
  delaySeconds: number
  expectedDelaySeconds: number
  zScore: number
  direction: 'worse' | 'better'
  explanation: string
}

/**
 * Flags junctions whose predicted delay is far outside what the model expects
 * for that hour given a clean signal plan and no incidents (z-score on the
 * model's own residual distribution).
 */
export function detectAnomalies(
  junctions: JunctionSnapshot[],
  context: PredictionContext,
  threshold = 2,
): JunctionAnomaly[] {
  const bundle = getMl()
  const at = context.at ?? new Date()
  const sigma = Math.max(6, bundle.residualSeconds)
  const anomalies: JunctionAnomaly[] = []

  for (const junction of junctions) {
    const predicted = predictJunctionDelay(junction, context)
    const normalInput = featuresFor(junction, [], { ...context, liveFlowIndex: historicalIndexForHour(at.getHours()) }, {
      hour: at.getHours(),
      dayOfWeek: at.getDay(),
      queueMeters: expectedQueueMeters(historicalIndexForHour(at.getHours())),
      mode: 'adaptive',
      status: 'online',
    })
    const expected = clampDelay(predictOne(bundle.delay, toVector(encodeDelayFeatures(normalInput))))
    const zScore = (predicted.delaySeconds - expected) / sigma
    if (Math.abs(zScore) < threshold) continue
    anomalies.push({
      junctionId: junction.id,
      name: junction.name,
      delaySeconds: predicted.delaySeconds,
      expectedDelaySeconds: expected,
      zScore: Math.round(zScore * 100) / 100,
      direction: zScore > 0 ? 'worse' : 'better',
      explanation:
        zScore > 0
          ? `${Math.round(predicted.delaySeconds - expected)} s worse than a clean adaptive plan at this hour${
              predicted.incidentCount > 0 ? ` — ${predicted.incidentCount} nearby incident(s)` : ''
            }.`
          : `${Math.round(expected - predicted.delaySeconds)} s better than the model expects — unusually free flow.`,
    })
  }
  return anomalies.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore))
}

export type WhatIfScenario = {
  junctionId: string
  name: string
  action: string
  currentDelaySeconds: number
  projectedDelaySeconds: number
  savingSeconds: number
  savingMinutes: number
  rationale: string
}

/** Counterfactual: what does the model think a signal-plan change would save? */
export function simulateWhatIf(
  junction: JunctionSnapshot,
  context: PredictionContext,
  change: { mode?: JunctionModeInput; status?: JunctionStatusInput; clearedIncidents?: boolean },
): WhatIfScenario {
  const bundle = getMl()
  const at = context.at ?? new Date()
  const current = predictJunctionDelay(junction, context)
  const near = change.clearedIncidents ? [] : incidentsNear(junction, context.incidents)
  const input = featuresFor(junction, near, context, {
    hour: at.getHours(),
    dayOfWeek: at.getDay(),
    queueMeters: junction.queueMeters,
    mode: change.mode ?? junction.mode,
    status: change.status ?? junction.status,
  })
  const projected = clampDelay(predictOne(bundle.delay, toVector(encodeDelayFeatures(input))))
  const actionParts = []
  if (change.mode) actionParts.push(`switch to ${change.mode} mode`)
  if (change.status) actionParts.push(`restore ${change.status} operation`)
  if (change.clearedIncidents) actionParts.push('clear nearby incidents')
  return {
    junctionId: junction.id,
    name: junction.name,
    action: actionParts.join(' + ') || 'no change',
    currentDelaySeconds: current.delaySeconds,
    projectedDelaySeconds: projected,
    savingSeconds: current.delaySeconds - projected,
    savingMinutes: Math.round(((current.delaySeconds - projected) / 60) * 10) / 10,
    rationale: `Model counterfactual at ${formatHour(at.getHours())}: ${current.delaySeconds} s → ${projected} s per vehicle crossing.`,
  }
}

export function formatHour(hour: number): string {
  return `${String(((hour % 24) + 24) % 24).padStart(2, '0')}:00`
}
