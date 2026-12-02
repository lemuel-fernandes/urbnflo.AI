'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, BrainCircuit, Clock3, Gauge, MapPin, Sparkles, Zap } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { BarList, ForecastChart, TrainingCurve } from '@/components/charts/charts'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { Role } from '@/lib/types'

// --- API payloads -----------------------------------------------------------
// These mirror the JSON returned by app/api/ml/*. Kept structural (no server
// imports) so the client bundle never pulls in the model code.

type ForecastPoint = {
  at: string
  hour: number
  delaySeconds: number
  delayMinutes: number
  congestionIndex: number
  level: string
  low: number
  high: number
}

type Ranking = {
  junctionId: string
  name: string
  lat: number
  lon: number
  delaySeconds: number
  delayMinutes: number
  congestionIndex: number
  level: string
  queueMeters: number
  incidentCount: number
  idealDelaySeconds: number
}

type Anomaly = {
  junctionId: string
  name: string
  delaySeconds: number
  expectedDelaySeconds: number
  zScore: number
  direction: 'worse' | 'better'
  explanation: string
}

type Hotspot = {
  id: string
  lat: number
  lon: number
  incidentCount: number
  severityMix: Record<string, number>
  riskScore: number
  label: string
  sampleTitles: string[]
}

type Recommendation = {
  id: string
  title: string
  detail: string
  priority: 'high' | 'medium' | 'low'
  expectedSavingSeconds: number
  junctionId?: string
}

type InsightsResponse = {
  generatedAt: string
  model: { algorithm: string; testMae: number; testR2: number; trainedAt: string }
  trafficBasis: { label: string; historicalIndex: number; liveFlowIndex: number | null }
  cityRisk: { score: number; level: 'low' | 'moderate' | 'high' | 'critical'; summary: string }
  rankings: Ranking[]
  anomalies: Anomaly[]
  hotspots: Hotspot[]
  recommendations: Recommendation[]
  dataSource: 'database' | 'catalog'
  forecast: {
    junctionId: string
    junctionName: string
    narrative: string
    points: ForecastPoint[]
  } | null
  traffic: { speedKph: number | null; freeFlowKph: number | null; live: boolean; source: string }
  warning?: string
}

type ForecastResponse = {
  junctionId: string
  name: string
  hours: number
  points: ForecastPoint[]
  peak: ForecastPoint | null
  narrative: string
  now: Ranking
  model: { algorithm: string; testMae: number; testR2: number; residualSeconds: number; trainedAt: string }
  dataSource: 'database' | 'catalog'
  warning?: string
}

type RegressionMetrics = { n: number; mae: number; rmse: number; r2: number; mape: number; bias: number }

type ModelCardResponse = {
  task: string
  algorithm: string
  version: string
  trainedAt: string
  trainingMs: number
  featureCount: number
  features: string[]
  hyperparameters: Record<string, number | string>
  dataset: {
    samples: number
    train: number
    validation: number
    test: number
    seed: number
    generatedAt: string
    description: string
  }
  evaluation: {
    train: RegressionMetrics
    validation: RegressionMetrics
    test: RegressionMetrics
    baselines: {
      meanPredictor: RegressionMetrics
      ruleBasedHeuristic: RegressionMetrics
      improvementVsHeuristicPct: number
    }
  }
  featureImportance: { feature: string; gain: number; share: number }[]
  trainingCurve: { iteration: number; trainMae: number; valMae: number }[]
  residualSeconds: number
  triage: {
    algorithm: string
    trainedAt: string
    corpus: { total: number; train: number; test: number; source: string; seed: number }
    metrics: { kind: ClassificationReport; severity: ClassificationReport }
    vocabularySize: number
  }
  copilot: { llmEnabled: boolean; provider: string; model: string | null; fallback: string }
}

type ClassificationReport = {
  n: number
  accuracy: number
  macroF1: number
  perClass: { label: string; precision: number; recall: number; f1: number; support: number }[]
}

type TriageResult = {
  kind: string
  kindConfidence: number
  kindDistribution: { label: string; probability: number }[]
  severity: string
  severityConfidence: number
  severityDistribution: { label: string; probability: number }[]
  clearanceMinutes: number
  recommendedUnit: string
  signals: string[]
  model: { algorithm: string; accuracy: number; corpusSize: number }
  fallback: boolean
}

