'use client'

import { useCallback, useEffect, useState } from 'react'
import { Gauge, Radio, Timer, TrendingUp } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { LiveTrafficResponse, Role } from '@/lib/types'

type JunctionPredictionView = {
  id: string
  name: string
  lat: number
  lon: number
  congestionIndex: number
  level: string
  delayMinutes: number
  reason: string
}

type OptimizePreview = {
  junctions?: JunctionPredictionView[]
  predictionBasis?: string
}

const LEVEL_TONE: Record<string, string> = {
  free: 'border-white/20 bg-white/5 text-white/60',
  light: 'border-white/20 bg-white/5 text-white/60',
  moderate: 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#a5e3ff]',
  heavy: 'border-[#f6b94c]/40 bg-[#f6b94c]/10 text-[#ffd98a]',
  severe: 'border-[#fb5b55]/40 bg-[#fb5b55]/10 text-[#ffaaa5]',
}

export function PublicLiveConditions({ userName }: { userName: string }) {
  const [traffic, setTraffic] = useState<LiveTrafficResponse | null>(null)
  const [preview, setPreview] = useState<OptimizePreview | null>(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      const [trafficRes, previewRes] = await Promise.all([
        fetch('/api/traffic/live', { cache: 'no-store' }),
        // Cheap way to obtain current junction predictions: a neutral city-center request.
        fetch('/api/routes/optimize?start=Koramangala&end=Hebbal', { cache: 'no-store' }),
      ])
      if (trafficRes.ok) setTraffic(await trafficRes.json())
      if (previewRes.ok) setPreview(await previewRes.json())
      setError('')
    } catch {
      setError('Could not reach the live traffic API. Retrying automatically.')
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 30_000)
    return () => window.clearInterval(timer)
  }, [load])

  const congestion = traffic
    ? Math.max(0, Math.min(100, Math.round((1 - traffic.metrics.currentSpeedKph / traffic.metrics.freeFlowSpeedKph) * 100)))
    : null

  const junctions = preview?.junctions ?? []
  const markers: MapMarker[] = junctions.map((j) => ({
    id: j.id,
    lng: j.lon,
    lat: j.lat,
    color: j.level === 'severe' ? '#fb5b55' : j.level === 'heavy' ? '#f6b94c' : '#42d6a0',
    label: `${j.name} · ${j.delayMinutes} min delay · ${j.reason}`,
    kind: 'junction',
  }))

  return (
    <DashboardShell role={'public-user' as Role} userName={userName}>
      <PageIntro
        title="Live city conditions"
        description="Current flow, congestion and predicted junction delays across Bangalore."
        action="Refresh now"
        onAction={() => void load()}
        actionPending={refreshing}
      />
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Gauge} label="City flow speed" value={traffic ? `${traffic.metrics.currentSpeedKph} km/h` : '—'} detail={traffic?.live ? 'TomTom live feed' : 'Simulated feed'} />
        <Metric icon={Radio} label="Congestion" value={congestion != null ? `${congestion}%` : '—'} detail={`Free flow ${traffic?.metrics.freeFlowSpeedKph ?? '—'} km/h`} />
        <Metric icon={Timer} label="Road closures" value={traffic?.metrics.roadClosure ? 'Active' : 'None detected'} detail={`Confidence ${Math.round((traffic?.metrics.confidence ?? 0) * 100)}%`} />
        <Metric icon={TrendingUp} label="Prediction basis" value={preview?.predictionBasis ? 'History + live' : '—'} detail={preview?.predictionBasis ?? 'Awaiting prediction run'} />
      </div>

      <div className="mt-5">
        <UrbanFlowMap
          heading="Bangalore junction predictions"
          subheading="Colour shows predicted congestion level at each monitored junction"
          markers={markers}
          className="h-[440px] min-h-[440px]"
        />
      </div>

      <section className="mt-5 rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
        <h2 className="text-sm font-semibold">Predicted junction delays</h2>
        <p className="mt-1 text-[10px] text-white/35">Historical hourly profile blended with the live flow feed.</p>
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          {junctions.length === 0 && <p className="text-xs text-white/40">No predictions available yet.</p>}
          {junctions.map((j) => (
            <div key={j.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-medium">{j.name}</span>
                  <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-medium uppercase ${LEVEL_TONE[j.level] ?? LEVEL_TONE.free}`}>{j.level}</span>
                </div>
                <div className="mt-0.5 truncate text-[10px] text-white/35">{j.reason}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-xs font-semibold">{j.delayMinutes} min</div>
                <div className="text-[10px] text-white/35">{j.congestionIndex}% congested</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </DashboardShell>
  )
}
