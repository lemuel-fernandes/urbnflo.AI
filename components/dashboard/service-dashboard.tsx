'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Ambulance, Flame, Hospital, Loader2, LocateFixed, MapPin, Navigation, Phone, Plus, Shield, ShieldAlert, Siren, Timer } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { FacilityKind, IncidentRecord, NearbyFacility, Role } from '@/lib/types'

const KIND_META: Record<FacilityKind, { label: string; color: string; icon: typeof MapPin }> = {
  hospital: { label: 'Hospitals', color: '#38bdf8', icon: Shield },
  'fire-station': { label: 'Fire stations', color: '#fb5b55', icon: Flame },
  'police-station': { label: 'Police stations', color: '#f6b94c', icon: ShieldAlert },
}

export function ServiceDashboard({ userName }: { userName: string }) {
  return (
    <DashboardShell role={'service-staff' as Role} userName={userName}>
      <ServiceBody userName={userName} />
    </DashboardShell>
  )
}

type DriveTimeResult = {
  facilityId: string
  facilityKind: string
  facilityName: string
  lat: number
  lon: number
  distanceKm: number
  durationMinutes: number
  source: 'osrm' | 'estimate'
}

type RouteTarget = {
  id?: string
  facilityId?: string
  name: string
  facilityName?: string
  lat: number
  lon: number
}

type RouteState = { summary: string; destinationName: string } | null

