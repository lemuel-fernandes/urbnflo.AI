/**
 * Synthetic-but-grounded training data for the junction delay model.
 *
 * There is no public per-junction Bangalore delay feed to train on, so this
 * module implements a *documented simulator* whose dynamics follow traffic
 * engineering first principles (queue discharge, saturation flow, signal cycle
 * loss, incident blockage, wet-weather capacity loss). The model then has to
 * LEARN those dynamics from noisy observations instead of being handed the
 * formula — which is exactly the setup used for surrogate models in mobility
 * research, and it keeps the whole pipeline reproducible offline.
 *
 * The noise level, seed and sample count are fixed so metrics are stable.
 */
import { historicalIndexForHour } from '@/lib/traffic-profile'
import { encodeDelayFeatures, toVector, type DelayFeatureInput } from '@/lib/ml/features'

export type DelaySample = {
  input: DelayFeatureInput
  target: number
  /** The rule-based heuristic's prediction for the same sample (baseline). */
  heuristic: number
  /** Hidden simulator state, kept for diagnostics. */
  blockedLanes: number
}

export type DelayDataset = {
  samples: DelaySample[]
  seed: number
  generatedAt: string
  /** Human-readable description of the generator, shown on the model card. */
  description: string
}

const SEVERITY_DELAY_SECONDS = { low: 45, medium: 110, high: 220 } as const

