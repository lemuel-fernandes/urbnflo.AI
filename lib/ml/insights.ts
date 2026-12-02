/**
 * City-level AI insights: risk ranking, hotspot clustering (DBSCAN),
 * anomaly surfacing and model-driven recommendations.
 */
import { haversineKm } from '@/lib/services'
import {
  detectAnomalies,
  predictJunctionDelay,
  simulateWhatIf,
  type IncidentSnapshot,
  type JunctionAnomaly,
  type JunctionDelayPrediction,
  type JunctionSnapshot,
  type PredictionContext,
} from '@/lib/ml/predict'
import { getMl } from '@/lib/ml/registry'
import { historicalCongestion } from '@/lib/traffic-profile'

export type Hotspot = {
  id: string
  lat: number
  lon: number
  incidentCount: number
  severityMix: Record<string, number>
  riskScore: number
  label: string
  sampleTitles: string[]
}

export type Recommendation = {
  id: string
  title: string
  detail: string
  priority: 'high' | 'medium' | 'low'
  expectedSavingSeconds: number
  junctionId?: string
}

export type CityInsights = {
  generatedAt: string
  model: { algorithm: string; testMae: number; testR2: number; trainedAt: string }
  trafficBasis: { label: string; historicalIndex: number; liveFlowIndex: number | null }
  cityRisk: { score: number; level: 'low' | 'moderate' | 'high' | 'critical'; summary: string }
  rankings: JunctionDelayPrediction[]
  anomalies: JunctionAnomaly[]
  hotspots: Hotspot[]
  recommendations: Recommendation[]
  dataSource: 'database' | 'catalog'
}

type IncidentWithTitle = IncidentSnapshot & { title: string }

/**
 * Density-based spatial clustering (DBSCAN) over open incidents.
 * eps in km, minPts = minimum incidents to call a cluster.
 */
export function clusterIncidents(
  incidents: IncidentWithTitle[],
  epsKm = 1.5,
  minPts = 2,
): Hotspot[] {
  const open = incidents.filter((incident) => incident.status !== 'resolved')
  const labels = new Array<number>(open.length).fill(-1)
  let clusterId = 0

  const neighboursOf = (index: number) =>
    open
      .map((other, otherIndex) => ({ other, otherIndex }))
      .filter(({ other }) => haversineKm(open[index], other) <= epsKm)
      .map(({ otherIndex }) => otherIndex)

  for (let i = 0; i < open.length; i++) {
    if (labels[i] !== -1) continue
    const neighbours = neighboursOf(i)
    if (neighbours.length < minPts) {
      labels[i] = -1 // noise
      continue
    }
    labels[i] = clusterId
    const queue = [...neighbours]
    while (queue.length > 0) {
      const current = queue.pop()!
      if (labels[current] === -1 && neighboursOf(current).length >= minPts) {
        labels[current] = clusterId
      }
      if (labels[current] !== -1) continue
      labels[current] = clusterId
      for (const candidate of neighboursOf(current)) {
        if (labels[candidate] === -1) queue.push(candidate)
      }
    }
    clusterId++
  }

  const hotspots: Hotspot[] = []
  for (let id = 0; id < clusterId; id++) {
    const members = open.filter((_, index) => labels[index] === id)
    if (members.length === 0) continue
    const lat = members.reduce((sum, member) => sum + member.lat, 0) / members.length
    const lon = members.reduce((sum, member) => sum + member.lon, 0) / members.length
    const severityMix: Record<string, number> = { low: 0, medium: 0, high: 0 }
    for (const member of members) severityMix[member.severity] = (severityMix[member.severity] ?? 0) + 1
    const riskScore = Math.min(
      100,
      Math.round(members.length * 12 + (severityMix.high ?? 0) * 18 + (severityMix.medium ?? 0) * 8),
    )
    hotspots.push({
      id: `hotspot-${id + 1}`,
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      incidentCount: members.length,
      severityMix,
      riskScore,
      label: members[0]?.title ? `${members[0].title} cluster` : `Cluster ${id + 1}`,
      sampleTitles: members.slice(0, 4).map((member) => member.title),
    })
  }
  return hotspots.sort((a, b) => b.riskScore - a.riskScore)
}

