/**
 * Feature engineering for the junction-delay model.
 *
 * Everything the model sees is derived here — the encoder is shared by the
 * dataset generator, the trainer, the live predictor and the forecaster so a
 * feature can never drift between training and inference.
 */
import { historicalIndexForHour } from '@/lib/traffic-profile'

export type JunctionModeInput = 'adaptive' | 'fixed' | 'manual'
export type JunctionStatusInput = 'online' | 'degraded' | 'offline'

export const DELAY_FEATURES = [
  'hourSin',
  'hourCos',
  'dowSin',
  'dowCos',
  'isWeekend',
  'isMorningPeak',
  'isEveningPeak',
  'historicalIndex',
  'queueMeters',
  'logQueue',
  'queuePressure',
  'modeFixed',
  'modeManual',
  'statusDegraded',
  'statusOffline',
  'incidentWeight',
  'incidentCount',
  'liveFlowIndex',
  'rainIntensity',
  'rainQueueInteraction',
] as const

export type DelayFeatures = Record<(typeof DELAY_FEATURES)[number], number>

export type DelayFeatureInput = {
  /** 0-23 */
  hour: number
  /** 0 = Sunday … 6 = Saturday */
  dayOfWeek: number
  queueMeters: number
  mode: JunctionModeInput | string
  status: JunctionStatusInput | string
  /** Sum of severity weights of open incidents within 2.2 km. */
  incidentWeight: number
  incidentCount: number
  /** Observed city congestion index 0..1 (live) — null falls back to history. */
  liveFlowIndex: number | null
  /** 0 = dry, 1 = heavy monsoon rain. */
  rainIntensity: number
}

const SEVERITY_WEIGHT = { low: 0.35, medium: 0.7, high: 1 } as const

export function severityWeight(severities: (keyof typeof SEVERITY_WEIGHT | string)[]): number {
  return severities.reduce(
    (sum, s) => sum + (SEVERITY_WEIGHT[s as keyof typeof SEVERITY_WEIGHT] ?? 0.5),
    0,
  )
}

export function encodeDelayFeatures(input: DelayFeatureInput): DelayFeatures {
  const hour = ((input.hour % 24) + 24) % 24
  const historicalIndex = historicalIndexForHour(hour)
  const live = input.liveFlowIndex == null ? historicalIndex : input.liveFlowIndex
  const queue = Math.max(0, input.queueMeters)
  const rain = Math.min(1, Math.max(0, input.rainIntensity))
  return {
    hourSin: Math.sin((2 * Math.PI * hour) / 24),
    hourCos: Math.cos((2 * Math.PI * hour) / 24),
    dowSin: Math.sin((2 * Math.PI * input.dayOfWeek) / 7),
    dowCos: Math.cos((2 * Math.PI * input.dayOfWeek) / 7),
    isWeekend: input.dayOfWeek === 0 || input.dayOfWeek === 6 ? 1 : 0,
    isMorningPeak: hour >= 8 && hour <= 11 ? 1 : 0,
    isEveningPeak: hour >= 16.5 && hour <= 20 ? 1 : 0,
    historicalIndex,
    queueMeters: queue,
    logQueue: Math.log1p(queue),
    // Queue relative to what this hour normally holds — captures "worse than usual".
    queuePressure: Math.min(3, queue / Math.max(40, historicalIndex * 480 + 40)),
    modeFixed: input.mode === 'fixed' ? 1 : 0,
    modeManual: input.mode === 'manual' ? 1 : 0,
    statusDegraded: input.status === 'degraded' ? 1 : 0,
    statusOffline: input.status === 'offline' ? 1 : 0,
    incidentWeight: Math.min(3, input.incidentWeight),
    incidentCount: Math.min(5, input.incidentCount),
    liveFlowIndex: Math.min(1, Math.max(0, live)),
    rainIntensity: rain,
    rainQueueInteraction: rain * Math.min(1.5, queue / 500),
  }
}

export function toVector(features: DelayFeatures): number[] {
  return DELAY_FEATURES.map((name) => features[name])
}

/** Round-trip helper used by the forecaster and the what-if simulator. */
export function queueAfterHours(currentQueue: number, currentHour: number, targetHour: number): number {
  const now = historicalIndexForHour(currentHour)
  const then = historicalIndexForHour(targetHour)
  const ratio = then / Math.max(0.12, now)
  return Math.max(0, Math.min(1200, currentQueue * ratio))
}
