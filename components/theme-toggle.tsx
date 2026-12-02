'use client'

import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '@/components/theme-provider'

/** Compact cycling toggle: light → dark → system. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { mode, cycle } = useTheme()
  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  const label = mode === 'light' ? 'Light theme' : mode === 'dark' ? 'Dark theme' : 'Follow system theme'

  return (
    <button
      type="button"
      onClick={cycle}
      title={`${label}: click to switch`}
      aria-label={label}
      className={`grid size-9 place-items-center rounded-lg border border-border text-foreground/60 transition hover:border-brand/50 hover:text-foreground ${className}`}
    >
      <Icon size={15} />
    </button>
  )
}
