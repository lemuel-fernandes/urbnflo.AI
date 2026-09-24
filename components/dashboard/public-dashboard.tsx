'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowLeftRight, CircleCheck, Clock3, Crosshair, Gauge, ListOrdered, Navigation, Route, Timer, TrendingDown } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { LiveTrafficResponse, Role } from '@/lib/types'

export function PublicDashboard({ userName }: { userName: string }) {
  return (
    <DashboardShell role={'public-user' as Role} userName={userName}>
      <PublicBody userName={userName} />
    </DashboardShell>
  )
}

type JunctionPredictionView = {
  id: string
  name: string
  congestionIndex: number
  level: string
  delayMinutes: number
  reason: string
  lat: number
  lon: number
}

type PlanResponse = {
  summary: string
  live: boolean
  predictionBasis?: string
  best?: {
    strategy: 'cumulative-time'
    distanceKm: number
    durationMinutes: number
    junctionsCrossed: number
    junctionDelayMinutes: number
    geometry: [number, number][]
    hops: { junctionName: string; junctionDelaySeconds: number; cumulativeMinutes: number }[]
  } | null
  direct?: {
    strategy: 'shortest'
    distanceKm: number
    durationMinutes: number
    trafficDelayMinutes: number
    geometry: [number, number][]
    arrivalTime?: string
  }
  comparison?: { timeSavedMinutes: number; faster: 'best' | 'direct' | 'equal' }
  junctions?: JunctionPredictionView[]
  origin?: { lat: number; lon: number }
  destination?: { lat: number; lon: number }
}

const CITY_CENTER = { lat: 12.9352, lon: 77.6412 }

