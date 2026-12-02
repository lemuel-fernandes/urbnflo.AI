/**
 * UrbanFlow copilot.
 *
 * Two answer engines behind one interface:
 *  1. `rules` — a deterministic intent engine that grounds every answer in the
 *     live city state and the trained models. Works offline, no API key.
 *  2. `llm` — the same grounded context is handed to an OpenAI-compatible model
 *     for more natural phrasing when one is configured.
 *
 * Both paths see identical facts, so the copilot cannot invent junction numbers.
 */
import { calculateRoute, geocode, haversineKm } from '@/lib/services'
import { loadCityState, cityFlowIndex, type CityState } from '@/lib/city-state'
import { buildInsights, type CityInsights } from '@/lib/ml/insights'
import { forecastJunction } from '@/lib/ml/predict'
import { getMl } from '@/lib/ml/registry'
import { chatCompletion, llmConfig, type ChatMessage } from '@/lib/llm'

export type CopilotIntent =
  | 'route'
  | 'congestion'
  | 'forecast'
  | 'incidents'
  | 'emergency'
  | 'model'
  | 'fleet'
  | 'help'

export type CopilotAnswer = {
  answer: string
  intent: CopilotIntent
  mode: 'llm' | 'rules'
  suggestions: string[]
  usedLlm: boolean
  facts: string[]
  dataSource: CityState['source']
  responseMs: number
}

const SUGGESTIONS = [
  'Which junctions are worst right now?',
  'Forecast Silk Board for tonight',
  'Route from Koramangala to Bangalore Airport',
  'Nearest hospital to Hebbal',
  'How accurate is the prediction model?',
]

type Facts = {
  state: CityState
  insights: CityInsights
  flow: Awaited<ReturnType<typeof cityFlowIndex>>
}

async function gatherFacts(): Promise<Facts> {
  const [state, flow] = await Promise.all([loadCityState(), cityFlowIndex()])
  const insights = buildInsights(
    state.junctions,
    state.incidents.map((incident) => ({ ...incident, title: incident.title })),
    { incidents: state.incidents, liveFlowIndex: flow.index },
    state.source,
  )
  return { state, insights, flow }
}

function topJunctionLines(facts: Facts, count = 4): string[] {
  return facts.insights.rankings.slice(0, count).map(
    (ranking) =>
      `${ranking.name} — ${ranking.delayMinutes} min predicted delay (${ranking.level}, index ${ranking.congestionIndex}/100, queue ${ranking.queueMeters} m)`,
  )
}

function shortList(items: string[], limit: number): string {
  return items.slice(0, limit).join('; ')
}

async function routeAnswer(message: string, facts: Facts): Promise<{ answer: string; facts: string[] }> {
  // "from A to B", "A to B", "route to B"
  const fromTo = message.match(/from\s+(.+?)\s+to\s+(.+)/i)
  const directTo = message.match(/(?:route|directions?|how do i get|drive|navigate)\s+(?:me\s+)?to\s+(.+)/i)
  const destinationQuery = (fromTo?.[2] ?? directTo?.[1] ?? '').trim()
  if (!destinationQuery) {
    return {
      answer:
        'Tell me the destination and I will estimate the drive — for example “route from Koramangala to Bangalore Airport”. The full junction-aware best path lives on the Plan a route page.',
      facts: [],
    }
  }
  const destination = await geocode(destinationQuery)
  if (!destination) {
    return {
      answer: `I could not find “${destinationQuery}” in Bangalore. Try a landmark, junction or street name.`,
      facts: [],
    }
  }
  const originQuery = fromTo?.[1]?.trim()
  const origin = originQuery ? await geocode(originQuery) : null
  const startPoint = origin ?? { lat: facts.state.junctions[0]?.lat ?? 12.9352, lon: facts.state.junctions[0]?.lon ?? 77.6412 }
  const route = await calculateRoute(startPoint, destination)
  if (!route) {
    return {
      answer: `I located ${destinationQuery} but the routing provider did not return a route. Try again in a moment.`,
      facts: [],
    }
  }
  const nearDestination = facts.insights.rankings
    .map((ranking) => ({ ranking, km: haversineKm(ranking, destination) }))
    .sort((a, b) => a.km - b.km)[0]
  const factsUsed = [
    `Drive ${route.distanceKm} km`,
    `Estimate ${route.durationMinutes} min (${route.source.toUpperCase()}${route.trafficDelayMinutes ? `, ${route.trafficDelayMinutes} min traffic delay` : ''})`,
    nearDestination ? `Nearest monitored junction: ${nearDestination.ranking.name} (${nearDestination.ranking.delayMinutes} min delay)` : '',
  ].filter(Boolean)

  return {
    answer:
      `${originQuery ? `${originQuery} → ` : ''}${destinationQuery}: about ${route.durationMinutes} min for ${route.distanceKm} km ` +
      `(source: ${route.source.toUpperCase()}).` +
      (nearDestination
        ? ` The closest monitored junction is ${nearDestination.ranking.name}, currently predicted at ${nearDestination.ranking.delayMinutes} min delay.`
        : '') +
      ' Open Plan a route for the junction-by-junction best path and live tracking.',
    facts: factsUsed,
  }
}