function ServiceBody({ userName }: { userName: string }) {
  const [kinds, setKinds] = useState<FacilityKind[]>(['hospital', 'fire-station', 'police-station'])
  const [origin, setOrigin] = useState<{ lat: number; lon: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState('')
  const [nearby, setNearby] = useState<NearbyFacility[]>([])
  const [nearbyLoading, setNearbyLoading] = useState(false)
  const [driveTimes, setDriveTimes] = useState<DriveTimeResult[]>([])
  const [driveTimesLoading, setDriveTimesLoading] = useState(false)
  const [route, setRoute] = useState<RouteState>(null)
  const [routeGeometry, setRouteGeometry] = useState<[number, number][]>([])
  const [selected, setSelected] = useState<RouteTarget | null>(null)
  const [routing, setRouting] = useState(false)
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [openReport, setOpenReport] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadIncidents = useCallback(async () => {
    try {
      const response = await fetch('/api/incidents', { cache: 'no-store' })
      if (response.ok) setIncidents((await response.json()).incidents ?? [])
    } catch {
      // non-fatal
    }
  }, [])

  useEffect(() => {
    void loadIncidents()
    const timer = window.setInterval(() => void loadIncidents(), 45_000)
    return () => window.clearInterval(timer)
  }, [loadIncidents])

  const loadNearby = useCallback(async (point: { lat: number; lon: number }, filters: FacilityKind[]) => {
    setNearbyLoading(true)
    try {
      const params = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon), kinds: filters.join(',') })
      const response = await fetch(`/api/facilities/nearby?${params}`, { cache: 'no-store' })
      if (response.ok) setNearby((await response.json()).results ?? [])
    } catch {
      // keep previous results
    } finally {
      setNearbyLoading(false)
    }
  }, [])

  // Drive-time ranking for every nearest facility (staff shortest-path panel).
  const loadDriveTimes = useCallback(async (point: { lat: number; lon: number }, filters: FacilityKind[]) => {
    setDriveTimesLoading(true)
    try {
      const params = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon), kinds: filters.join(',') })
      const response = await fetch(`/api/routes/facility-routes?${params}`, { cache: 'no-store' })
      if (response.ok) setDriveTimes((await response.json()).results ?? [])
    } catch {
      // keep previous results
    } finally {
      setDriveTimesLoading(false)
    }
  }, [])

  useEffect(() => {
    if (origin) {
      void loadNearby(origin, kinds)
      void loadDriveTimes(origin, kinds)
    }
  }, [origin, kinds, loadNearby, loadDriveTimes])

  function requestLocation() {
    setLocationError('')
    setLocating(true)
    if (!navigator.geolocation) {
      fallbackToCityCenter('This browser does not support geolocation. Showing results around city center.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setOrigin({ lat: position.coords.latitude, lon: position.coords.longitude })
        setLocating(false)
      },
      () => fallbackToCityCenter('Location permission denied — using Bangalore city center instead.'),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  }

  function fallbackToCityCenter(message: string) {
    setOrigin({ lat: 12.9352, lon: 77.6412 })
    setLocating(false)
    setLocationError(message)
  }

  async function routeTo(target: RouteTarget) {
    setSelected(target)
    setRouting(true)
    setNotice('')
    setError('')
    setRouteGeometry([])
    try {
      const params = new URLSearchParams({
        start: 'Current location',
        end: target.name,
        lat: String(origin?.lat ?? 12.9352),
        lon: String(origin?.lon ?? 77.6412),
      })
      const response = await fetch(`/api/routes/optimize?${params}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Routing failed. Try again.')
        return
      }
      setRoute({ summary: data.summary, destinationName: target.name })
      const bestGeometry = data.best?.geometry ?? data.direct?.geometry
      if (Array.isArray(bestGeometry) && bestGeometry.length > 1) setRouteGeometry(bestGeometry)
    } catch {
      setError('Routing service is temporarily unavailable.')
    } finally {
      setRouting(false)
    }
  }

  async function dispatchToIncident(incident: IncidentRecord) {
    setNotice('')
    setError('')
    try {
      const response = await fetch(`/api/incidents/${incident.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dispatched' }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not dispatch.')
        return
      }
      setIncidents((prev) => prev.map((i) => (i.id === incident.id ? data.incident : i)))
      setNotice(`You are marked as responding to "${data.incident.title}".`)
      if (origin) {
        const params = new URLSearchParams({
          start: 'Current location',
          end: data.incident.address ?? 'Bangalore',
          lat: String(origin.lat),
          lon: String(origin.lon),
        })
        const routeResponse = await fetch(`/api/routes/optimize?${params}`, { cache: 'no-store' })
        const routeData = await routeResponse.json()
        setRoute({ summary: routeData.summary ?? `Responding to ${data.incident.title}.`, destinationName: data.incident.title })
        const bestGeometry = routeData.best?.geometry ?? routeData.direct?.geometry
        if (Array.isArray(bestGeometry) && bestGeometry.length > 1) setRouteGeometry(bestGeometry)
      }
    } catch {
      setError('Network error while dispatching.')
    }
  }

  const markers = useMemo<MapMarker[]>(() => {
    const list: MapMarker[] = nearby.map((n) => ({
      id: n.facility.id,
      lng: n.facility.lon,
      lat: n.facility.lat,
      color: KIND_META[n.facility.kind]?.color ?? '#42d6a0',
      label: `${n.facility.name} · ${n.distanceKm} km ${n.bearing}`,
      kind: 'facility',
    }))
    if (selected) {
      list.push({
        id: `selected-${selected.facilityId ?? selected.name}`,
        lng: selected.lon,
        lat: selected.lat,
        color: '#ffffff',
        label: `Heading to ${selected.facilityName ?? selected.name}`,
        kind: 'selected',
      })
    }
    for (const incident of incidents.filter((i) => i.status !== 'resolved')) {
      list.push({ id: incident.id, lng: incident.lon, lat: incident.lat, color: incident.severity === 'high' ? '#fb5b55' : '#f6b94c', label: `${incident.title} (${incident.status})`, kind: 'incident' })
    }
    return list
  }, [nearby, selected, incidents])

  const openIncidents = incidents.filter((i) => i.status !== 'resolved')
  const fastest = driveTimes[0]

  return (
    <>
      <PageIntro
        title="Emergency response routing"
        description="Shortest drive times to every nearest hospital, fire station and police station — ranked by real road time, not straight-line distance."
        action={locating ? 'Locating…' : origin ? 'Update my location' : 'Use my location'}
        onAction={requestLocation}
        actionPending={locating}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric icon={Siren} label="Fastest facility" value={fastest ? `${fastest.durationMinutes} min` : '—'} detail={fastest ? fastest.facilityName : 'Share location to compute'} />
        <Metric icon={Hospital} label="Nearest hospital" value={driveTimes.find((d) => d.facilityKind === 'hospital') ? `${driveTimes.find((d) => d.facilityKind === 'hospital')!.durationMinutes} min` : '—'} detail={driveTimes.find((d) => d.facilityKind === 'hospital')?.facilityName ?? 'Drive-time ranked'} />
        <Metric icon={Flame} label="Nearest fire station" value={driveTimes.find((d) => d.facilityKind === 'fire-station') ? `${driveTimes.find((d) => d.facilityKind === 'fire-station')!.durationMinutes} min` : '—'} detail={driveTimes.find((d) => d.facilityKind === 'fire-station')?.facilityName ?? 'Drive-time ranked'} />
        <Metric icon={AlertTriangle} label="Open incidents" value={String(openIncidents.length)} detail={`${incidents.length - openIncidents.length} resolved`} />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div>
          <UrbanFlowMap
            heading="Response map"
            subheading={origin ? `Centered on ${origin.lat.toFixed(4)}, ${origin.lon.toFixed(4)}` : 'Share your location to see nearby facilities'}
            markers={markers}
            route={routeGeometry.length > 1 ? { geometry: routeGeometry } : null}
            userLocation={origin}
            center={origin ?? undefined}
            zoom={origin ? 12.5 : 11.2}
            className="h-[440px] min-h-[440px]"
          />
          {route && (
            <div className="mt-3 rounded-xl border border-[#42d6a0]/25 bg-[#42d6a0]/[.06] px-4 py-3 text-xs text-[#a8f2d3]">
              <div className="flex items-center gap-2 font-semibold">
                <Navigation size={13} /> Route to {route.destinationName}
              </div>
              <div className="mt-1 text-white/70">{route.summary}</div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Timer size={14} className="text-[#42d6a0]" /> Shortest drive times
              </h2>
              {driveTimesLoading && <Loader2 size={14} className="animate-spin text-[#42d6a0]" />}
            </div>
            <p className="mt-1 text-[10px] text-white/35">Ranked by real road travel time from your position.</p>

            <div className="mt-3 flex flex-wrap gap-2">
              {(Object.keys(KIND_META) as FacilityKind[]).map((kind) => {
                const active = kinds.includes(kind)
                return (
                  <button
                    type="button"
                    key={kind}
                    onClick={() => setKinds((prev) => (active ? prev.filter((k) => k !== kind) : [...prev, kind]))}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] transition ${
                      active ? 'border-[#42d6a0]/60 bg-[#42d6a0]/10 text-white' : 'border-white/[.1] text-white/45 hover:text-white/80'
                    }`}
                  >
                    <span className="size-2 rounded-full" style={{ background: KIND_META[kind].color }} />
                    {KIND_META[kind].label}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={requestLocation}
                className="ml-auto flex items-center gap-1.5 rounded-lg border border-white/[.1] px-2.5 py-1.5 text-[10px] text-white/55 hover:border-[#42d6a0]/40 hover:text-white"
              >
                <LocateFixed size={12} /> Re-center
              </button>
            </div>

            <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-1">
              {driveTimes.length === 0 && !driveTimesLoading && (
                <p className="text-xs text-white/40">{origin ? 'No facilities in range.' : 'Share your location to compute drive times.'}</p>
              )}
              {driveTimes.map((entry, index) => {
                const kind = entry.facilityKind as FacilityKind
                const Icon = KIND_META[kind]?.icon ?? MapPin
                return (
                  <div
                    key={entry.facilityId}
                    className={`rounded-lg border px-3 py-2.5 ${
                      index === 0 ? 'border-[#42d6a0]/40 bg-[#42d6a0]/[.05]' : 'border-white/[.06] bg-white/[.02]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-medium">
                          <Icon size={13} style={{ color: KIND_META[kind]?.color }} />
                          <span className="truncate">{entry.facilityName}</span>
                          {index === 0 && <span className="rounded bg-[#42d6a0]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#66e0b3]">FASTEST</span>}
                        </div>
                        <div className="mt-0.5 text-[10px] text-white/35">
                          {entry.durationMinutes} min · {entry.distanceKm} km · {entry.source === 'osrm' ? 'live road network' : 'estimated'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void routeTo({ facilityId: entry.facilityId, name: entry.facilityName, facilityName: entry.facilityName, lat: entry.lat, lon: entry.lon })}
                        disabled={routing}
                        className="shrink-0 rounded-md border border-[#42d6a0]/40 px-2.5 py-1.5 text-[10px] text-[#a8f2d3] transition hover:bg-[#42d6a0]/10 disabled:opacity-50"
                      >
                        {routing && selected?.facilityId === entry.facilityId ? 'Routing…' : 'Navigate'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Active incidents</h2>
              <button
                type="button"
                onClick={() => setOpenReport((v) => !v)}
                className="flex items-center gap-1 rounded-md border border-[#42d6a0]/40 px-2.5 py-1.5 text-[10px] text-[#a8f2d3] hover:bg-[#42d6a0]/10"
              >
                <Plus size={12} /> Report
              </button>
            </div>

            {openReport && <IncidentReportForm onDone={(message) => { setOpenReport(false); setNotice(message); void loadIncidents() }} />}

            <div className="mt-3 max-h-[280px] space-y-2 overflow-y-auto pr-1">
              {openIncidents.length === 0 && <p className="text-xs text-white/40">No open incidents.</p>}
              {openIncidents.slice(0, 8).map((incident) => (
                <div key={incident.id} className="rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <AlertTriangle size={13} className="shrink-0 text-[#f6b94c]" />
                      <span className="truncate text-xs font-medium">{incident.title}</span>
                      <StatusBadge value={incident.severity} />
                    </div>
                    {incident.status === 'reported' ? (
                      <button type="button" onClick={() => void dispatchToIncident(incident)} className="shrink-0 rounded-md border border-[#38bdf8]/40 px-2.5 py-1.5 text-[10px] text-[#a5e3ff] hover:bg-[#38bdf8]/10">
                        Respond
                      </button>
                    ) : (
                      <StatusBadge value={incident.status} />
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/35">{incident.address ?? 'Bangalore'} · {incident.description || 'No further detail'}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  )
}

function IncidentReportForm({ onDone }: { onDone: (message: string) => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [address, setAddress] = useState('')
  const [kind, setKind] = useState('collision')
  const [severity, setSeverity] = useState<'low' | 'medium' | 'high'>('medium')
  const [pending, setPending] = useState(false)
  const [formError, setFormError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim()) return
    setPending(true)
    setFormError('')
    try {
      let coords: { lat: number; lon: number } | null = null
      if (navigator.geolocation) {
        coords = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (position) => resolve({ lat: position.coords.latitude, lon: position.coords.longitude }),
            () => resolve(null),
            { timeout: 4000 },
          )
        })
      }
      const response = await fetch('/api/incidents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description, kind, severity, address: address || undefined, lat: coords?.lat, lon: coords?.lon }),
      })
      const data = await response.json()
      if (!response.ok) {
        setFormError(data.error ?? 'Could not submit the incident.')
        return
      }
      setTitle('')
      setDescription('')
      setAddress('')
      onDone(`Incident "${data.incident.title}" reported to the control room.`)
    } catch {
      setFormError('Network error while submitting the incident.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2 rounded-lg border border-white/[.08] bg-white/[.02] p-3">
      <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Incident title (e.g. Two-wheel collision)" className="w-full rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-2 text-xs text-white outline-none focus:border-[#42d6a0]" />
      <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Location (e.g. Silk Board Junction)" className="w-full rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-2 text-xs text-white outline-none focus:border-[#42d6a0]" />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is happening on site?" className="min-h-16 w-full rounded-lg border border-white/[.08] bg-white/[.03] p-3 text-xs text-white outline-none focus:border-[#42d6a0]" />
      <div className="flex gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="flex-1 rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-2 text-xs text-white outline-none">
          <option value="collision">Collision</option>
          <option value="breakdown">Breakdown</option>
          <option value="flood">Flooding</option>
          <option value="fire">Fire</option>
          <option value="medical">Medical</option>
          <option value="signal">Signal fault</option>
          <option value="other">Other</option>
        </select>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as 'low' | 'medium' | 'high')} className="flex-1 rounded-lg border border-white/[.08] bg-white/[.03] px-3 py-2 text-xs text-white outline-none">
          <option value="low">Low severity</option>
          <option value="medium">Medium severity</option>
          <option value="high">High severity</option>
        </select>
      </div>
      {formError && <p className="text-[10px] text-[#ffaaa5]">{formError}</p>}
      <button type="submit" disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#42d6a0] px-3 py-2.5 text-xs font-semibold text-[#07110e] disabled:opacity-60">
        {pending && <Ambulance size={13} className="animate-pulse" />}
        {pending ? 'Submitting…' : 'Submit incident'}
      </button>
    </form>
  )
}
