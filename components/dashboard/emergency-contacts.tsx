'use client'

import { useEffect, useMemo, useState } from 'react'
import { Flame, Hospital, Loader2, MapPin, Phone, ShieldAlert } from 'lucide-react'
import type { FacilityKind, NearbyFacility } from '@/lib/types'

export const KIND_META: Record<FacilityKind, { label: string; color: string; icon: typeof Hospital }> = {
  hospital: { label: 'Hospitals', color: '#38bdf8', icon: Hospital },
  'fire-station': { label: 'Fire stations', color: '#fb5b55', icon: Flame },
  'police-station': { label: 'Police stations', color: '#f6b94c', icon: ShieldAlert },
}

const CITY_CENTER = { lat: 12.9352, lon: 77.6412 }

type Props = {
  /** Called when the user picks a facility to navigate to. */
  onNavigate?: (facility: { id: string; name: string; lat: number; lon: number; kind: FacilityKind; phone: string | null }) => void
  selectedId?: string | null
  /** Load contacts for this position (defaults to city centre). */
  origin?: { lat: number; lon: number } | null
  maxItems?: number
  className?: string
}

/**
 * Click-to-call emergency directory around a point.
 * Merges live OpenStreetMap facilities with the curated database via the API.
 */
export function EmergencyContacts({ onNavigate, selectedId = null, origin = null, maxItems = 12, className = '' }: Props) {
  const [kinds, setKinds] = useState<FacilityKind[]>(['hospital', 'fire-station', 'police-station'])
  const [results, setResults] = useState<NearbyFacility[]>([])
  const [loading, setLoading] = useState(false)
  const [live, setLive] = useState(false)

  const point = origin ?? CITY_CENTER

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon), kinds: kinds.join(',') })
    fetch(`/api/facilities/nearby?${params}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return
        setResults(data.results ?? [])
        setLive(Boolean(data.live))
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point.lat, point.lon, kinds])

  const visible = useMemo(() => results.slice(0, maxItems), [results, maxItems])

  return (
    <section className={`rounded-xl border border-border bg-card p-4 ${className}`}>
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Phone size={14} className="text-brand" /> Emergency contacts
        </h2>
        {loading && <Loader2 size={14} className="animate-spin text-brand" />}
      </div>
      <p className="mt-1 text-[10px] text-foreground/35">
        {live ? 'Live OpenStreetMap directory' : 'Curated city directory'} · tap a number to call
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {(Object.keys(KIND_META) as FacilityKind[]).map((kind) => {
          const active = kinds.includes(kind)
          const Icon = KIND_META[kind].icon
          return (
            <button
              type="button"
              key={kind}
              onClick={() => setKinds((prev) => (active ? prev.filter((k) => k !== kind) : [...prev, kind]))}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] transition ${
                active ? 'border-brand/60 bg-brand/10 text-foreground' : 'border-border text-foreground/45 hover:text-foreground/80'
              }`}
            >
              <Icon size={11} style={{ color: KIND_META[kind].color }} />
              {KIND_META[kind].label}
            </button>
          )
        })}
      </div>

      <div className="mt-3 max-h-[320px] space-y-2 overflow-y-auto pr-1">
        {visible.length === 0 && !loading && <p className="text-xs text-foreground/40">No facilities found for this area.</p>}
        {visible.map((entry) => {
          const f = entry.facility
          const Icon = KIND_META[f.kind]?.icon ?? MapPin
          const selected = selectedId === f.id
          return (
            <div
              key={f.id}
              className={`rounded-lg border px-3 py-2.5 ${selected ? 'border-brand/50 bg-brand/[.06]' : 'border-border bg-foreground/2'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <Icon size={13} className="shrink-0" style={{ color: KIND_META[f.kind]?.color }} />
                    <span className="truncate">{f.name}</span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-foreground/35">
                    {entry.distanceKm} km {entry.bearing}
                    {f.address ? ` · ${f.address}` : ''}
                  </div>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate({ id: f.id, name: f.name, lat: f.lat, lon: f.lon, kind: f.kind, phone: f.phone })}
                    className="shrink-0 rounded-md border border-brand/40 px-2.5 py-1.5 text-[10px] text-brand-em transition hover:bg-brand/10"
                  >
                    Route
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                {f.phone ? (
                  <a
                    href={`tel:${f.phone.replace(/\s+/g, '')}`}
                    className="flex items-center gap-1.5 rounded-md bg-brand/15 px-2 py-1 text-[10px] font-semibold text-brand-em transition hover:bg-brand/25"
                  >
                    <Phone size={10} /> {f.phone}
                  </a>
                ) : (
                  <span className="text-[10px] text-foreground/25">No phone listed</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