function congestionAnswer(facts: Facts): { answer: string; facts: string[] } {
  const { insights } = facts
  const lines = topJunctionLines(facts)
  const anomalies = insights.anomalies.filter((anomaly) => anomaly.direction === 'worse').slice(0, 2)
  const speed = facts.flow.speedKph
  return {
    answer:
      `City risk is ${insights.cityRisk.level} (${insights.cityRisk.score}/100) during the ${insights.trafficBasis.label.toLowerCase()}. ` +
      `Average flow speed is ${speed ?? '—'} km/h against ${facts.flow.freeFlowKph ?? '—'} km/h free-flow. ` +
      `Worst monitored junctions: ${lines.join('; ')}.` +
      (anomalies.length
        ? ` Anomaly detector flagged ${anomalies.map((anomaly) => `${anomaly.name} (${anomaly.zScore}σ)`).join(' and ')} — worse than a clean adaptive plan should be.`
        : ''),
    facts: [
      `City risk ${insights.cityRisk.score}/100`,
      `Flow index ${insights.trafficBasis.liveFlowIndex ?? 'n/a'}%`,
      ...lines,
    ],
  }
}

function forecastAnswer(message: string, facts: Facts): { answer: string; facts: string[] } {
  const ranked = facts.insights.rankings
  const requested = facts.state.junctions.find((junction) =>
    message.toLowerCase().includes(junction.name.toLowerCase().split(' ')[0]),
  )
  const junction = requested ?? facts.state.junctions.find((candidate) => candidate.id === ranked[0]?.junctionId) ?? facts.state.junctions[0]
  if (!junction) return { answer: 'No junctions are registered yet.', facts: [] }
  const forecast = forecastJunction(junction, { incidents: facts.state.incidents, liveFlowIndex: facts.flow.index })
  const peak = forecast.peak
  return {
    answer:
      `${forecast.narrative}` +
      (peak
        ? ` Expect roughly ${peak.low / 60 < 1 ? `${peak.low} s` : `${Math.round(peak.low / 60)} min`}–${Math.round(peak.high / 60)} min across the 80% prediction interval.`
        : '') +
      ` The forecast comes from the ${getMl().delay.algorithm.toLowerCase()} model trained on ${getMl().dataset.samples.toLocaleString()} junction observations (test MAE ${getMl().evaluation.test.mae} s).`,
    facts: [
      `Forecast horizon ${forecast.hours}h`,
      `Peak at ${peak ? `${String(peak.hour).padStart(2, '0')}:00` : 'n/a'}`,
      `Model MAE ${getMl().evaluation.test.mae} s`,
    ],
  }
}

function incidentsAnswer(facts: Facts): { answer: string; facts: string[] } {
  const open = facts.state.incidents.filter((incident) => incident.status !== 'resolved')
  const hotspots = facts.insights.hotspots
  const list = open
    .slice(0, 4)
    .map((incident) => `${incident.title} (${incident.severity}${incident.address ? `, ${incident.address}` : ''})`)
  return {
    answer:
      open.length === 0
        ? 'No open incidents on the board right now.'
        : `${open.length} open incident(s): ${list.join('; ')}.` +
          (hotspots.length
            ? ` DBSCAN clustering groups them into ${hotspots.length} hotspot(s); the highest-risk cluster covers ${hotspots[0].incidentCount} incidents near ${hotspots[0].lat.toFixed(3)}, ${hotspots[0].lon.toFixed(3)}.`
            : ' No spatial clustering detected — reports are isolated.'),
    facts: [
      `${open.length} open incidents`,
      `${hotspots.length} hotspots`,
      ...list,
    ],
  }
}

