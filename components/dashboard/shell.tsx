'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Activity, AlertTriangle, CircleGauge, LogOut, MapPin, Radio, Route, Siren, Users, Zap } from 'lucide-react'
import { signOut } from '@/lib/auth-client'
import type { Role } from '@/lib/types'

const ROLE_HOME: Record<Role, string> = {
  admin: '/admin',
  'traffic-operator': '/traffic',
  'service-staff': '/respond',
  'public-user': '/plan',
}

const ROLE_NAMES: Record<Role, string> = {
  admin: 'Administrator workspace',
  'traffic-operator': 'Traffic operations workspace',
  'service-staff': 'Emergency services workspace',
  'public-user': 'Public route planner',
}

type NavItem = { href: string; label: string; icon: typeof Route; roles: Role[] }

const NAV_ITEMS: NavItem[] = [
  { href: '/admin', label: 'System overview', icon: CircleGauge, roles: ['admin'] },
  { href: '/admin/users', label: 'User access', icon: Users, roles: ['admin'] },
  { href: '/admin/audit', label: 'System audit', icon: Activity, roles: ['admin'] },
  { href: '/traffic', label: 'Live traffic', icon: Radio, roles: ['traffic-operator'] },
  { href: '/traffic/junctions', label: 'Junction controls', icon: MapPin, roles: ['traffic-operator'] },
  { href: '/respond', label: 'Emergency routing', icon: Siren, roles: ['service-staff', 'admin'] },
  { href: '/respond/incidents', label: 'Incident board', icon: AlertTriangle, roles: ['service-staff', 'admin'] },
  { href: '/plan', label: 'Plan a route', icon: Route, roles: ['public-user'] },
  { href: '/plan/live', label: 'Live conditions', icon: Radio, roles: ['public-user', 'admin', 'traffic-operator', 'service-staff'] },
]

export function DashboardShell({ role, userName, children }: { role: Role; userName: string; children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [signingOut, setSigningOut] = useState(false)
  const items = NAV_ITEMS.filter((item) => item.roles.includes(role))

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await signOut({ fetchOptions: { onSuccess: () => window.location.assign('/sign-in') } })
    } catch {
      window.location.assign('/sign-in')
    }
  }

  return (
    <main className="min-h-screen bg-[#090d12] text-[#ecf2f7]">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-white/[.07] bg-[#0b1016] p-5 lg:flex">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-[#42d6a0]/15 text-[#42d6a0]">
              <Zap size={18} fill="currentColor" />
            </div>
            <div className="text-sm font-semibold">
              UrbanFlow <span className="text-[#42d6a0]">AI</span>
              <div className="text-[10px] font-normal uppercase tracking-[.16em] text-white/30">Bangalore mobility</div>
            </div>
          </div>

          <div className="mt-10 rounded-xl border border-[#42d6a0]/20 bg-[#42d6a0]/[.06] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#42d6a0]">Signed in as</div>
            <div className="mt-1 truncate text-sm font-medium">{userName}</div>
            <div className="mt-1 text-[11px] text-white/45">{ROLE_NAMES[role]}</div>
          </div>

          <nav className="mt-8 flex-1 space-y-1 overflow-y-auto">
            {items.map(({ href, label, icon: Icon }) => {
              const active = pathname === href || (href !== '/admin' && pathname.startsWith(`${href}/`))
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs transition ${
                    active ? 'bg-white/[.07] text-white' : 'text-white/55 hover:bg-white/[.04] hover:text-white/80'
                  }`}
                >
                  <Icon size={16} />
                  {label}
                </Link>
              )
            })}
          </nav>

          <div className="mt-6 rounded-xl border border-white/[.08] bg-white/[.025] p-3 text-[11px] text-white/45">
            <div className="flex items-center gap-2 text-white/70">
              <span className="size-2 rounded-full bg-[#42d6a0]" />
              Services online
            </div>
            <div className="mt-2">Map, routing and traffic feeds ready.</div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="flex min-h-[72px] items-center justify-between border-b border-white/[.07] px-5 py-4 lg:px-8">
            <div className="lg:hidden">
              <div className="text-sm font-semibold">
                UrbanFlow <span className="text-[#42d6a0]">AI</span>
              </div>
              <div className="text-[10px] text-white/35">{ROLE_NAMES[role]}</div>
            </div>
            <div className="hidden lg:block text-xs text-white/35">Bangalore command center</div>
            <div className="flex items-center gap-3">
              <nav className="flex items-center gap-1 lg:hidden">
                {items.slice(0, 3).map(({ href, label }) => (
                  <Link key={href} href={href} className={`rounded-lg px-2 py-1 text-[10px] ${pathname === href ? 'bg-white/10 text-white' : 'text-white/50'}`}>
                    {label.split(' ')[0]}
                  </Link>
                ))}
              </nav>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex items-center gap-2 rounded-lg border border-white/[.1] px-3 py-2 text-xs text-white/65 transition hover:border-[#42d6a0]/50 disabled:opacity-50"
              >
                <LogOut size={14} />
                {signingOut ? 'Signing out…' : 'Log out'}
              </button>
            </div>
          </header>
          <div className="p-5 lg:p-8">{children}</div>
        </section>
      </div>
    </main>
  )
}

/** Convenience hook so dashboards can render the shell without prop drilling. */
export function useShell(role: Role, userName: string) {
  return (content: ReactNode) => <DashboardShell role={role} userName={userName}>{content}</DashboardShell>
}

export { ROLE_HOME, ROLE_NAMES }
