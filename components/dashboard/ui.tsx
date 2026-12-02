'use client'

import type { ReactNode } from 'react'

export function PageIntro({
  title,
  description,
  action,
  onAction,
  actionPending,
}: {
  title: string
  description: string
  action?: string
  onAction?: () => void
  actionPending?: boolean
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="mt-1 text-xs text-foreground/40">{description}</p>
      </div>
      {action && (
        <button
          type="button"
          onClick={onAction}
          disabled={actionPending}
          className="rounded-lg border border-border px-3 py-2 text-xs text-foreground/65 transition hover:border-brand/50 disabled:opacity-50"
        >
          {actionPending ? 'Working…' : action}
        </button>
      )}
    </div>
  )
}

export function Notice({ children, tone = 'ok' }: { children: ReactNode; tone?: 'ok' | 'error' }) {
  return (
    <div
      role="status"
      className={`mb-4 rounded-lg border px-3 py-2 text-xs ${
        tone === 'ok' ? 'border-brand/25 bg-brand/10 text-brand-em' : 'border-danger/30 bg-danger/10 text-err'
      }`}
    >
      {children}
    </div>
  )
}

export function Metric({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>
  label: string
  value: string
  detail: string
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex justify-between text-xs text-foreground/45">
        <span>{label}</span>
        {(() => {
          const Icon = icon
          return <Icon size={15} className="text-brand" />
        })()}
      </div>
      <div className="mt-3 text-2xl font-semibold">{value}</div>
      <div className="mt-1 text-[10px] text-brand">{detail}</div>
    </div>
  )
}

export function ActionCard({ icon: Icon, title, text, children }: { icon: React.ComponentType<{ size?: number; className?: string }>; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <Icon size={16} className="text-brand" />
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-foreground/40">{text}</p>
      {children}
    </div>
  )
}

const STATUS_STYLES: Record<string, string> = {
  recommended: 'border-brand/60 bg-brand/15 text-brand-em',
  reported: 'border-warm/40 bg-warm/10 text-warn',
  dispatched: 'border-info/40 bg-info/10 text-info-em',
  resolved: 'border-brand/40 bg-brand/10 text-brand-em',
  online: 'border-brand/40 bg-brand/10 text-brand-em',
  degraded: 'border-warm/40 bg-warm/10 text-warn',
  offline: 'border-danger/40 bg-danger/10 text-err',
  available: 'border-brand/40 bg-brand/10 text-brand-em',
  'en-route': 'border-info/40 bg-info/10 text-info-em',
  maintenance: 'border-foreground/20 bg-foreground/5 text-foreground/60',
  high: 'border-danger/40 bg-danger/10 text-err',
  medium: 'border-warm/40 bg-warm/10 text-warn',
  low: 'border-foreground/20 bg-foreground/5 text-foreground/60',
}

export function StatusBadge({ value }: { value: string }) {
  const style = STATUS_STYLES[value] ?? 'border-foreground/20 bg-foreground/5 text-foreground/60'
  return <span className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-medium capitalize ${style}`}>{value.replace('-', ' ')}</span>
}