const REFRESH_MS = 60_000
const HOUR_OPTIONS = [12, 24, 36, 48]
const SAMPLE_TRIAGE =
  'Two cars collided near Silk Board Junction during evening rush, one lane blocked and traffic is slowing down, minor injuries reported.'

function levelColor(level: string): string {
  if (level === 'severe') return '#fb5b55'
  if (level === 'heavy') return '#f6b94c'
  if (level === 'moderate') return '#38bdf8'
  return '#42d6a0'
}

function minutes(seconds: number): string {
  return `${Math.round((seconds / 60) * 10) / 10} min`
}

function percent(value: number | null | undefined): string {
  return value == null ? 'live feed off' : `${value}%`
}

function clock(value: string): string {
  try {
    return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return '—'
  }
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  const data = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status}).`)
  return data
}

export function InsightsDashboard({ userName, role }: { userName: string; role: Role }) {
  return (
    <DashboardShell role={role} userName={userName}>
      <InsightsBody role={role} />
    </DashboardShell>
  )
}

function InsightsBody({ role }: { role: Role }) {
  const [insights, setInsights] = useState<InsightsResponse | null>(null)
  const [card, setCard] = useState<ModelCardResponse | null>(null)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [junctionId, setJunctionId] = useState('')
  const [hours, setHours] = useState(24)
  const [loading, setLoading] = useState(true)
  const [forecastLoading, setForecastLoading] = useState(false)
  const [retraining, setRetraining] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadInsights = useCallback(async () => {
    const data = await getJson<InsightsResponse>('/api/ml/insights')
    setInsights(data)
    return data
  }, [])

  const loadCard = useCallback(async () => {
    const data = await getJson<ModelCardResponse>('/api/ml/model')
    setCard(data)
    return data
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [data] = await Promise.all([loadInsights(), loadCard()])
      setError('')
      setJunctionId((current) => current || data.forecast?.junctionId || data.rankings[0]?.junctionId || '')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load AI insights.')
    } finally {
      setLoading(false)
    }
  }, [loadInsights, loadCard])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      loadInsights().catch(() => undefined)
      loadCard().catch(() => undefined)
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh, loadInsights, loadCard])

  // Forecast for the selected junction / horizon.
  useEffect(() => {
    if (!junctionId) return
    let cancelled = false
    setForecastLoading(true)
    getJson<ForecastResponse>(`/api/ml/forecast?junctionId=${encodeURIComponent(junctionId)}&hours=${hours}`)
      .then((data) => {
        if (!cancelled) setForecast(data)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load the forecast.')
      })
      .finally(() => {
        if (!cancelled) setForecastLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [junctionId, hours])

  async function retrain() {
    setRetraining(true)
    setNotice('')
    setError('')
    try {
      const response = await fetch('/api/ml/train', { method: 'POST' })
      const data = (await response.json()) as { error?: string; trainingMs?: number; trees?: number; evaluation?: { test: RegressionMetrics } }
      if (!response.ok) throw new Error(data.error ?? 'Retraining failed.')
      await Promise.all([loadCard(), loadInsights()])
      if (junctionId) {
        setForecast(await getJson<ForecastResponse>(`/api/ml/forecast?junctionId=${encodeURIComponent(junctionId)}&hours=${hours}`))
      }
      setNotice(
        `Model retrained in ${data.trainingMs} ms across ${data.trees} trees: held-out MAE ${data.evaluation?.test.mae ?? '—'} s.`,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Retraining failed.')
    } finally {
      setRetraining(false)
    }
  }

  const chartPoints = useMemo(
    () => (forecast?.points ?? insights?.forecast?.points ?? []).map((point) => ({
      hour: point.hour,
      delaySeconds: point.delaySeconds,
      low: point.low,
      high: point.high,
    })),
    [forecast, insights],
  )
  const forecastNarrative = forecast?.narrative ?? insights?.forecast?.narrative ?? ''
  const peak = forecast?.peak ?? null

  const markers: MapMarker[] = useMemo(() => {
    if (!insights) return []
    const junctionMarkers = insights.rankings.slice(0, 10).map<MapMarker>((ranking) => ({
      id: ranking.junctionId,
      lng: ranking.lon,
      lat: ranking.lat,
      color: levelColor(ranking.level),
      label: `${ranking.name}: ${ranking.delayMinutes} min predicted delay (${ranking.level}, queue ${ranking.queueMeters} m)`,
      kind: 'junction',
    }))
    const hotspotMarkers = insights.hotspots.map<MapMarker>((hotspot) => ({
      id: hotspot.id,
      lng: hotspot.lon,
      lat: hotspot.lat,
      color: '#a78bfa',
      label: `${hotspot.label}: ${hotspot.incidentCount} incident(s), risk ${hotspot.riskScore}/100`,
      kind: 'hotspot',
    }))
    return [...junctionMarkers, ...hotspotMarkers]
  }, [insights])

  const analysisTime = insights ? clock(insights.generatedAt) : '—'

  return (
    <>
      <PageIntro
        title="AI insights"
        description="Predicted junction delays, forecasts, anomalies and recommended interventions."
        action="Re-run analysis"
        onAction={() => void refresh()}
        actionPending={loading}
      />

      {insights?.warning && <Notice tone="error">{insights.warning}</Notice>}
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric
          icon={BrainCircuit}
          label="City risk score"
          value={insights ? `${insights.cityRisk.score}/100` : '—'}
          detail={insights ? insights.cityRisk.level.toUpperCase() : 'Loading model output'}
        />
        <Metric
          icon={Gauge}
          label="Worst junction now"
          value={insights?.rankings[0] ? `${insights.rankings[0].delayMinutes} min` : '—'}
          detail={insights?.rankings[0]?.name ?? 'Awaiting junctions'}
        />
        <Metric
          icon={Activity}
          label="Model test MAE"
          value={insights ? `${insights.model.testMae} s` : '—'}
          detail={insights ? `R² ${insights.model.testR2} · ${insights.model.algorithm}` : 'Held-out error'}
        />
        <Metric
          icon={Clock3}
          label="Forecast peak"
          value={peak ? `${peak.delayMinutes} min` : '—'}
          detail={peak ? `Around ${String(peak.hour).padStart(2, '0')}:00 · ${peak.level}` : `Analysis ${analysisTime}`}
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Delay forecast</h2>
              <p className="mt-1 text-[10px] text-foreground/35">
                Gradient-boosted forecast with an 80% prediction interval from held-out residuals.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={junctionId}
                onChange={(event) => setJunctionId(event.target.value)}
                aria-label="Junction"
                className="max-w-[190px] rounded-lg border border-border bg-foreground/3 px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-brand"
              >
                {(insights?.rankings ?? []).map((ranking) => (
                  <option key={ranking.junctionId} value={ranking.junctionId}>
                    {ranking.name}
                  </option>
                ))}
              </select>
              <select
                value={hours}
                onChange={(event) => setHours(Number(event.target.value))}
                aria-label="Forecast horizon"
                className="rounded-lg border border-border bg-foreground/3 px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-brand"
              >
                {HOUR_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}h
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3">
            {chartPoints.length > 1 ? (
              <ForecastChart points={chartPoints} height={190} />
            ) : (
              <p className="py-10 text-center text-xs text-foreground/40">
                {forecastLoading ? 'Running the forecast…' : 'Select a junction to forecast its delay.'}
              </p>
            )}
          </div>
          {forecastNarrative && <p className="mt-2 text-xs text-foreground/60">{forecastNarrative}</p>}
          {forecast && (
            <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-foreground/45">
              <span className="rounded-md border border-border px-2 py-1">{forecast.model.algorithm}</span>
              <span className="rounded-md border border-border px-2 py-1">test MAE {forecast.model.testMae} s</span>
              <span className="rounded-md border border-border px-2 py-1">±{Math.round(forecast.model.residualSeconds)} s residual</span>
              <span className="rounded-md border border-border px-2 py-1">data: {forecast.dataSource}</span>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Junction risk ranking</h2>
            <span className="text-[10px] text-foreground/35">{analysisTime}</span>
          </div>
          <div className="mt-3">
            <BarList
              items={(insights?.rankings ?? []).slice(0, 6).map((ranking) => ({
                label: ranking.name,
                value: ranking.delaySeconds,
                hint: `${ranking.queueMeters} m queue · index ${ranking.congestionIndex}/100 · ${ranking.incidentCount} nearby incident(s)`,
              }))}
              valueLabel={(value) => minutes(value)}
            />
          </div>
          <div className="mt-4 rounded-lg border border-border bg-foreground/2 p-3 text-[11px] text-foreground/55">
            <div className="flex items-center gap-2 text-foreground/75">
              <Zap size={13} className="text-brand" />
              {insights ? `${insights.trafficBasis.label}` : 'Traffic basis'}
            </div>
            <p className="mt-1">
              Historical index {percent(insights?.trafficBasis.historicalIndex)} · live flow{' '}
              {percent(insights?.trafficBasis.liveFlowIndex)}
              {insights?.traffic.speedKph != null
                ? ` · ${insights.traffic.speedKph} km/h against ${insights.traffic.freeFlowKph} km/h free flow`
                : ''}
              .
            </p>
          </div>
        </section>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Anomalies</h2>
            <span className="text-[10px] text-foreground/35">z-score on model residuals (σ ≥ 2)</span>
          </div>
          <div className="mt-3 space-y-2">
            {(insights?.anomalies ?? []).slice(0, 5).map((anomaly) => (
              <div key={anomaly.junctionId} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={13} className={anomaly.direction === 'worse' ? 'text-err' : 'text-brand'} />
                  <span className="text-xs font-medium">{anomaly.name}</span>
                  <span className={`ml-auto text-[10px] ${anomaly.direction === 'worse' ? 'text-err' : 'text-brand-em'}`}>
                    {anomaly.zScore > 0 ? '+' : ''}
                    {anomaly.zScore}σ
                  </span>
                </div>
                <p className="mt-1 text-[10px] text-foreground/40">{anomaly.explanation}</p>
              </div>
            ))}
            {insights && insights.anomalies.length === 0 && (
              <p className="text-xs text-foreground/40">No junction is outside its expected range right now.</p>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recommended interventions</h2>
            <span className="text-[10px] text-foreground/35">model counterfactuals</span>
          </div>
          <div className="mt-3 space-y-2">
            {(insights?.recommendations ?? []).map((recommendation) => (
              <div key={recommendation.id} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium">{recommendation.title}</span>
                  <StatusBadge value={recommendation.priority} />
                  <span className="ml-auto text-[10px] text-brand-em">{minutes(recommendation.expectedSavingSeconds)} saved</span>
                </div>
                <p className="mt-1 text-[10px] text-foreground/40">{recommendation.detail}</p>
              </div>
            ))}
            {insights && insights.recommendations.length === 0 && (
              <p className="text-xs text-foreground/40">
                Every junction is already running its best modelled signal plan: no action clears the 20 s threshold.
              </p>
            )}
          </div>
        </section>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <UrbanFlowMap
          heading="Risk and hotspot map"
          subheading="Junction markers are coloured by predicted congestion; violet markers are DBSCAN incident clusters"
          markers={markers}
          className="h-[400px] min-h-[400px]"
        />

        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2">
            <MapPin size={14} className="text-brand" />
            <h2 className="text-sm font-semibold">Incident hotspots</h2>
          </div>
          <p className="mt-1 text-[10px] text-foreground/35">DBSCAN clusters of open reports within 1.5 km.</p>
          <div className="mt-3 space-y-2">
            {(insights?.hotspots ?? []).map((hotspot) => (
              <div key={hotspot.id} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium">{hotspot.label}</span>
                  <span className="ml-auto text-[10px] text-warn">risk {hotspot.riskScore}/100</span>
                </div>
                <p className="mt-1 text-[10px] text-foreground/40">
                  {hotspot.incidentCount} incident(s) · {hotspot.lat.toFixed(4)}, {hotspot.lon.toFixed(4)} ·{' '}
                  {Object.entries(hotspot.severityMix)
                    .filter(([, count]) => count > 0)
                    .map(([severity, count]) => `${count} ${severity}`)
                    .join(', ')}
                </p>
                {hotspot.sampleTitles.length > 0 && (
                  <p className="mt-1 text-[10px] text-foreground/30">{hotspot.sampleTitles.join(' · ')}</p>
                )}
              </div>
            ))}
            {insights && insights.hotspots.length === 0 && (
              <p className="text-xs text-foreground/40">No spatial clustering: open reports are isolated.</p>
            )}
          </div>
        </section>
      </div>

      {card && (
        <section className="mt-5 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <BrainCircuit size={15} className="text-brand" />
                <h2 className="text-sm font-semibold">Model card</h2>
                <span className="rounded-md border border-border px-1.5 py-0.5 text-[10px] text-foreground/50">{card.version}</span>
              </div>
              <p className="mt-1 text-[10px] text-foreground/35">
                {card.algorithm} · {card.featureCount} features · trained {clock(card.trainedAt)} in {card.trainingMs} ms
              </p>
            </div>
            {role === 'admin' && (
              <button
                type="button"
                onClick={() => void retrain()}
                disabled={retraining}
                className="rounded-lg border border-border px-3 py-2 text-xs text-foreground/65 transition hover:border-brand/50 disabled:opacity-50"
              >
                {retraining ? 'Retraining…' : 'Retrain model'}
              </button>
            )}
          </div>

          <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-foreground/40">Held-out evaluation</h3>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-[10px] uppercase tracking-wider text-foreground/35">
                    <tr>
                      <th className="py-1.5 pr-3">Split</th>
                      <th className="py-1.5 pr-3">MAE (s)</th>
                      <th className="py-1.5 pr-3">RMSE (s)</th>
                      <th className="py-1.5 pr-3">R²</th>
                      <th className="py-1.5">Bias (s)</th>
                    </tr>
                  </thead>
                  <tbody className="text-foreground/65">
                    {(['train', 'validation', 'test'] as const).map((split) => (
                      <tr key={split} className="border-t border-border">
                        <td className="py-1.5 pr-3 capitalize">{split}</td>
                        <td className="py-1.5 pr-3">{card.evaluation[split].mae}</td>
                        <td className="py-1.5 pr-3">{card.evaluation[split].rmse}</td>
                        <td className="py-1.5 pr-3">{card.evaluation[split].r2}</td>
                        <td className="py-1.5">{card.evaluation[split].bias}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-foreground/40">Baselines (test split)</h3>
              <div className="mt-2 space-y-1.5 text-[11px] text-foreground/60">
                <div className="flex justify-between rounded-md border border-border px-2.5 py-1.5">
                  <span>Rule-based heuristic (no learning)</span>
                  <span>MAE {card.evaluation.baselines.ruleBasedHeuristic.mae} s</span>
                </div>
                <div className="flex justify-between rounded-md border border-border px-2.5 py-1.5">
                  <span>Mean predictor</span>
                  <span>MAE {card.evaluation.baselines.meanPredictor.mae} s</span>
                </div>
                <div className="flex justify-between rounded-md border border-brand/30 bg-brand/5 px-2.5 py-1.5 text-brand-em">
                  <span>Improvement vs heuristic</span>
                  <span>{card.evaluation.baselines.improvementVsHeuristicPct}%</span>
                </div>
              </div>

              <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-foreground/40">Training data</h3>
              <p className="mt-1 text-[10px] leading-relaxed text-foreground/45">
                {card.dataset.samples.toLocaleString()} samples · {card.dataset.train} train / {card.dataset.validation} validation /{' '}
                {card.dataset.test} test · seed {card.dataset.seed}. {card.dataset.description}
              </p>
            </div>

            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-foreground/40">Feature importance</h3>
              <div className="mt-2">
                <BarList
                  items={card.featureImportance.slice(0, 8).map((feature) => ({
                    label: feature.feature,
                    value: feature.share,
                  }))}
                  valueLabel={(value) => `${value}%`}
                  colorVar="var(--info)"
                />
              </div>

              <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-foreground/40">Training curve</h3>
              <div className="mt-2">
                <TrainingCurve points={card.trainingCurve} />
              </div>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-border bg-foreground/2 p-3">
              <h3 className="text-[11px] font-semibold">Incident triage classifier</h3>
              <p className="mt-1 text-[10px] text-foreground/40">{card.triage.algorithm}</p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <div className="text-[10px] text-foreground/35">Kind accuracy</div>
                  <div className="text-sm font-semibold">{(card.triage.metrics.kind.accuracy * 100).toFixed(1)}%</div>
                  <div className="text-[10px] text-foreground/35">macro F1 {card.triage.metrics.kind.macroF1}</div>
                </div>
                <div>
                  <div className="text-[10px] text-foreground/35">Severity accuracy</div>
                  <div className="text-sm font-semibold">{(card.triage.metrics.severity.accuracy * 100).toFixed(1)}%</div>
                  <div className="text-[10px] text-foreground/35">macro F1 {card.triage.metrics.severity.macroF1}</div>
                </div>
              </div>
              <p className="mt-2 text-[10px] text-foreground/35">
                {card.triage.corpus.total} labelled reports · {card.triage.vocabularySize} TF-IDF tokens
              </p>
            </div>

            <div className="rounded-lg border border-border bg-foreground/2 p-3">
              <h3 className="text-[11px] font-semibold">Deployment status</h3>
              <div className="mt-2 space-y-1.5 text-[11px] text-foreground/60">
                <div className="flex justify-between">
                  <span>Prediction task</span>
                  <span className="text-right text-foreground/70">{card.task}</span>
                </div>
                <div className="flex justify-between">
                  <span>In-process training</span>
                  <span>{card.trainingMs} ms</span>
                </div>
                <div className="flex justify-between">
                  <span>Copilot engine</span>
                  <span>
                    {card.copilot.llmEnabled ? `${card.copilot.provider} · ${card.copilot.model}` : 'deterministic rules'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Fallback</span>
                  <span>{card.copilot.fallback}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      <TriagePlayground />
    </>
  )
}

function TriagePlayground() {
  const [text, setText] = useState(SAMPLE_TRIAGE)
  const [result, setResult] = useState<TriageResult | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function classify() {
    if (text.trim().length < 3) return
    setPending(true)
    setError('')
    try {
      const response = await fetch('/api/ml/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = (await response.json()) as TriageResult & { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Triage failed.')
      setResult(data)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Triage failed.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="mt-5 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2">
        <Sparkles size={15} className="text-brand" />
        <h2 className="text-sm font-semibold">Incident triage playground</h2>
        <span className="ml-auto text-[10px] text-foreground/35">TF-IDF + softmax regression</span>
      </div>
      <p className="mt-1 text-[10px] text-foreground/35">
        The same classifier the report form uses to suggest a category and severity. Nothing is stored.
      </p>
      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="min-h-24 w-full rounded-lg border border-border bg-foreground/3 p-3 text-xs text-foreground outline-none focus:border-brand"
            placeholder="Describe the incident…"
          />
          <button
            type="button"
            onClick={() => void classify()}
            disabled={pending || text.trim().length < 3}
            className="mt-2 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-brand-ink disabled:opacity-60"
          >
            {pending ? 'Classifying…' : 'Classify report'}
          </button>
          {error && <p className="mt-2 text-[10px] text-err">{error}</p>}
        </div>
        <div className="rounded-lg border border-border bg-foreground/2 p-3">
          {result ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge value={result.kind} />
                <StatusBadge value={result.severity} />
                <span className="text-[10px] text-foreground/45">
                  {result.kindConfidence}% kind / {result.severityConfidence}% severity confidence
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <div className="text-[10px] text-foreground/35">Suggested unit</div>
                  <div className="text-foreground/75">{result.recommendedUnit}</div>
                </div>
                <div>
                  <div className="text-[10px] text-foreground/35">Estimated clearance</div>
                  <div className="text-foreground/75">{result.clearanceMinutes} min</div>
                </div>
              </div>
              <div className="mt-2 text-[10px] text-foreground/40">
                Signals: {result.signals.length > 0 ? result.signals.join(', ') : 'none recognised'}
                {result.fallback ? ' · low confidence, the form keeps the manual choice' : ''}
              </div>
            </>
          ) : (
            <p className="text-xs text-foreground/40">Run a report through the classifier to see its decision.</p>
          )}
        </div>
      </div>
    </section>
  )
}
