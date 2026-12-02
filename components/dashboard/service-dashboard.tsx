'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Ambulance,
  CheckCircle2,
  Flame,
  Hospital,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Plus,
  ShieldAlert,
  Siren,
  Square,
  Timer,
} from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { EmergencyContacts, KIND_META } from '@/components/dashboard/emergency-contacts'
import { IncidentReportForm } from '@/components/dashboard/incident-report-form'
import { Metric, Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import { useLiveNavigation } from '@/lib/use-live-navigation'
import { googleMapsRouteUrl } from '@/lib/navigation'
import type { FacilityKind, IncidentRecord, NearbyFacility, Role } from '@/lib/types'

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
  phone?: string | null
  address?: string | null
  source: 'osrm' | 'estimate'
}

type RouteTarget = {
  id?: string
  facilityId?: string
  name: string
  facilityName?: string
  lat: number
  lon: number
  phone?: string | null
}

type RouteState = { summary: string; destinationName: string; destination: { lat: number; lon: number }; geometry: [number, number][] } | null

function ServiceBody({ userName }: { userName: string }) {
  const [kinds, setKinds] = useState<FacilityKind[]>(['hospital', 'fire-station', 'police-station'])
  const [origin, setOrigin] = useState<{ lat: number; lon: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [nearby, setNearby] = useState<NearbyFacility[]>([])
  const [nearbyLoading, setNearbyLoading] = useState(false)
  const [driveTimes, setDriveTimes] = useState<DriveTimeResult[]>([])
  const [driveTimesLoading, setDriveTimesLoading] = useState(false)
  const [route, setRoute] = useState<RouteState>(null)
  const [selected, setSelected] = useState<RouteTarget | null>(null)
  const [routing, setRouting] = useState(false)
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [openReport, setOpenReport] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const nav = useLiveNavigation()
  const offRouteHandledRef = useRef(false)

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
      () => fallbackToCityCenter('Location permission denied: using Bangalore city center instead.'),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  }

  function fallbackToCityCenter(message: string) {
    setOrigin({ lat: 12.9352, lon: 77.6412 })
    setLocating(false)
    setLocationError(message)
  }

  function setLocationError(message: string) {
    setError(message)
    setTimeout(() => setError(''), 6000)
  }

  async function startNavigation(target: RouteTarget) {
    if (!origin) {
      requestLocation()
      return
    }
    setSelected(target)
    setNotice('')
    setError('')
    setRouting(true)
    try {
      const params = new URLSearchParams({
        start: 'Current location',
        end: target.name,
        lat: String(origin.lat),
        lon: String(origin.lon),
        endLat: String(target.lat),
        endLon: String(target.lon),
      })
      const response = await fetch(`/api/routes/optimize?${params}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Routing failed. Try again.')
        return
      }
      // Navigate along whichever route is actually faster (the junction-graph
      // "best path" can detour when junctions are sparse).
      const best = data.best as { geometry?: [number, number][]; durationMinutes?: number } | undefined
      const direct = data.direct as { geometry?: [number, number][]; durationMinutes?: number } | undefined
      const bestGeometry = best && Array.isArray(best.geometry) && best.geometry.length > 1 ? best.geometry : null
      const directGeometry = direct && Array.isArray(direct.geometry) && direct.geometry.length > 1 ? direct.geometry : null
      const useDirect = directGeometry != null && (bestGeometry == null || (direct?.durationMinutes ?? 999) <= (best?.durationMinutes ?? 0))
      const geometry = useDirect ? directGeometry! : bestGeometry!
      const plannedMinutes = useDirect ? (direct?.durationMinutes ?? null) : (best?.durationMinutes ?? null)
      if (geometry.length < 2) {
        setError('No usable route geometry was returned.')
        return
      }
      const destination = { lat: target.lat, lon: target.lon }
      setRoute({ summary: data.summary, destinationName: target.name, destination, geometry })
      offRouteHandledRef.current = false
      nav.start(geometry, destination, { plannedMinutes })
    } catch {
      setError('Routing service is temporarily unavailable.')
    } finally {
      setRouting(false)
    }
  }

  // Auto re-route when GPS drifts off the planned path.
  useEffect(() => {
    if (nav.offRoute && route && origin && !offRouteHandledRef.current) {
      offRouteHandledRef.current = true
      setNotice('You went off the planned route: recalculating…')
      void (async () => {
        try {
          const params = new URLSearchParams({
            start: 'Current location',
            end: route.destinationName,
            lat: String(nav.position?.lat ?? origin.lat),
            lon: String(nav.position?.lon ?? origin.lon),
            endLat: String(route.destination.lat),
            endLon: String(route.destination.lon),
          })
          const response = await fetch(`/api/routes/optimize?${params}`, { cache: 'no-store' })
          const data = await response.json()
          if (response.ok) {
            const best = data.best as { geometry?: [number, number][]; durationMinutes?: number } | undefined
            const direct = data.direct as { geometry?: [number, number][]; durationMinutes?: number } | undefined
            const bestGeometry = best && Array.isArray(best.geometry) && best.geometry.length > 1 ? best.geometry : null
            const directGeometry = direct && Array.isArray(direct.geometry) && direct.geometry.length > 1 ? direct.geometry : null
            const useDirect = directGeometry != null && (bestGeometry == null || (direct?.durationMinutes ?? 999) <= (best?.durationMinutes ?? 0))
            const geometry = useDirect ? directGeometry! : bestGeometry!
            const plannedMinutes = useDirect ? (direct?.durationMinutes ?? null) : (best?.durationMinutes ?? null)
            if (geometry.length > 1) {
              setRoute({ summary: data.summary, destinationName: route.destinationName, destination: route.destination, geometry })
              nav.updateRoute(geometry, route.destination, { plannedMinutes })
              setNotice('New route ready: following your live position.')
            }
          }
        } catch {
          // keep old route
        } finally {
          setTimeout(() => { offRouteHandledRef.current = false }, 30000)
          setTimeout(() => setNotice(''), 6000)
        }
      })()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.offRoute])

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
        await startNavigation({ name: data.incident.title, lat: data.incident.lat, lon: data.incident.lon })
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
      label: n.facility.name,
      kind: 'facility',
      popupHtml:
        `<div class="uf-sub">${n.distanceKm} km ${n.bearing}${n.facility.address ? ` · ${n.facility.address}` : ''}</div>` +
        (n.facility.phone
          ? `<a class="uf-call" href="tel:${n.facility.phone.replace(/\s+/g, '')}">📞 ${n.facility.phone}</a>`
          : `<div class="uf-none">No phone listed</div>`),
    }))
    for (const incident of incidents.filter((i) => i.status !== 'resolved')) {
      list.push({ id: incident.id, lng: incident.lon, lat: incident.lat, color: incident.severity === 'high' ? '#fb5b55' : '#f6b94c', label: `${incident.title} (${incident.status})`, kind: 'incident' })
    }
    if (route) {
      list.push({
        id: 'nav-destination',
        lng: route.destination.lon,
        lat: route.destination.lat,
        color: '#ffffff',
        label: route.destinationName,
        kind: 'destination',
      })
    }
    return list
  }, [nearby, incidents, route])

  const googleUrl = route
    ? googleMapsRouteUrl({
        origin: origin ?? { lat: route.geometry[0][1], lon: route.geometry[0][0] },
        destination: route.destination,
        geometry: route.geometry,
      })
    : null

  const openIncidents = incidents.filter((i) => i.status !== 'resolved')
  const fastest = driveTimes[0]

  return (
    <>
      <PageIntro
        title="Emergency response routing"
        description="Nearest hospitals, fire stations and police stations ranked by drive time, with contacts and GPS tracking."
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
            subheading={
              nav.tracking
                ? `LIVE: ${nav.remainingKm ?? '…'} km left · ${nav.remainingMin ?? '…'} min ETA${nav.offRoute ? ' · off-route' : ''}`
                : origin
                  ? `Centered on ${origin.lat.toFixed(4)}, ${origin.lon.toFixed(4)}: click any marker for contacts`
                  : 'Share your location to see every nearby facility with contacts'
            }
            markers={markers}
            route={route ? { geometry: route.geometry } : null}
            userLocation={nav.position ? { lat: nav.position.lat, lon: nav.position.lon } : origin}
            traveledGeometry={nav.tracking ? nav.traveledGeometry : null}
            center={nav.position ?? origin ?? undefined}
            zoom={nav.tracking ? 14.5 : origin ? 12.5 : 11.2}
            className="h-[480px] min-h-[480px]"
          />

          {route && !nav.tracking && (
            <div className="mt-3 rounded-xl border border-brand/25 bg-brand/[.06] px-4 py-3 text-xs text-brand-em">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Navigation size={13} /> Route to {route.destinationName}
                </div>
                {googleUrl && (
                  <a
                    href={googleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-md border border-brand/50 px-2.5 py-1.5 text-[10px] font-semibold text-brand-em transition hover:bg-brand/10"
                    aria-label="Navigate this route in Google Maps"
                  >
                    <Navigation size={11} /> Navigate
                  </a>
                )}
              </div>
              <div className="mt-1 text-foreground/70">{route.summary}</div>
            </div>
          )}

          {nav.tracking && (
            <div className="mt-3 rounded-xl border border-brand/40 bg-brand/[.08] px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-semibold text-brand-em">
                  <span className="relative flex size-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-60" />
                    <span className="relative inline-flex size-2 rounded-full bg-brand" />
                  </span>
                  LIVE navigation · to {route?.destinationName}
                </div>
                <div className="flex items-center gap-4 text-foreground/80">
                  <span>{nav.remainingKm} km left</span>
                  <span>{nav.remainingMin} min ETA</span>
                  {nav.position?.speedKph != null && <span>{Math.round(nav.position.speedKph)} km/h</span>}
                </div>
                <div className="flex items-center gap-2">
                  {googleUrl && (
                    <a
                      href={googleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 rounded-md border border-brand/50 px-2.5 py-1.5 text-[10px] font-semibold text-brand-em transition hover:bg-brand/10"
                      aria-label="Navigate this route in Google Maps"
                    >
                      <Navigation size={10} /> Navigate
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={nav.stop}
                    className="flex items-center gap-1.5 rounded-md border border-danger/50 px-2.5 py-1.5 text-[10px] font-semibold text-err hover:bg-danger/10"
                  >
                    <Square size={10} /> Stop tracking
                  </button>
                </div>
              </div>
              {nav.offRoute && <div className="mt-2 font-semibold text-warn">Off route: finding a new path…</div>}
              {nav.arrived && <div className="mt-2 flex items-center gap-1.5 font-semibold text-brand-em"><CheckCircle2 size={13} /> Arrived at {route?.destinationName}.</div>}
              {nav.error && <div className="mt-2 text-err">{nav.error}</div>}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Timer size={14} className="text-brand" /> Shortest drive times
              </h2>
              {driveTimesLoading && <Loader2 size={14} className="animate-spin text-brand" />}
            </div>
            <p className="mt-1 text-[10px] text-foreground/35">Ranked by real road travel time from your position.</p>

            <div className="mt-3 flex flex-wrap gap-2">
              {(Object.keys(KIND_META) as FacilityKind[]).map((kind) => {
                const active = kinds.includes(kind)
                return (
                  <button
                    type="button"
                    key={kind}
                    onClick={() => setKinds((prev) => (active ? prev.filter((k) => k !== kind) : [...prev, kind]))}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] transition ${
                      active ? 'border-brand/60 bg-brand/10 text-foreground' : 'border-border text-foreground/45 hover:text-foreground/80'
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
                className="ml-auto flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[10px] text-foreground/55 hover:border-brand/40 hover:text-foreground"
              >
                <LocateFixed size={12} /> Re-center
              </button>
            </div>

            <div className="mt-3 max-h-[300px] space-y-2 overflow-y-auto pr-1">
              {driveTimes.length === 0 && !driveTimesLoading && (
                <p className="text-xs text-foreground/40">{origin ? 'No facilities in range.' : 'Share your location to compute drive times.'}</p>
              )}
              {driveTimes.map((entry, index) => {
                const kind = entry.facilityKind as FacilityKind
                const Icon = KIND_META[kind]?.icon ?? MapPin
                return (
                  <div
                    key={entry.facilityId}
                    className={`rounded-lg border px-3 py-2.5 ${
                      index === 0 ? 'border-brand/40 bg-brand/[.05]' : 'border-border bg-foreground/2'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-medium">
                          <Icon size={13} style={{ color: KIND_META[kind]?.color }} />
                          <span className="truncate">{entry.facilityName}</span>
                          {index === 0 && <span className="rounded bg-brand/15 px-1.5 py-0.5 text-[9px] font-semibold text-brand-strong">FASTEST</span>}
                        </div>
                        <div className="mt-0.5 text-[10px] text-foreground/35">
                          {entry.durationMinutes} min · {entry.distanceKm} km · {entry.source === 'osrm' ? 'live road network' : 'estimated'}
                        </div>
                        {entry.phone && (
                          <a href={`tel:${entry.phone.replace(/\s+/g, '')}`} className="mt-1 inline-flex items-center gap-1 rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand-em">
                            <Phone size={9} /> {entry.phone}
                          </a>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void startNavigation({ facilityId: entry.facilityId, name: entry.facilityName, facilityName: entry.facilityName, lat: entry.lat, lon: entry.lon, phone: entry.phone })}
                        disabled={routing}
                        className="shrink-0 rounded-md border border-brand/40 px-2.5 py-1.5 text-[10px] text-brand-em transition hover:bg-brand/10 disabled:opacity-50"
                      >
                        {routing && selected?.facilityId === entry.facilityId ? 'Routing…' : 'Navigate'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <EmergencyContacts
            origin={origin}
            selectedId={selected?.facilityId ?? null}
            onNavigate={(facility) => void startNavigation({ facilityId: facility.id, name: facility.name, facilityName: facility.name, lat: facility.lat, lon: facility.lon, phone: facility.phone })}
          />

          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Active incidents</h2>
              <button
                type="button"
                onClick={() => setOpenReport((v) => !v)}
                className="flex items-center gap-1 rounded-md border border-brand/40 px-2.5 py-1.5 text-[10px] text-brand-em hover:bg-brand/10"
              >
                <Plus size={12} /> Report
              </button>
            </div>

            {openReport && <IncidentReportForm onDone={(message) => { setOpenReport(false); setNotice(message); void loadIncidents() }} />}

            <div className="mt-3 max-h-[280px] space-y-2 overflow-y-auto pr-1">
              {openIncidents.length === 0 && <p className="text-xs text-foreground/40">No open incidents.</p>}
              {openIncidents.slice(0, 8).map((incident) => (
                <div key={incident.id} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <AlertTriangle size={13} className="shrink-0 text-warm" />
                      <span className="truncate text-xs font-medium">{incident.title}</span>
                      <StatusBadge value={incident.severity} />
                    </div>
                    {incident.status === 'reported' ? (
                      <button type="button" onClick={() => void dispatchToIncident(incident)} className="shrink-0 rounded-md border border-info/40 px-2.5 py-1.5 text-[10px] text-info-em hover:bg-info/10">
                        Respond
                      </button>
                    ) : (
                      <StatusBadge value={incident.status} />
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-foreground/35">{incident.address ?? 'Bangalore'} · {incident.description || 'No further detail'}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  )
}

