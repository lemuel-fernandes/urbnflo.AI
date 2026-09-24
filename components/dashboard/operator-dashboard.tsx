'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Gauge, Radio, TrafficCone, TrendingUp } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { IncidentRecord, JunctionRecord, LiveTrafficResponse, Role } from '@/lib/types'

const MODES: JunctionRecord['mode'][] = ['adaptive', 'fixed', 'manual']

export function OperatorDashboard({ userName }: { userName: string }) {
  return (
    <DashboardShell role={'traffic-operator' as Role} userName={userName}>
      <OperatorBody />
    </DashboardShell>
  )
}

function OperatorBody() {
  const [traffic, setTraffic] = useState<LiveTrafficResponse | null>(null)
  const [junctions, setJunctions] = useState<JunctionRecord[]>([])
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const loadAll = useCallback(async () => {
    setRefreshing(true)
    try {
      const [trafficRes, junctionRes, incidentsRes] = await Promise.all([
        fetch('/api/traffic/live', { cache: 'no-store' }),
        fetch('/api/junctions', { cache: 'no-store' }),
        fetch('/api/incidents', { cache: 'no-store' }),
      ])
      if (trafficRes.ok) setTraffic(await trafficRes.json())
      if (junctionRes.ok) setJunctions((await junctionRes.json()).junctions ?? [])
      if (incidentsRes.ok) setIncidents((await incidentsRes.json()).incidents ?? [])
      setError('')
    } catch {
      setError('Could not reach the traffic API. Retrying automatically.')
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
    const timer = window.setInterval(() => void loadAll(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [loadAll])

  async function updateJunction(id: string, mode: JunctionRecord['mode']) {
    setNotice('')
    setError('')
    try {
      const response = await fetch('/api/junctions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, mode }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not update the junction.')
        return
      }
      setJunctions((prev) => prev.map((j) => (j.id === id ? data.junction : j)))
      setNotice(`${data.junction.name} switched to ${data.junction.mode} mode.`)
    } catch {
      setError('Network error while updating the junction.')
    }
  }

  async function dispatch(id: string) {
    try {
      const response = await fetch(`/api/incidents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dispatched' }),
      })
      const data = await response.json()
      if (response.ok) {
        setIncidents((prev) => prev.map((i) => (i.id === id ? data.incident : i)))
        setNotice(`Crew dispatched: ${data.incident.title}.`)
      }
    } catch {
      setError('Network error while dispatching.')
    }
  }

  const openIncidents = incidents.filter((i) => i.status !== 'resolved')
  const congestion = traffic ? Math.max(0, Math.min(100, Math.round((1 - traffic.metrics.currentSpeedKph / traffic.metrics.freeFlowSpeedKph) * 100))) : null
  const risky = junctions.reduce<JunctionRecord | null>((worst, j) => (!worst || j.queueMeters > worst.queueMeters ? j : worst), null)

  const markers: MapMarker[] = [
    ...junctions.map<MapMarker>((j) => ({
      id: j.id,
      lng: j.lon,
      lat: j.lat,
      color: j.status === 'online' ? '#42d6a0' : j.status === 'degraded' ? '#f6b94c' : '#fb5b55',
      label: `${j.name} · ${j.mode} mode · queue ${j.queueMeters} m`,
      kind: 'junction',
    })),
    ...openIncidents.map<MapMarker>((i) => ({ id: i.id, lng: i.lon, lat: i.lat, color: '#fb5b55', label: i.title, kind: 'incident' })),
  ]

  return (
    <>
      <PageIntro
        title="Live traffic operations"
        description="Monitor congestion, switch signal plans and dispatch crews to open incidents."
        action="Refresh traffic"
        onAction={() => void loadAll()}
        actionPending={refreshing}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Radio} label="Live flow speed" value={traffic ? `${traffic.metrics.currentSpeedKph} km/h` : '—'} detail={traffic?.live ? 'TomTom live feed' : 'Simulated feed'} />
        <Metric icon={Gauge} label="Congestion" value={congestion != null ? `${congestion}%` : '—'} detail="Derived from flow vs free-flow speed" />
        <Metric icon={TrendingUp} label="Longest queue" value={risky ? `${risky.queueMeters} m` : '—'} detail={risky ? risky.name : 'No junction data'} />
        <Metric icon={AlertTriangle} label="Open incidents" value={String(openIncidents.length)} detail={`${incidents.length - openIncidents.length} resolved today`} />
      </div>

      <div className="mt-5">
        <UrbanFlowMap
          heading="Corridor status map"
          subheading="Junction health with live incident overlay"
          markers={markers}
          className="h-[420px] min-h-[420px]"
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <h2 className="text-sm font-semibold">Junction controls</h2>
          <p className="mt-1 text-[10px] text-white/35">Switch the signal plan — changes apply immediately and are logged.</p>
          <div className="mt-3 space-y-2">
            {junctions.map((junction) => (
              <div key={junction.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-medium">{junction.name}</span>
                    <StatusBadge value={junction.status} />
                  </div>
                  <div className="mt-0.5 text-[10px] text-white/35">Queue {junction.queueMeters} m · updated {formatTime(junction.updatedAt)}</div>
                </div>
                <div className="flex gap-1">
                  {MODES.map((mode) => (
                    <button
                      type="button"
                      key={mode}
                      onClick={() => void updateJunction(junction.id, mode)}
                      disabled={junction.mode === mode}
                      className={`rounded-md border px-2.5 py-1.5 text-[10px] capitalize transition ${
                        junction.mode === mode
                          ? 'border-[#42d6a0]/60 bg-[#42d6a0]/15 text-white'
                          : 'border-white/[.1] text-white/55 hover:border-[#42d6a0]/40 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {junctions.length === 0 && <p className="text-xs text-white/40">No junctions registered.</p>}
          </div>
        </section>

        <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Incident queue</h2>
            <TrafficCone size={15} className="text-[#42d6a0]" />
          </div>
          <div className="mt-3 space-y-2">
            {openIncidents.length === 0 && <p className="text-xs text-white/40">No open incidents right now.</p>}
            {openIncidents.slice(0, 6).map((incident) => (
              <div key={incident.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-medium">{incident.title}</span>
                    <StatusBadge value={incident.severity} />
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/35">{incident.address ?? 'Bangalore'} · {formatTime(incident.createdAt)}</div>
                </div>
                {incident.status === 'reported' ? (
                  <button type="button" onClick={() => void dispatch(incident.id)} className="rounded-md border border-[#38bdf8]/40 px-2.5 py-1.5 text-[10px] text-[#a5e3ff] hover:bg-[#38bdf8]/10">
                    Dispatch crew
                  </button>
                ) : (
                  <StatusBadge value={incident.status} />
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}

const REFRESH_MS = 30_000

function formatTime(value?: string) {
  if (!value) return 'just now'
  try {
    return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return 'just now'
  }
}
