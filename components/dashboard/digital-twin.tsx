'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Activity, AlertTriangle, Clock3, Gauge, MapPin, Pause, Play, Radio, Route, Zap } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import { ThemeToggle } from '@/components/theme-toggle'
import type { Role } from '@/lib/types'

type TwinCell = {
  id: string
  lat: number
  lon: number
  label: string
  probability: number
  congestionIndex: number
  delaySeconds: number
  delayMinutes: number
  level: string
  queueMeters: number
  signalCount: number
  incidentCount: number
  nearestJunction: { id: string; name: string; distanceKm: number } | null
}

type TwinJunction = {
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
  level: string
}

type TwinSnapshot = {
  generatedAt: string
  hour: number
  isNow: boolean
  rainIntensity: number
  dataSource: 'database' | 'catalog'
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
  junctions: TwinJunction[]
}

const LEVEL_COLORS: Record<string, string> = {
  severe: '#fb5b55',
  heavy: '#f6b94c',
  moderate: '#38bdf8',
  light: '#42d6a0',
  free: '#42d6a0',
}

const RAIN_OPTIONS = [
  { value: 0, label: 'Dry roads' },
  { value: 0.35, label: 'Light rain' },
  { value: 0.8, label: 'Heavy monsoon' },
]

function hourLabel(hour: number) {
  return `${String(((hour % 24) + 24) % 24).padStart(2, '0')}:00`
}

