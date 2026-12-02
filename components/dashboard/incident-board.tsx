'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import type { IncidentRecord, Role } from '@/lib/types'

const KIND_LABELS: Record<string, string> = {
  collision: 'Collision',
  breakdown: 'Breakdown',
  flood: 'Flooding',
  fire: 'Fire',
  medical: 'Medical',
  signal: 'Signal fault',
  other: 'Other',
}

export function IncidentBoard({ userName }: { userName: string }) {
  const [incidents, setIncidents] = useState<IncidentRecord[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/incidents', { cache: 'no-store' })
      if (response.ok) setIncidents((await response.json()).incidents ?? [])
      setError('')
    } catch {
      setError('Could not load incidents.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 45_000)
    return () => window.clearInterval(timer)
  }, [load])

  async function setStatus(id: string, status: 'dispatched' | 'resolved' | 'reported') {
    setNotice('')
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
    } catch {
      setError('Network error while updating the incident.')
    }
  }

  const open = incidents.filter((i) => i.status !== 'resolved')
  const resolved = incidents.filter((i) => i.status === 'resolved')

  return (
    <DashboardShell role={'service-staff' as Role} userName={userName}>
      <PageIntro
        title="Incident board"
        description="Every reported incident across the city. Respond, dispatch and resolve from one board."
        action="Refresh"
        onAction={() => void load()}
        actionPending={loading}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle size={14} className="text-warm" /> Open incidents ({open.length})
        </h2>
        <div className="mt-3 space-y-2">
          {open.length === 0 && !loading && <p className="text-xs text-foreground/40">No open incidents. The city is quiet.</p>}
          {open.map((incident) => (
            <div key={incident.id} className="rounded-lg border border-border bg-foreground/2 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-xs font-medium">{incident.title}</span>
                  <StatusBadge value={incident.kind} />
                  <StatusBadge value={incident.severity} />
                  <StatusBadge value={incident.status} />
                </div>
                <div className="flex gap-2">
                  {incident.status === 'reported' && (
                    <button type="button" onClick={() => void setStatus(incident.id, 'dispatched')} className="rounded-md border border-info/40 px-2.5 py-1.5 text-[10px] text-info-em hover:bg-info/10">
                      Dispatch
                    </button>
                  )}
                  <button type="button" onClick={() => void setStatus(incident.id, 'resolved')} className="rounded-md border border-brand/40 px-2.5 py-1.5 text-[10px] text-brand-em hover:bg-brand/10">
                    Resolve
                  </button>
                </div>
              </div>
              <div className="mt-1 text-[10px] text-foreground/35">
                {incident.address ?? 'Bangalore'} · {KIND_LABELS[incident.kind] ?? incident.kind} · reported by {incident.reportedByName ?? 'unknown'} ·{' '}
                {new Date(incident.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                {incident.assignee ? ` · assigned ${incident.assignee}` : ''}
              </div>
              {incident.description && <div className="mt-1 text-[11px] text-foreground/55">{incident.description}</div>}
            </div>
          ))}
        </div>
      </section>

      <section className="mt-5 rounded-xl border border-border bg-card p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 size={14} className="text-brand" /> Resolved ({resolved.length})
        </h2>
        <div className="mt-3 space-y-2">
          {resolved.length === 0 && !loading && <p className="text-xs text-foreground/40">Nothing resolved yet.</p>}
          {resolved.slice(0, 10).map((incident) => (
            <div key={incident.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-foreground/2 px-3 py-2">
              <span className="truncate text-xs text-foreground/55">{incident.title}</span>
              <span className="text-[10px] text-foreground/30">{incident.assignee ?? '—'} · {new Date(incident.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          ))}
        </div>
      </section>
    </DashboardShell>
  )
}
