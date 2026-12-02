'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Activity, AlertTriangle, BrainCircuit, CircleGauge, LogOut, MapPin, Phone, Radio, Route, Siren, Users, Zap } from 'lucide-react'
import { AiCopilot } from '@/components/ai/copilot'

/** One-tap national emergency numbers (India). */
const SOS_CONTACTS = [
  { label: 'Police', number: '100', color: '#f6b94c' },
  { label: 'Fire', number: '101', color: '#fb5b55' },
  { label: 'Ambulance', number: '108', color: '#38bdf8' },
  { label: 'SOS', number: '112', color: '#fb5b55' },
]
import { signOut } from '@/lib/auth-client'
import { ThemeToggle } from '@/components/theme-toggle'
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
  { href: '/insights', label: 'AI insights', icon: BrainCircuit, roles: ['admin', 'traffic-operator', 'service-staff'] },
  { href: '/twin', label: 'Digital twin', icon: MapPin, roles: ['admin', 'traffic-operator', 'service-staff', 'public-user'] },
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
    <main className="min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-sidebar p-5 lg:flex">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-brand/15 text-brand">
              <Zap size={18} fill="currentColor" />
            </div>
            <div className="text-sm font-semibold">
              UrbanFlow <span className="text-brand">AI</span>
              <div className="text-[10px] font-normal uppercase tracking-[.16em] text-foreground/30">Bangalore mobility</div>
            </div>
          </div>

          <div className="mt-10 rounded-xl border border-brand/20 bg-brand/[.06] p-3">
            <div className="text-[10px] uppercase tracking-wider text-brand">Signed in as</div>
            <div className="mt-1 truncate text-sm font-medium">{userName}</div>
            <div className="mt-1 text-[11px] text-foreground/45">{ROLE_NAMES[role]}</div>
          </div>

          <nav className="mt-8 flex-1 space-y-1 overflow-y-auto">
            {items.map(({ href, label, icon: Icon }) => {
              const active = pathname === href || (href !== '/admin' && pathname.startsWith(`${href}/`))
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs transition ${
                    active ? 'bg-foreground/7 text-foreground' : 'text-foreground/55 hover:bg-foreground/4 hover:text-foreground/80'
                  }`}
                >
                  <Icon size={16} />
                  {label}
                </Link>
              )
            })}
          </nav>

          <div className="mt-6 rounded-xl border border-border bg-foreground/3 p-3 text-[11px] text-foreground/45">
            <div className="flex items-center gap-2 text-foreground/70">
              <span className="size-2 rounded-full bg-brand" />
              Services online
            </div>
            <div className="mt-2">Map, routing and traffic feeds ready.</div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="flex min-h-[72px] items-center justify-between border-b border-border px-5 py-4 lg:px-8">
            <div className="lg:hidden">
              <div className="text-sm font-semibold">
                UrbanFlow <span className="text-brand">AI</span>
              </div>
              <div className="text-[10px] text-foreground/35">{ROLE_NAMES[role]}</div>
            </div>
            <div className="hidden lg:block text-xs text-foreground/35">Bengaluru traffic operations</div>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <div className="hidden items-center gap-1.5 md:flex" aria-label="Emergency quick dial">
                <Phone size={13} className="text-brand" />
                {SOS_CONTACTS.map(({ label, number, color }) => (
                  <a
                    key={number}
                    href={`tel:${number}`}
                    title={`Call ${label} (${number})`}
                    className="rounded-md border px-2 py-1 text-[10px] font-semibold transition hover:brightness-125"
                    style={{ borderColor: `${color}55`, color }}
                  >
                    {number}
                  </a>
                ))}
              </div>
              <nav className="flex items-center gap-1 lg:hidden">
                {items.slice(0, 3).map(({ href, label }) => (
                  <Link key={href} href={href} className={`rounded-lg px-2 py-1 text-[10px] ${pathname === href ? 'bg-foreground/10 text-foreground' : 'text-foreground/50'}`}>
                    {label.split(' ')[0]}
                  </Link>
                ))}
              </nav>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-foreground/65 transition hover:border-brand/50 disabled:opacity-50"
              >
                <LogOut size={14} />
                {signingOut ? 'Signing out…' : 'Log out'}
              </button>
            </div>
          </header>
          <div className="p-5 lg:p-8">{children}</div>
        </section>
      </div>
      <AiCopilot />
    </main>
  )
}

/** Convenience hook so dashboards can render the shell without prop drilling. */
export function useShell(role: Role, userName: string) {
  return (content: ReactNode) => <DashboardShell role={role} userName={userName}>{content}</DashboardShell>
}

export { ROLE_HOME, ROLE_NAMES }
