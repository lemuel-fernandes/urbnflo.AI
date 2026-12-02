/**
 * Bangalore congestion time-of-day profile.
 *
 * Pure data + helpers with no I/O so both the routing model and the ML
 * feature encoder can share the exact same historical curve.
 */

export type CongestionLevel = 'free' | 'light' | 'moderate' | 'heavy' | 'severe'

/**
 * Hour-of-day congestion multipliers modelled on Bangalore's traffic patterns
 * (morning peak ~9am, evening peak ~6:30pm, quiet overnight). Index = hour.
 */
export const HISTORICAL_PROFILE = [
  0.30, 0.22, 0.16, 0.12, 0.15, 0.28, 0.52, 0.78, 0.94, 1.0, 0.88, 0.74, 0.7, 0.72, 0.7, 0.68,
  0.76, 0.9, 1.0, 0.96, 0.82, 0.68, 0.52, 0.38,
] as const

export function historicalIndexForHour(hourOfDay: number): number {
  const hour = ((hourOfDay % 24) + 24) % 24
  const i0 = Math.floor(hour) % 24
  const i1 = (i0 + 1) % 24
  const frac = hour - Math.floor(hour)
  // Linear interpolation between hourly samples keeps the curve smooth.
  return HISTORICAL_PROFILE[i0] * (1 - frac) + HISTORICAL_PROFILE[i1] * frac
}

export function historicalCongestion(date = new Date()): { index: number; label: string } {
  const hour = date.getHours() + date.getMinutes() / 60
  const index = historicalIndexForHour(hour)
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

/** Typical queue (metres) a signalised junction holds at a given congestion index. */
export function expectedQueueMeters(index: number): number {
  return Math.round(Math.max(0, index) * 480)
}
