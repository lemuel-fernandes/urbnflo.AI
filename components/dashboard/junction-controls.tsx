'use client'

import { useCallback, useEffect, useState } from 'react'
import { MapPin, RefreshCw } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import { UrbanFlowMap, type MapMarker } from '@/components/map/urbanflow-map'
import type { JunctionRecord, Role } from '@/lib/types'

const MODES: JunctionRecord['mode'][] = ['adaptive', 'fixed', 'manual']

export function JunctionControls({ userName }: { userName: string }) {
  const [junctions, setJunctions] = useState<JunctionRecord[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/junctions', { cache: 'no-store' })
      if (response.ok) setJunctions((await response.json()).junctions ?? [])
      setError('')
    } catch {
      setError('Could not load junctions.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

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

  const markers: MapMarker[] = junctions.map((j) => ({
    id: j.id,
    lng: j.lon,
    lat: j.lat,
    color: j.status === 'online' ? '#42d6a0' : j.status === 'degraded' ? '#f6b94c' : '#fb5b55',
    label: `${j.name} · ${j.mode} mode · queue ${j.queueMeters} m`,
    kind: 'junction',
  }))

  return (
    <DashboardShell role={'traffic-operator' as Role} userName={userName}>
      <PageIntro
        title="Junction controls"
        description="Switch signal plans per junction. Changes apply immediately and are written to the audit log."
        action="Refresh"
        onAction={() => void load()}
        actionPending={loading}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <UrbanFlowMap heading="Junction network" subheading="Marker colour shows junction health" markers={markers} className="h-[440px] min-h-[440px]" />

        <section className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <MapPin size={14} className="text-[#42d6a0]" /> Signal plans
          </h2>
          <div className="mt-3 space-y-2">
            {junctions.map((junction) => (
              <div key={junction.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-medium">{junction.name}</span>
                    <StatusBadge value={junction.status} />
                  </div>
                  <div className="mt-0.5 text-[10px] text-white/35">Queue {junction.queueMeters} m · updated {new Date(junction.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                </div>
                <div className="flex gap-1">
                  {MODES.map((mode) => (
                    <button
                      type="button"
                      key={mode}
                      onClick={() => void updateJunction(junction.id, mode)}
                      disabled={junction.mode === mode}
                      className={`rounded-md border px-2.5 py-1.5 text-[10px] capitalize transition ${
                        junction.mode === mode ? 'border-[#42d6a0]/60 bg-[#42d6a0]/15 text-white' : 'border-white/[.1] text-white/55 hover:border-[#42d6a0]/40 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {junctions.length === 0 && !loading && <p className="text-xs text-white/40">No junctions registered.</p>}
            {loading && <p className="flex items-center gap-2 text-xs text-white/40"><RefreshCw size={12} className="animate-spin" /> Loading junctions…</p>}
          </div>
        </section>
      </div>
    </DashboardShell>
  )
}