function PublicBody({ userName }: { userName: string }) {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [useMyLocation, setUseMyLocation] = useState(false)
  const [locating, setLocating] = useState(false)
  const [result, setResult] = useState<PlanResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [traffic, setTraffic] = useState<LiveTrafficResponse | null>(null)

  useEffect(() => {
    const load = () =>
      fetch('/api/traffic/live', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then(setTraffic)
        .catch(() => undefined)
    load()
    const timer = window.setInterval(load, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setError('This browser does not support geolocation.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUseMyLocation(true)
        setStart('Current location')
        setLocating(false)
        // Immediately plan from the fresh position if an end point exists.
        if (end.trim()) void runPlan({ lat: position.coords.latitude, lon: position.coords.longitude }, end)
      },
      () => {
        setLocating(false)
        setError('Could not get your location — type a start point instead.')
      },
      { enableHighAccuracy: true, timeout: 8000 },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end])

  async function runPlan(pointOverride?: { lat: number; lon: number }, endOverride?: string) {
    const dest = (endOverride ?? end).trim()
    const originCoords = pointOverride ?? null
    if (!dest) return
    if (!originCoords && !start.trim()) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const params = new URLSearchParams({ end: dest })
      if (originCoords) {
        params.set('start', 'Current location')
        params.set('lat', String(originCoords.lat))
        params.set('lon', String(originCoords.lon))
      } else {
        params.set('start', start)
      }
      const response = await fetch(`/api/routes/optimize?${params}`, { cache: 'no-store' })
      const data: PlanResponse & { error?: string } = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Routing failed. Try again.')
        return
      }
      if (data.summary) setResult(data)
    } catch {
      setError('Route service is temporarily unavailable.')
    } finally {
      setLoading(false)
    }
  }

  const congestion = traffic
    ? Math.max(0, Math.min(100, Math.round((1 - traffic.metrics.currentSpeedKph / traffic.metrics.freeFlowSpeedKph) * 100)))
    : null

  const best = result?.best ?? null
  const direct = result?.direct ?? null
  const saved = result?.comparison?.timeSavedMinutes ?? 0

  const markers: MapMarker[] = (result?.junctions ?? [])
    .filter((j) => best?.hops.some((h) => h.junctionName === j.name) || j.congestionIndex >= 70)
    .slice(0, 6)
    .map((j) => ({
      id: j.id,
      lng: j.lon,
      lat: j.lat,
      color: j.level === 'severe' ? '#fb5b55' : j.level === 'heavy' ? '#f6b94c' : '#42d6a0',
      label: `${j.name} · ${j.delayMinutes} min predicted delay · ${j.reason}`,
      kind: 'junction',
    }))

  return (
    <>
      <PageIntro
        title={`Plan the smartest route, ${userName.split(' ')[0]}`}
        description="UrbanFlow predicts delay at each junction from historical traffic patterns + live flow, then picks the route with the lowest total time — not just the shortest distance."
      />
      {error && <Notice tone="error">{error}</Notice>}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void runPlan()
        }}
        className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4"
      >
        <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr]">
          <label className="text-xs text-white/50">
            Start location
            <input
              required
              value={start}
              onChange={(e) => {
                setStart(e.target.value)
                if (e.target.value.toLowerCase() !== 'current location') setUseMyLocation(false)
              }}
              className="mt-2 w-full rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-3 text-sm text-white outline-none focus:border-[#42d6a0]"
              placeholder="Koramangala"
            />
          </label>
          <button
            type="button"
            title="Use my current location as start"
            onClick={locateMe}
            disabled={locating}
            className="mt-5 flex items-center justify-center gap-2 self-start rounded-lg border border-[#42d6a0]/40 px-3 py-3 text-xs text-[#a8f2d3] transition hover:bg-[#42d6a0]/10 disabled:opacity-50 md:self-end"
          >
            <Crosshair size={14} className={locating ? 'animate-pulse' : ''} />
            {locating ? 'Locating…' : 'Use my location'}
          </button>
          <label className="text-xs text-white/50">
            Destination
            <input
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="mt-2 w-full rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-3 text-sm text-white outline-none focus:border-[#42d6a0]"
              placeholder="Bangalore Airport"
            />
          </label>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-[10px] text-white/35">
            {useMyLocation
              ? 'Using your GPS position as the start point.'
              : 'Tip: press “Use my location” to start from your GPS position.'}
          </p>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-[#42d6a0] px-5 py-3 text-xs font-semibold text-[#07110e] transition hover:bg-[#66e0b3] disabled:opacity-60"
          >
            {loading ? 'Calculating best path…' : 'Find best route'}
          </button>
        </div>
      </form>

      {result && (
        <div className="mt-4 space-y-3">
          <div className="rounded-xl border border-[#42d6a0]/25 bg-[#42d6a0]/[.06] px-4 py-3 text-xs text-[#a8f2d3]">
            <div className="flex items-center gap-2 font-semibold">
              <CircleCheck size={13} /> Best path ready — {result.predictionBasis}
            </div>
            <div className="mt-1 text-white/70">{result.summary}</div>
          </div>

          {best && direct && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-[#42d6a0]/30 bg-[#42d6a0]/[.05] p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#a8f2d3]">
                    <Timer size={13} /> Best path (cumulative time)
                  </div>
                  <StatusBadge value="recommended" />
                </div>
                <div className="mt-2 text-2xl font-semibold">
                  {best.durationMinutes} <span className="text-sm font-normal text-white/50">min</span>
                </div>
                <div className="mt-1 text-[11px] text-white/50">
                  {best.distanceKm} km · {best.junctionsCrossed} junction{best.junctionsCrossed === 1 ? '' : 's'} ·{' '}
                  {best.junctionDelayMinutes} min predicted signal delay
                </div>
                {best.hops.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-white/[.06] pt-3">
                    {best.hops.map((hop, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="flex min-w-0 items-center gap-1.5 text-white/65">
                          <ListOrdered size={11} className="shrink-0 text-[#42d6a0]" />
                          <span className="truncate">{hop.junctionName}</span>
                        </span>
                        <span className="shrink-0 text-white/40">
                          +{Math.round((hop.junctionDelaySeconds / 60) * 10) / 10} min · cum {hop.cumulativeMinutes} min
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/[.08] bg-[#0e141b] p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white/70">
                    <Route size={13} /> Shortest route (distance)
                  </div>
                  {result.comparison?.faster === 'direct' ? <StatusBadge value="recommended" /> : null}
                </div>
                <div className="mt-2 text-2xl font-semibold">
                  {direct.durationMinutes} <span className="text-sm font-normal text-white/50">min</span>
                </div>
                <div className="mt-1 text-[11px] text-white/50">
                  {direct.distanceKm} km
                  {direct.trafficDelayMinutes > 0 ? ` · ${direct.trafficDelayMinutes} min live traffic delay` : ' · live traffic included'}
                </div>
                <div className="mt-3 border-t border-white/[.06] pt-3 text-[11px]">
                  {saved > 1 ? (
                    <span className="flex items-center gap-1.5 text-[#a8f2d3]">
                      <TrendingDown size={12} /> The best path saves ~{saved} min over the shortest route today.
                    </span>
                  ) : saved < -1 ? (
                    <span className="flex items-center gap-1.5 text-[#ffd98a]">
                      <ArrowLeftRight size={12} /> The shortest route is currently faster by ~{Math.abs(saved)} min.
                    </span>
                  ) : (
                    <span className="text-white/40">Both routes take about the same time right now.</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Gauge} label="City flow speed" value={traffic ? `${traffic.metrics.currentSpeedKph} km/h` : '—'} detail={traffic?.live ? 'TomTom live feed' : 'Simulated feed'} />
        <Metric icon={Clock3} label="Congestion" value={congestion != null ? `${congestion}%` : '—'} detail="Flow vs free-flow speed" />
        <Metric icon={Timer} label="Best path ETA" value={best ? `${best.durationMinutes} min` : result ? `${direct?.durationMinutes ?? '—'} min` : 'Ready'} detail={best ? 'Cumulative predicted time' : 'Enter start and end above'} />
        <Metric icon={Navigation} label="Junctions on path" value={best ? String(best.junctionsCrossed) : '—'} detail="Signal delay predicted per junction" />
      </div>

      <div className="mt-5">
        <UrbanFlowMap
          heading="Your best path"
          subheading={best ? 'Solid green = best path · dashed blue = shortest route' : 'Enter a start and end to compare best vs shortest'}
          route={best?.geometry?.length ? { geometry: best.geometry } : direct?.geometry?.length ? { geometry: direct.geometry } : null}
          altRoute={best && direct?.geometry?.length ? { geometry: direct.geometry } : null}
          markers={markers}
          center={result?.origin ?? CITY_CENTER}
          className="h-[460px] min-h-[460px]"
        />
      </div>
    </>
  )
}
