import { db, isDatabaseReachable, markDatabaseUnreachable } from '@/lib/db'
import { auditLog } from '@/lib/db/schema'
import { auth } from '@/lib/auth'

export type ApiUser = {
  id: string
  name: string
  email: string
  role?: string | null
} | null

/** Returns the caller's session user for API route guards (null when signed out). */
export async function getApiUser(request: Request): Promise<ApiUser> {
  // Skip Better Auth while the database is down; see isDatabaseReachable.
  if (!(await isDatabaseReachable())) return null
  try {
    const session = await auth.api.getSession({ headers: request.headers })
    if (!session?.user) return null
    return { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role }
  } catch {
    markDatabaseUnreachable()
    return null
  }
}

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status })
}

export async function requireApiUser(request: Request, roles?: string[]) {
  const user = await getApiUser(request)
  if (!user) return { user: null, response: jsonError('Sign in to continue.', 401) }
  if (roles && roles.length > 0 && !roles.includes(user.role ?? 'public-user')) {
    return { user: null, response: jsonError('Your workspace role does not permit this action.', 403) }
  }
  return { user, response: null }
}

export async function writeAudit(entry: {
  actor: string
  actorRole?: string | null
  action: string
  detail?: string
}) {
  await db.insert(auditLog).values({
    id: crypto.randomUUID(),
    actor: entry.actor,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    detail: entry.detail ?? '',
  })
}
