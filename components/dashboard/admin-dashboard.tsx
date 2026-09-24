'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Ambulance, Car, Clock3, Gauge, Radio, ShieldCheck, Siren, Users, Zap } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { ActionCard, Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { IncidentRecord, LiveTrafficResponse, Role, VehicleRecord } from '@/lib/types'

type CityStats = {
  traffic: { currentSpeedKph: number; freeFlowSpeedKph: number; live: boolean; congestionPct: number }
  incidents: { open: number; resolved: number; critical: number }
  fleet: {
    total: number
    available: number
    enRoute: number
    maintenance: number
    ambulances: number
    fireEngines: number
    patrol: number
    crewOnDuty: number
  }
  junctions: { total: number; online: number; degraded: number; offline: number }
  audit24h: number
  updatedAt: string
}

const REFRESH_MS = 30_000

export function AdminDashboard({ userName }: { userName: string }) {
  return (
    <DashboardShell role={'admin' as Role} userName={userName}>
      <AdminBody />
    </DashboardShell>
  )
}

function AdminBody() {
  const [stats, setStats] = useState<CityStats | null>(null)
  const [traffic, setTraffic] = useState<LiveTrafficResponse | null>(null)
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([])
  const [userCount, setUserCount] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const loadAll = useCallback(async () => {
    setRefreshing(true)
    try {
      const [statsRes, trafficRes, incidentsRes, fleetRes] = await Promise.all([
        fetch('/api/stats', { cache: 'no-store' }),
        fetch('/api/traffic/live', { cache: 'no-store' }),
        fetch('/api/incidents', { cache: 'no-store' }),
        fetch('/api/fleet', { cache: 'no-store' }),
      ])
      if (statsRes.ok) setStats(await statsRes.json())
      if (trafficRes.ok) setTraffic(await trafficRes.json())
      if (incidentsRes.ok) setIncidents((await incidentsRes.json()).incidents ?? [])
      if (fleetRes.ok) setVehicles((await fleetRes.json()).vehicles ?? [])
      if (statsRes.ok) {
        fetch('/api/users', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => setUserCount(d?.total ?? null))
          .catch(() => undefined)
      }
      setError('')
    } catch {
      setError('Could not reach the operations API. Retrying automatically.')
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
    const timer = window.setInterval(() => void loadAll(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [loadAll])

  async function setIncidentStatus(id: string, status: 'dispatched' | 'resolved') {
    setError('')
    try {
      const response = await fetch(`/api/incidents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not update the incident.')
        return
      }
      setIncidents((prev) => prev.map((i) => (i.id === id ? data.incident : i)))
      setNotice(`Incident marked ${status}.`)
      void loadAll()
    } catch {
      setError('Network error while updating the incident.')
    }
  }

  const openIncidents = incidents.filter((i) => i.status !== 'resolved')

  const markers: MapMarker[] = [
    ...openIncidents.map<MapMarker>((i) => ({
      id: i.id,
      lng: i.lon,
      lat: i.lat,
      color: i.severity === 'high' ? '#fb5b55' : i.severity === 'medium' ? '#f6b94c' : '#38bdf8',
      label: `${i.title} — ${i.address ?? 'Bangalore'} (${i.status})`,
      kind: 'incident',
    })),
    ...vehicles
      .filter((v) => v.lat != null && v.lon != null && v.status !== 'maintenance')
      .map<MapMarker>((v) => ({
        id: v.id,
        lng: v.lon as number,
        lat: v.lat as number,
        color: v.type === 'ambulance' ? '#38bdf8' : v.type === 'fire-engine' ? '#fb5b55' : '#f6b94c',
        label: `${v.callsign} · ${v.status}`,
        kind: 'vehicle',
      })),
  ]

  const flow = stats?.traffic
  const speed = traffic?.metrics.currentSpeedKph ?? flow?.currentSpeedKph
  const freeFlow = traffic?.metrics.freeFlowSpeedKph ?? flow?.freeFlowSpeedKph

  return (
    <>
      <PageIntro
        title="System overview"
        description="Live city-wide operations across traffic, incidents and emergency fleet."
        action="Refresh now"
        onAction={() => void loadAll()}
        actionPending={refreshing}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Gauge} label="Live flow speed" value={speed != null ? `${speed} km/h` : '—'} detail={traffic?.live ? `TomTom live · updated ${formatTime(traffic.updatedAt)}` : 'Simulated feed'} />
        <Metric icon={Car} label="Congestion" value={flow ? `${flow.congestionPct}%` : '—'} detail={freeFlow ? `Free flow ${freeFlow} km/h` : 'Network average'} />
        <Metric icon={AlertTriangle} label="Open incidents" value={String(stats?.incidents.open ?? '—')} detail={`${stats?.incidents.critical ?? 0} dispatched`} />
        <Metric icon={Clock3} label="Audit events (24h)" value={String(stats?.audit24h ?? '—')} detail={`${stats?.incidents.resolved ?? 0} incidents resolved`} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Ambulance} label="Fleet vehicles" value={String(stats?.fleet.total ?? '—')} detail={`${stats?.fleet.available ?? 0} available · ${stats?.fleet.enRoute ?? 0} en route`} />
        <Metric icon={Siren} label="Crew on duty" value={String(stats?.fleet.crewOnDuty ?? '—')} detail={`${stats?.fleet.ambulances ?? 0} ambulances · ${stats?.fleet.fireEngines ?? 0} fire engines`} />
        <Metric icon={Radio} label="Junctions online" value={stats ? `${stats.junctions.online}/${stats.junctions.total}` : '—'} detail={`${stats?.junctions.degraded ?? 0} degraded · ${stats?.junctions.offline ?? 0} offline`} />
        <Metric icon={Users} label="Registered users" value={userCount != null ? String(userCount) : '—'} detail="Manage roles in User access" />
      </div>

      <div className="mt-5">
        <UrbanFlowMap
          heading="Bangalore live operations map"
          subheading="Incident and fleet markers refresh every 30 seconds"
          markers={markers}
          className="h-[440px] min-h-[440px]"
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Open incidents</h2>
            <Link href="/respond/incidents" className="text-xs text-[#42d6a0] hover:underline">
              Open incident board →
            </Link>
          </div>
          <div className="mt-3 space-y-2">
            {openIncidents.length === 0 && <p className="text-xs text-white/40">No open incidents. The city is quiet.</p>}
            {openIncidents.slice(0, 5).map((incident) => (
              <div key={incident.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-medium">{incident.title}</span>
                    <StatusBadge value={incident.severity} />
                    <StatusBadge value={incident.status} />
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/35">
                    {incident.address ?? 'Bangalore'} · reported {formatTime(incident.createdAt)}
                    {incident.assignee ? ` · ${incident.assignee}` : ''}
                  </div>
                </div>
                <div className="flex gap-2">
                  {incident.status === 'reported' && (
                    <button type="button" onClick={() => void setIncidentStatus(incident.id, 'dispatched')} className="rounded-md border border-[#38bdf8]/40 px-2.5 py-1.5 text-[10px] text-[#a5e3ff] hover:bg-[#38bdf8]/10">
                      Dispatch
                    </button>
                  )}
                  <button type="button" onClick={() => void setIncidentStatus(incident.id, 'resolved')} className="rounded-md border border-[#42d6a0]/40 px-2.5 py-1.5 text-[10px] text-[#a8f2d3] hover:bg-[#42d6a0]/10">
                    Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Fleet status</h2>
            <span className="text-[10px] text-white/35">Live · refreshes automatically</span>
          </div>
          <div className="mt-3 space-y-2">
            {vehicles.slice(0, 6).map((vehicle) => (
              <div key={vehicle.id} className="flex items-center justify-between rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5 text-xs">
                <div>
                  <span className="font-medium">{vehicle.callsign}</span>
                  <span className="ml-2 text-[10px] capitalize text-white/40">{vehicle.type.replace('-', ' ')} · {vehicle.homeStation}</span>
                </div>
                <StatusBadge value={vehicle.status} />
              </div>
            ))}
            {vehicles.length === 0 && <p className="text-xs text-white/40">No vehicles registered yet.</p>}
          </div>
        </section>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <ActionCard icon={Users} title="User access" text="Review workspace roles and account access.">
          <Link href="/admin/users" className="mt-3 inline-block text-xs text-[#42d6a0] hover:underline">
            Manage users →
          </Link>
        </ActionCard>
        <ActionCard icon={ShieldCheck} title="System audit" text="Inspect the latest operational events.">
          <Link href="/admin/audit" className="mt-3 inline-block text-xs text-[#42d6a0] hover:underline">
            View audit log →
          </Link>
        </ActionCard>
        <ActionCard icon={Zap} title="Service health" text={traffic?.live ? 'TomTom traffic feed connected.' : 'Running on the simulated traffic feed.'}>
          <span className="mt-3 inline-block text-xs text-white/45">Updated {formatTime(stats?.updatedAt ?? traffic?.updatedAt)}</span>
        </ActionCard>
      </div>
    </>
  )
}

function formatTime(value?: string) {
  if (!value) return 'just now'
  try {
    return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return 'just now'
  }
}
