import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { isDatabaseReachable, markDatabaseUnreachable } from '@/lib/db'

export type Role = 'admin' | 'traffic-operator' | 'service-staff' | 'public-user'

const HOME_BY_ROLE: Record<Role, string> = {
  admin: '/admin',
  'traffic-operator': '/traffic',
  'service-staff': '/respond',
  'public-user': '/plan',
}

export function homeForRole(role: string | null | undefined): string {
  return HOME_BY_ROLE[(role ?? 'public-user') as Role] ?? '/plan'
}

export function isStaff(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'traffic-operator' || role === 'service-staff'
}

/**
 * Session lookup that never throws. A database outage is treated as "signed
 * out" so the user gets the sign-in screen instead of a 500 page.
 */
export async function optionalSession() {
  // Read the request headers first: this marks every session-aware route as
  // dynamic. Doing it after the reachability check would let a build without a
  // database prerender authenticated pages as static redirects.
  const requestHeaders = await headers()
  // A database outage is treated as "signed out" without invoking Better Auth,
  // whose driver-level failures escape as uncaught exceptions.
  if (!(await isDatabaseReachable())) return null
  try {
    return await auth.api.getSession({ headers: requestHeaders })
  } catch {
    markDatabaseUnreachable()
    return null
  }
}

/** Authenticated session or redirect to sign-in. */
export async function requireSession() {
  const session = await optionalSession()
  if (!session?.user) redirect('/sign-in')
  return session
}

/** Authenticated session restricted to the given roles, else redirect to the user's home. */
export async function requireRole(...allowed: Role[]) {
  const session = await requireSession()
  const role = (session.user.role ?? 'public-user') as Role
  if (!allowed.includes(role)) redirect(homeForRole(role))
  return { session, role }
}
