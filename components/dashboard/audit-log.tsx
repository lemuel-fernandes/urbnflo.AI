'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Notice, PageIntro } from '@/components/dashboard/ui'
import type { AuditRecord } from '@/lib/types'

export function AuditLogView({ userName }: { userName: string }) {
  const [entries, setEntries] = useState<AuditRecord[]>([])
  const [last24h, setLast24h] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/audit', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not load the audit log.')
        return
      }
      setEntries(data.entries ?? [])
      setLast24h(data.last24h ?? null)
      setError('')
    } catch {
      setError('Network error while loading the audit log.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <DashboardShell role="admin" userName={userName}>
      <PageIntro
        title="System audit"
        description="Every dispatch, junction change and role update is recorded here."
        action="Refresh"
        onAction={() => void load()}
        actionPending={loading}
      />
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <div className="text-xs text-white/45">Events (24h)</div>
          <div className="mt-3 text-2xl font-semibold">{last24h ?? '—'}</div>
          <div className="mt-1 text-[10px] text-[#42d6a0]">Recorded operations</div>
        </div>
        <div className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
          <div className="text-xs text-white/45">Entries shown</div>
          <div className="mt-3 text-2xl font-semibold">{entries.length}</div>
          <div className="mt-1 text-[10px] text-white/35">Most recent 50</div>
        </div>
      </div>

      <section className="mt-5 rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Activity size={15} className="text-[#42d6a0]" /> Operational events
        </h2>
        <div className="mt-3 space-y-2">
          {entries.length === 0 && !loading && <p className="text-xs text-white/40">No audit events recorded yet.</p>}
          {entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{entry.actor}</span>
                  {entry.actorRole && <span className="rounded bg-white/5 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-white/40">{entry.actorRole}</span>}
                  <span className="text-[#42d6a0]">{entry.action}</span>
                </div>
                {entry.detail && <div className="mt-0.5 truncate text-[10px] text-white/40">{entry.detail}</div>}
              </div>
              <span className="text-[10px] text-white/30">{formatDateTime(entry.createdAt)}</span>
            </div>
          ))}
        </div>
      </section>
    </DashboardShell>
  )
}

function formatDateTime(value: string) {
  try {
    return new Date(value).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  } catch {
    return value
  }
}