function levelColor(level: string) {
  return LEVEL_COLORS[level] ?? '#38bdf8'
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal })
  const data = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status}).`)
  return data
}

export function DigitalTwinDashboard({ userName, role }: { userName?: string; role?: Role | null }) {
  // The twin only exposes public city data, so it can be previewed without an
  // account (useful for demos and for the city's public information page).
  if (!userName || !role) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <header className="flex items-center justify-between border-b border-border px-5 py-4 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-brand/15 text-brand">
              <Zap size={18} fill="currentColor" />
            </div>
            <div className="text-sm font-semibold">
              UrbanFlow <span className="text-brand">AI</span>
              <div className="text-[10px] uppercase tracking-[.16em] text-foreground/30">Bengaluru digital twin</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/sign-in"
              className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-brand-ink transition hover:bg-brand-strong"
            >
              Sign in
            </Link>
          </div>
        </header>
        <div className="p-5 lg:p-8">
          <TwinBody />
        </div>
      </main>
    )
  }
  return (
    <DashboardShell role={role} userName={userName}>
      <TwinBody />
    </DashboardShell>
  )
}

function TwinBody() {
  const [snapshot, setSnapshot] = useState<TwinSnapshot | null>(null)
  const [hour, setHour] = useState(() => new Date().getHours())
  const [rain, setRain] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const data = await getJson<TwinSnapshot>(`/api/twin?hour=${hour}&rain=${rain}`, signal)
      setSnapshot(data)
      return data
    },
    [hour, rain],
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      load(controller.signal)
        .then(() => setError(''))
        .catch((cause: unknown) => {
          if ((cause as { name?: string })?.name === 'AbortError') return
          setError(cause instanceof Error ? cause.message : 'Could not build the digital twin snapshot.')
        })
        .finally(() => setLoading(false))
    }, 160)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [load, refreshKey])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setHour((current) => (current + 1) % 24), 1100)
    return () => window.clearInterval(timer)
  }, [playing])

  const heat = useMemo(
    () => (snapshot?.cells ?? []).map((cell) => ({ lat: cell.lat, lon: cell.lon, weight: cell.probability })),
    [snapshot],
  )

  const markers = useMemo<MapMarker[]>(() => {
    if (!snapshot) return []
    const hotspots = snapshot.hotspots.map<MapMarker>((cell) => ({
      id: cell.id,
      lat: cell.lat,
      lng: cell.lon,
      color: levelColor(cell.level),
      label: `${cell.label}: ${Math.round(cell.probability * 100)}% congestion probability, ${cell.delayMinutes} min delay, ${cell.signalCount} signals`,
      kind: 'hotspot',
    }))
    const managed = snapshot.junctions.map<MapMarker>((junction) => ({
      id: `managed-${junction.id}`,
      lat: junction.lat,
      lng: junction.lon,
      color: '#a78bfa',
      label: `${junction.name} (instrumented): ${junction.mode}, queue ${junction.queueMeters} m, ${junction.delayMinutes} min delay`,
      kind: 'managed',
    }))
    return [...hotspots, ...managed]
  }, [snapshot])

  const nowHour = new Date().getHours()
  const peak = snapshot?.hotspots[0] ?? null

  return (
    <>
      <PageIntro
        title="Bengaluru digital twin"
        description="Congestion estimates for mapped traffic signals. Scrub through the day to compare hours."
        action="Refresh twin"
        onAction={() => setRefreshKey((key) => key + 1)}
        actionPending={loading}
      />

      {snapshot?.warning && <Notice tone="error">{snapshot.warning}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric
          icon={Radio}
          label="Signals in twin"
          value={snapshot ? snapshot.signals.total.toLocaleString() : '—'}
          detail={snapshot ? `${snapshot.grid.occupied} occupied zones at ${Math.round(snapshot.grid.cellSizeDeg * 111)} km resolution` : 'Loading OSM inventory'}
        />
        <Metric
          icon={AlertTriangle}
          label="High-risk zones"
          value={snapshot ? String(snapshot.stats.highRiskCells) : '—'}
          detail="Cells above 60% congestion probability"
        />
        <Metric
          icon={Gauge}
          label="Peak probability"
          value={snapshot ? `${Math.round(snapshot.stats.peakProbability * 100)}%` : '—'}
          detail={peak ? peak.label : 'Model-derived'}
        />
        <Metric
          icon={Clock3}
          label="Twin hour"
          value={hourLabel(hour)}
          detail={hour === nowHour ? 'Live hour' : `Planning view · now ${hourLabel(nowHour)}`}
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <section className="space-y-3">
          <UrbanFlowMap
            heading={`Congestion probability across Bengaluru · ${hourLabel(hour)}`}
            subheading={`${snapshot?.cells.length ?? 0} signal zones · heatmap from the trained delay model${rain > 0 ? ` · ${RAIN_OPTIONS.find((option) => option.value === rain)?.label}` : ''}`}
            markers={markers}
            heat={heat}
            heatLegend
            className="h-[460px] min-h-[460px]"
          />

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setPlaying((value) => !value)}
                className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-foreground/70 transition hover:border-brand/50"
                aria-label={playing ? 'Pause the day playback' : 'Play through the day'}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
                {playing ? 'Pause day' : 'Play day'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false)
                  setHour(nowHour)
                }}
                className="rounded-lg border border-brand/40 bg-brand/10 px-3 py-2 text-xs text-brand-em transition hover:bg-brand/15"
              >
                Jump to now
              </button>
              <div className="ml-auto flex items-center gap-2 text-[11px] text-foreground/45">
                <span>Rain</span>
                <select
                  value={rain}
                  onChange={(event) => setRain(Number(event.target.value))}
                  className="rounded-lg border border-border bg-foreground/3 px-2 py-1.5 text-[11px] text-foreground outline-none"
                >
                  {RAIN_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={23}
                step={1}
                value={hour}
                onChange={(event) => {
                  setPlaying(false)
                  setHour(Number(event.target.value))
                }}
                aria-label="Hour of day"
                className="w-full accent-[var(--brand)]"
              />
              <div className="mt-1 flex justify-between text-[9px] text-foreground/35">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Live hotspots</h2>
              <span className="text-[10px] text-foreground/35">{hourLabel(hour)} · distinct zones</span>
            </div>
            <div className="mt-3 space-y-2">
              {(snapshot?.hotspots ?? []).slice(0, 7).map((cell, index) => (
                <div key={cell.id} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="grid size-5 place-items-center rounded-md bg-foreground/6 text-[10px] text-foreground/55">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{cell.label}</span>
                    <span
                      className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ borderColor: `${levelColor(cell.level)}55`, color: levelColor(cell.level) }}
                    >
                      {Math.round(cell.probability * 100)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/6">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(3, cell.probability * 100)}%`, background: levelColor(cell.level) }}
                    />
                  </div>
                  <div className="mt-1 text-[10px] text-foreground/40">
                    {cell.delayMinutes} min predicted delay · {cell.signalCount} signals · queue {cell.queueMeters} m
                    {cell.incidentCount > 0 ? ` · ${cell.incidentCount} incident(s)` : ''}
                  </div>
                </div>
              ))}
              {snapshot && snapshot.hotspots.length === 0 && (
                <p className="text-xs text-foreground/40">No zone is above the 35% probability floor at this hour.</p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2">
              <MapPin size={14} className="text-brand" />
              <h2 className="text-sm font-semibold">Instrumented junctions</h2>
            </div>
            <p className="mt-1 text-[10px] text-foreground/35">
              These {snapshot?.junctions.length ?? 0} sites report live queue, mode and status; the rest of the city is modelled from
              the OSM signal inventory.
            </p>
            <div className="mt-3 space-y-2">
              {(snapshot?.junctions ?? []).slice(0, 6).map((junction) => (
                <div key={junction.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-foreground/2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium">{junction.name}</div>
                    <div className="text-[10px] text-foreground/35">
                      {junction.delayMinutes} min · queue {junction.queueMeters} m
                    </div>
                  </div>
                  <StatusBadge value={junction.status} />
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Activity size={14} className="text-brand" />
            City conditions
          </div>
          <div className="mt-2 space-y-1 text-[11px] text-foreground/55">
            <div className="flex justify-between">
              <span>Flow speed</span>
              <span>{snapshot?.traffic.speedKph ?? '—'} km/h</span>
            </div>
            <div className="flex justify-between">
              <span>Free flow</span>
              <span>{snapshot?.traffic.freeFlowKph ?? '—'} km/h</span>
            </div>
            <div className="flex justify-between">
              <span>Congestion</span>
              <span>{snapshot ? `${snapshot.traffic.congestionPct}%` : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span>Average zone probability</span>
              <span>{snapshot ? `${Math.round(snapshot.stats.averageProbability * 100)}%` : '—'}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Route size={14} className="text-brand" />
            Twin model
          </div>
          <div className="mt-2 space-y-1 text-[11px] text-foreground/55">
            <div className="flex justify-between">
              <span>Delay model</span>
              <span className="max-w-[60%] truncate text-right">{snapshot?.model.algorithm ?? '—'}</span>
            </div>
            <div className="flex justify-between">
              <span>Test MAE</span>
              <span>{snapshot ? `${snapshot.model.testMae} s` : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span>Test R²</span>
              <span>{snapshot?.model.testR2 ?? '—'}</span>
            </div>
            <div className="flex justify-between">
              <span>Data source</span>
              <span>{snapshot?.dataSource ?? '—'}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Radio size={14} className="text-brand" />
            Signal inventory
          </div>
          <div className="mt-2 space-y-1 text-[11px] text-foreground/55">
            <div className="flex justify-between">
              <span>Source</span>
              <span className="max-w-[60%] truncate text-right">{snapshot?.signals.source ?? 'OpenStreetMap'}</span>
            </div>
            <div className="flex justify-between">
              <span>OSM snapshot</span>
              <span>
                {snapshot?.signals.timestamp
                  ? new Date(snapshot.signals.timestamp).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span>License</span>
              <span>{snapshot?.signals.license ?? 'ODbL 1.0'}</span>
            </div>
            <a
              href={snapshot?.signals.licenseUrl ?? 'https://www.openstreetmap.org/copyright'}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-brand hover:underline"
            >
              © OpenStreetMap contributors →
            </a>
          </div>
        </div>
      </div>

      <p className="mt-4 text-[10px] leading-relaxed text-foreground/30">
        How this works: signal locations are real OpenStreetMap nodes; queue lengths for uninstrumented signals are derived from the
        hourly congestion profile and local signal density, then scored by the trained GBDT delay model. Junction queue, mode and status come from the operations database. Incidents affect the current hour only.
      </p>
    </>
  )
}