function emergencyAnswer(message: string, facts: Facts): { answer: string; facts: string[] } {
  const lower = message.toLowerCase()
  const kind = lower.includes('fire')
    ? 'fire-station'
    : lower.includes('police')
      ? 'police-station'
      : 'hospital'
  const candidates = facts.state.facilities
    .filter((facility) => facility.kind === kind)
    .map((facility) => ({ facility, km: haversineKm(facility, facts.state.junctions[0] ?? facility) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 3)
  const dial = kind === 'hospital' ? '108' : kind === 'fire-station' ? '101' : '100'
  if (candidates.length === 0) {
    return { answer: `No ${kind.replace('-', ' ')} found in the directory. Dial ${dial} for immediate help.`, facts: [] }
  }
  return {
    answer:
      `Nearest ${kind.replace('-', ' ')} options: ` +
      candidates
        .map(({ facility, km }) => `${facility.name} (${km.toFixed(1)} km straight line${facility.phone ? `, ${facility.phone}` : ''})`)
        .join('; ') +
      `. Tap-to-call and drive-time ranking are in the Emergency contacts panel; national emergency number 112.`,
    facts: candidates.map(({ facility, km }) => `${facility.name} ${km.toFixed(1)} km`),
  }
}

function modelAnswer(facts: Facts): { answer: string; facts: string[] } {
  const bundle = getMl()
  const top = bundle.delay.featureImportance.slice(0, 3).map((feature) => `${feature.feature} (${feature.share}%)`)
  return {
    answer:
      `The delay model is a ${bundle.delay.algorithm} with ${bundle.delay.trees.length} trees. ` +
      `Trained on ${bundle.dataset.samples.toLocaleString()} simulated junction observations, it reaches MAE ${bundle.evaluation.test.mae} s and R² ${bundle.evaluation.test.r2} on held-out data — ` +
      `${bundle.evaluation.baselines.improvementVsHeuristicPct}% lower error than the rule-based baseline (${bundle.evaluation.baselines.ruleBasedHeuristic.mae} s). ` +
      `Top drivers: ${top.join(', ')}. ` +
      `Incident triage uses ${bundle.triage.algorithm} and classifies report type with ${(bundle.triage.metrics.kind.accuracy * 100).toFixed(1)}% accuracy on its test split.`,
    facts: [
      `MAE ${bundle.evaluation.test.mae} s`,
      `R² ${bundle.evaluation.test.r2}`,
      `Triage accuracy ${(bundle.triage.metrics.kind.accuracy * 100).toFixed(1)}%`,
    ],
  }
}

function fleetAnswer(facts: Facts): { answer: string; facts: string[] } {
  const { fleet } = facts.state
  return {
    answer:
      `Fleet: ${fleet.total} vehicles — ${fleet.available} available, ${fleet.enRoute} en route, ${fleet.maintenance} in maintenance. ` +
      `${fleet.ambulances} ambulances, ${fleet.fireEngines} fire engines, ${fleet.patrol} patrol units, ${fleet.crewOnDuty} crew on duty.`,
    facts: [`${fleet.available}/${fleet.total} available`, `${fleet.crewOnDuty} crew on duty`],
  }
}

function helpAnswer(facts: Facts): { answer: string; facts: string[] } {
  return {
    answer:
      'I can answer questions about congestion, forecasts, incidents, emergency facilities, the prediction model and the fleet. Answers use the current city state' +
      (facts.state.source === 'database' ? '.' : ' (junction and facility configuration only because the database is unreachable).') +
      ' Try one of the suggested prompts, or open AI insights for the full model card.',
    facts: [],
  }
}

function detectIntent(message: string): CopilotIntent {
  const lower = message.toLowerCase()
  if (/(route|directions|how do i get|drive to|navigate|distance to|from .* to )/.test(lower)) return 'route'
  if (/(forecast|predict|tonight|later today|next hour|peak|tomorrow)/.test(lower)) return 'forecast'
  if (/(incident|accident|breakdown|flood report|collision|hotspot|crime)/.test(lower)) return 'incidents'
  if (/(hospital|ambulance|fire station|police|emergency|nearest)/.test(lower)) return 'emergency'
  if (/(model|accuracy|mae|r2|r²|train|machine learning|algorithm|ai work)/.test(lower)) return 'model'
  if (/(fleet|vehicle|ambulances|patrol|crew)/.test(lower)) return 'fleet'
  if (/(congest|traffic|worst|busy|queue|signal|junction|now)/.test(lower)) return 'congestion'
  return 'help'
}

async function rulesAnswer(message: string, facts: Facts, intent: CopilotIntent) {
  switch (intent) {
    case 'route':
      return routeAnswer(message, facts)
    case 'forecast':
      return forecastAnswer(message, facts)
    case 'incidents':
      return incidentsAnswer(facts)
    case 'emergency':
      return emergencyAnswer(message, facts)
    case 'model':
      return modelAnswer(facts)
    case 'fleet':
      return fleetAnswer(facts)
    case 'congestion':
      return congestionAnswer(facts)
    default:
      return helpAnswer(facts)
  }
}

function buildGroundingContext(facts: Facts): string {
  const bundle = getMl()
  return [
    `Time: ${new Date().toISOString()} (Asia/Kolkata local hour ${new Date().getHours()})`,
    `Traffic flow: ${facts.flow.speedKph ?? 'n/a'} km/h current vs ${facts.flow.freeFlowKph ?? 'n/a'} km/h free flow (${facts.flow.source})`,
    `City congestion index: ${facts.insights.trafficBasis.historicalIndex}% historical, ${facts.insights.trafficBasis.liveFlowIndex ?? 'n/a'}% live`,
    `City risk: ${facts.insights.cityRisk.score}/100 (${facts.insights.cityRisk.level})`,
    `Junctions (predicted delay now): ${facts.insights.rankings
      .slice(0, 8)
      .map((ranking) => `${ranking.name}=${ranking.delayMinutes}min/${ranking.level}/queue ${ranking.queueMeters}m`)
      .join('; ')}`,
    `Open incidents: ${facts.state.incidents
      .filter((incident) => incident.status !== 'resolved')
      .map((incident) => `${incident.title} [${incident.severity}]${incident.address ? ` @ ${incident.address}` : ''}`)
      .join('; ') || 'none'}`,
    `Incident hotspots: ${facts.insights.hotspots.map((hotspot) => `${hotspot.incidentCount} near ${hotspot.lat},${hotspot.lon}`).join('; ') || 'none'}`,
    `Recommended actions: ${facts.insights.recommendations.map((recommendation) => recommendation.title).join('; ') || 'none'}`,
    `Fleet: ${facts.state.fleet.available}/${facts.state.fleet.total} available, ${facts.state.fleet.crewOnDuty} crew on duty`,
    `Delay model: ${bundle.delay.algorithm}, test MAE ${bundle.evaluation.test.mae}s, R² ${bundle.evaluation.test.r2}, beat heuristic by ${bundle.evaluation.baselines.improvementVsHeuristicPct}%`,
    `Emergency facilities: ${facts.state.facilities
      .slice(0, 8)
      .map((facility) => `${facility.name} (${facility.kind}${facility.phone ? `, ${facility.phone}` : ''})`)
      .join('; ')}`,
  ].join('\n')
}

export async function askCopilot(
  message: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
): Promise<CopilotAnswer> {
  const startedAt = Date.now()
  const trimmed = message.trim().slice(0, 600)
  const facts = await gatherFacts()
  const intent = detectIntent(trimmed)
  const local = await rulesAnswer(trimmed, facts, intent)

  const config = llmConfig()
  if (config.apiKey) {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          'You are the UrbanFlow AI copilot for a Bangalore traffic command center. Answer in 2-4 short sentences using ONLY the live facts below. ' +
          'Quote specific numbers when relevant. If the facts do not contain the answer, say what the user should check in the dashboard. Never invent junctions, incidents or metrics.\n\nLIVE FACTS:\n' +
          buildGroundingContext(facts),
      },
      ...history.slice(-6).map<ChatMessage>((entry) => ({ role: entry.role, content: entry.content.slice(0, 600) })),
      { role: 'user', content: trimmed },
    ]
    const answer = await chatCompletion(messages)
    if (answer) {
      return {
        answer,
        intent,
        mode: 'llm',
        suggestions: SUGGESTIONS,
        usedLlm: true,
        facts: local.facts,
        dataSource: facts.state.source,
        responseMs: Date.now() - startedAt,
      }
    }
  }

  return {
    answer: local.answer,
    intent,
    mode: 'rules',
    suggestions: SUGGESTIONS,
    usedLlm: false,
    facts: local.facts,
    dataSource: facts.state.source,
    responseMs: Date.now() - startedAt,
  }
}

/** Compact snapshot for the copilot's "connected to" badge. */
export function copilotStatus() {
  const config = llmConfig()
  const bundle = getMl()
  return {
    llm: { enabled: Boolean(config.apiKey), provider: config.provider, model: config.model || null },
    model: {
      algorithm: bundle.delay.algorithm,
      testMae: bundle.evaluation.test.mae,
      testR2: bundle.evaluation.test.r2,
      trainedAt: bundle.delay.trainedAt,
    },
  }
}