function riskLevel(score: number): 'low' | 'moderate' | 'high' | 'critical' {
  if (score >= 75) return 'critical'
  if (score >= 55) return 'high'
  if (score >= 35) return 'moderate'
  return 'low'
}

export function buildInsights(
  junctions: JunctionSnapshot[],
  incidents: IncidentWithTitle[],
  context: PredictionContext,
  dataSource: 'database' | 'catalog',
): CityInsights {
  const bundle = getMl()
  const at = context.at ?? new Date()
  const predictions = junctions
    .map((junction) => predictJunctionDelay(junction, context))
    .sort((a, b) => b.delaySeconds - a.delaySeconds)
  const anomalies = detectAnomalies(junctions, context)
  const hotspots = clusterIncidents(incidents)

  const recommendations: Recommendation[] = []
  for (const junction of junctions.slice(0, 12)) {
    const current = predictJunctionDelay(junction, context)
    const candidates = [
      current.incidentCount > 0
        ? simulateWhatIf(junction, context, { clearedIncidents: true })
        : null,
      junction.mode !== 'adaptive'
        ? simulateWhatIf(junction, context, { mode: 'adaptive' })
        : null,
      junction.status !== 'online'
        ? simulateWhatIf(junction, context, { status: 'online' })
        : null,
    ].filter((scenario): scenario is NonNullable<typeof scenario> => scenario !== null)

    const best = candidates.sort((a, b) => b.savingSeconds - a.savingSeconds)[0]
    if (!best || best.savingSeconds < 20) continue
    recommendations.push({
      id: `rec-${junction.id}`,
      title: `${junction.name}: ${best.action}`,
      detail: `${best.rationale} That is roughly ${best.savingMinutes} min saved per vehicle crossing.`,
      priority: best.savingSeconds >= 90 ? 'high' : best.savingSeconds >= 45 ? 'medium' : 'low',
      expectedSavingSeconds: best.savingSeconds,
      junctionId: junction.id,
    })
  }
  recommendations.sort((a, b) => b.expectedSavingSeconds - a.expectedSavingSeconds)

  const topDelay = predictions[0]?.delaySeconds ?? 0
  const openHigh = incidents.filter((incident) => incident.status !== 'resolved' && incident.severity === 'high').length
  const averageTopDelay =
    predictions.slice(0, 4).reduce((sum, prediction) => sum + prediction.delaySeconds, 0) /
    Math.max(1, Math.min(4, predictions.length))
  // Weighted across the worst junctions, high-severity incidents and live flow.
  // Normalised on a 12-minute worst-junction delay so the score does not pin at
  // 100 on every ordinary peak.
  const rawRisk = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        (Math.min(720, averageTopDelay) / 720) * 60 +
          Math.min(6, openHigh) * 6 +
          (context.liveFlowIndex ?? 0) * 15,
      ),
    ),
  )
  const historical = historicalCongestion(at)

  return {
    generatedAt: at.toISOString(),
    model: {
      algorithm: bundle.delay.algorithm,
      testMae: bundle.evaluation.test.mae,
      testR2: bundle.evaluation.test.r2,
      trainedAt: bundle.delay.trainedAt,
    },
    trafficBasis: {
      label: historical.label,
      historicalIndex: Math.round(historical.index * 100),
      liveFlowIndex: context.liveFlowIndex == null ? null : Math.round(context.liveFlowIndex * 100),
    },
    cityRisk: {
      score: rawRisk,
      level: riskLevel(rawRisk),
      summary: `${historical.label}: top junction ${predictions[0]?.name ?? 'n/a'} at ${predictions[0]?.delayMinutes ?? 0} min predicted delay, ${openHigh} high-severity open incident(s), ${hotspots.length} incident hotspot(s).`,
    },
    rankings: predictions,
    anomalies,
    hotspots,
    recommendations: recommendations.slice(0, 6),
    dataSource,
  }
}
