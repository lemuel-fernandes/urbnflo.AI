import { NextResponse } from 'next/server'
import { asc, eq, sql } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { session, user as userTable } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'

const ROLES = ['admin', 'traffic-operator', 'service-staff', 'public-user']

export async function GET(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin'])
  if (!user) return response
  await ensureDatabase()

  const rows = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      role: userTable.role,
      createdAt: userTable.createdAt,
      sessions: sql<number>`(SELECT count(*)::int FROM ${session} WHERE ${session.userId} = ${userTable.id})`,
    })
    .from(userTable)
    .orderBy(asc(userTable.createdAt))

  const byRole = {
    admin: rows.filter((r) => r.role === 'admin').length,
    'traffic-operator': rows.filter((r) => r.role === 'traffic-operator').length,
    'service-staff': rows.filter((r) => r.role === 'service-staff').length,
    'public-user': rows.filter((r) => r.role === 'public-user').length,
  }

  return NextResponse.json(
    {
      users: rows.map((r) => ({ ...r, createdAt: r.createdAt?.toISOString() ?? new Date().toISOString() })),
      total: rows.length,
      byRole,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function PATCH(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin'])
  if (!user) return response

  const body = await request.json().catch(() => null) as { id?: string; role?: string } | null
  if (!body?.id || !body.role || !ROLES.includes(body.role)) {
    return NextResponse.json({ error: 'Provide a user id and a valid role.' }, { status: 400 })
  }
  if (body.id === user.id) {
    return NextResponse.json({ error: 'You cannot change your own role.' }, { status: 400 })
  }

  const [updated] = await db
    .update(userTable)
    .set({ role: body.role, updatedAt: new Date() })
    .where(eq(userTable.id, body.id))
    .returning()

  if (!updated) return NextResponse.json({ error: 'User not found.' }, { status: 404 })

  await writeAudit({ actor: user.name, actorRole: user.role, action: 'user.role', detail: `${updated.email} → ${updated.role}` })

  return NextResponse.json({ user: { id: updated.id, name: updated.name, email: updated.email, role: updated.role } })
}
