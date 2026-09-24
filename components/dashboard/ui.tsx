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
        <p className="mt-1 text-xs text-white/40">{description}</p>
      </div>
      {action && (
        <button
          type="button"
          onClick={onAction}
          disabled={actionPending}
          className="rounded-lg border border-white/[.1] px-3 py-2 text-xs text-white/65 transition hover:border-[#42d6a0]/50 disabled:opacity-50"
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
        tone === 'ok' ? 'border-[#42d6a0]/25 bg-[#42d6a0]/10 text-[#a8f2d3]' : 'border-[#fb5b55]/30 bg-[#fb5b55]/10 text-[#ffaaa5]'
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
    <div className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
      <div className="flex justify-between text-xs text-white/45">
        <span>{label}</span>
        {(() => {
          const Icon = icon
          return <Icon size={15} className="text-[#42d6a0]" />
        })()}
      </div>
      <div className="mt-3 text-2xl font-semibold">{value}</div>
      <div className="mt-1 text-[10px] text-[#42d6a0]">{detail}</div>
    </div>
  )
}

export function ActionCard({ icon: Icon, title, text, children }: { icon: React.ComponentType<{ size?: number; className?: string }>; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/[.07] bg-[#0e141b] p-4">
      <Icon size={16} className="text-[#42d6a0]" />
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-white/40">{text}</p>
      {children}
    </div>
  )
}

const STATUS_STYLES: Record<string, string> = {
  recommended: 'border-[#42d6a0]/60 bg-[#42d6a0]/15 text-[#a8f2d3]',
  reported: 'border-[#f6b94c]/40 bg-[#f6b94c]/10 text-[#ffd98a]',
  dispatched: 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#a5e3ff]',
  resolved: 'border-[#42d6a0]/40 bg-[#42d6a0]/10 text-[#a8f2d3]',
  online: 'border-[#42d6a0]/40 bg-[#42d6a0]/10 text-[#a8f2d3]',
  degraded: 'border-[#f6b94c]/40 bg-[#f6b94c]/10 text-[#ffd98a]',
  offline: 'border-[#fb5b55]/40 bg-[#fb5b55]/10 text-[#ffaaa5]',
  available: 'border-[#42d6a0]/40 bg-[#42d6a0]/10 text-[#a8f2d3]',
  'en-route': 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#a5e3ff]',
  maintenance: 'border-white/20 bg-white/5 text-white/60',
  high: 'border-[#fb5b55]/40 bg-[#fb5b55]/10 text-[#ffaaa5]',
  medium: 'border-[#f6b94c]/40 bg-[#f6b94c]/10 text-[#ffd98a]',
  low: 'border-white/20 bg-white/5 text-white/60',
}

export function StatusBadge({ value }: { value: string }) {
  const style = STATUS_STYLES[value] ?? 'border-white/20 bg-white/5 text-white/60'
  return <span className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-medium capitalize ${style}`}>{value.replace('-', ' ')}</span>
}
