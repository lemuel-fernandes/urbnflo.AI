import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'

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

/** Authenticated session or redirect to sign-in. */
export async function requireSession() {
  const session = await auth.api.getSession({ headers: await headers() })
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