function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussian(rng: () => number): number {
  // Box-Muller transform.
  const u = Math.max(1e-9, rng())
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * The "ground truth" delay physics the model must rediscover.
 *
 * delay = signal cycle loss + queue discharge + incident blockage + weather penalty
 * Cycle loss grows with saturation (v/c) at that hour; rain reduces capacity and
 * hits long queues disproportionately; a manual/fixed plan wastes extra green time.
 */
export function simulateDelay(input: DelayFeatureInput, blockedLanes: number, rng: () => number): number {
  const hourIndex = historicalIndexForHour(input.hour)
  const arrivalFlow = 0.35 + 0.65 * Math.max(0, input.liveFlowIndex ?? hourIndex)
  const saturation = Math.min(1.35, arrivalFlow * (1 + 0.35 * input.rainIntensity))
  const capacity = 1 - 0.28 * input.rainIntensity - 0.18 * Math.min(2, blockedLanes)

  // Signal cycle loss: 14 s at free flow, growing steeply near saturation.
  const cycleLoss = 14 * (1 + 2.1 * saturation ** 2) / Math.max(0.45, capacity)

  // Queue discharge at ~1.2 m/s, wet roads clear ~15% slower.
  const dischargeSpeed = 1.2 * (1 - 0.2 * input.rainIntensity)
  const queueSeconds = Math.min(420, input.queueMeters / dischargeSpeed)

  const incidentSeconds =
    input.incidentCount === 0
      ? 0
      : Math.min(300, input.incidentWeight * 210) * (1 + 0.25 * Math.min(2, blockedLanes))

  const modePenalty = input.mode === 'manual' ? 1.3 : input.mode === 'fixed' ? 1.14 : 1
  const statusPenalty = input.status === 'offline' ? 1.85 : input.status === 'degraded' ? 1.4 : 1

  // Weekend traffic is lighter but less predictable (higher relative variance).
  const weekendDamping = input.dayOfWeek === 0 || input.dayOfWeek === 6 ? 0.82 : 1

  const base =
    (cycleLoss + queueSeconds + incidentSeconds) * modePenalty * statusPenalty * weekendDamping

  // Hidden interaction: long queues + rain create spillback beyond the sum of parts.
  const spillback = 0.14 * Math.max(0, input.queueMeters - 250) * input.rainIntensity
  const noise = gaussian(rng) * 7.5

  return Math.max(6, base + spillback + noise)
}

/** Mirrors the rule-based model in lib/traffic-model.ts — used as the ML baseline. */
function heuristicDelay(input: DelayFeatureInput): number {
  const hourIndex = historicalIndexForHour(input.hour)
  const live = input.liveFlowIndex == null ? hourIndex : input.liveFlowIndex
  const blended = 0.55 * hourIndex + 0.45 * live
  const modeFactor = input.mode === 'manual' ? 1.35 : input.mode === 'fixed' ? 1.18 : 1
  const statusFactor = input.status === 'offline' ? 1.9 : input.status === 'degraded' ? 1.45 : 1
  const incidentSeconds = input.incidentCount === 0 ? 0 : input.incidentWeight * 220
  return (
    14 * (1 + 2.2 * blended) * modeFactor * statusFactor +
    Math.min(400, input.queueMeters / 1.2) +
    incidentSeconds
  )
}

export function buildDelayDataset(seed = 20260824, count = 4200): DelayDataset {
  const rng = mulberry32(seed)
  const samples: DelaySample[] = []
  const queueAnchors = [60, 120, 180, 260, 340, 420, 520, 640, 800]

  for (let i = 0; i < count; i++) {
    // Sample realistic hour-of-day and day-of-week distributions.
    const hour = Math.floor(rng() * 24)
    const dayOfWeek = Math.floor(rng() * 7)
    const historicalIndex = historicalIndexForHour(hour + rng())

    // Queue length correlates with the hour, plus junction-to-junction variance.
    const baseQueue = queueAnchors[Math.floor(rng() * queueAnchors.length)]
    const queueMeters = Math.round(Math.max(0, baseQueue * (0.55 + 0.9 * historicalIndex) * (0.6 + rng() * 0.9)))

    const modeRoll = rng()
    const mode = modeRoll < 0.68 ? 'adaptive' : modeRoll < 0.88 ? 'fixed' : 'manual'
    const statusRoll = rng()
    const status = statusRoll < 0.8 ? 'online' : statusRoll < 0.93 ? 'degraded' : 'offline'

    const incidentRoll = rng()
    const incidentCount = incidentRoll < 0.6 ? 0 : incidentRoll < 0.85 ? 1 : 2
    const severities = ['low', 'medium', 'high'] as const
    const incidentWeight =
      incidentCount === 0
        ? 0
        : Array.from({ length: incidentCount }, () => {
            const pick = severities[Math.floor(rng() * severities.length)]
            return pick === 'high' ? 1 : pick === 'medium' ? 0.7 : 0.35
          }).reduce((a, b) => a + b, 0)

    const rainIntensity = rng() < 0.72 ? 0 : Math.round(rng() * 100) / 100
    const liveNoise = gaussian(rng) * 0.07
    const liveFlowIndex = Math.min(1, Math.max(0, historicalIndex + liveNoise))

    const input: DelayFeatureInput = {
      hour,
      dayOfWeek,
      queueMeters,
      mode,
      status,
      incidentWeight,
      incidentCount,
      liveFlowIndex,
      rainIntensity,
    }
    const blockedLanes = incidentCount === 0 ? 0 : Math.min(2, Math.floor(rng() * (incidentCount + 1)))

    samples.push({
      input,
      target: Math.round(simulateDelay(input, blockedLanes, rng) * 10) / 10,
      heuristic: Math.round(heuristicDelay(input) * 10) / 10,
      blockedLanes,
    })
  }

  return {
    samples,
    seed,
    generatedAt: new Date().toISOString(),
    description:
      'Simulated 15-minute junction observations following queue-discharge / saturation-flow dynamics, with wet-weather capacity loss, incident lane blockage, signal-plan penalties, weekend damping and Gaussian observation noise (σ≈7.5 s).',
  }
}

export function toMatrices(samples: DelaySample[]) {
  return {
    X: samples.map((s) => toVector(encodeDelayFeatures(s.input))),
    y: samples.map((s) => s.target),
    heuristic: samples.map((s) => s.heuristic),
  }
}
