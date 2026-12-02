import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { incident } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'
import { toIncident } from '@/lib/serialize'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_request: Request, ctx: Ctx) {
  await ensureDatabase()
  const { id } = await ctx.params
  const [row] = await db.select().from(incident).where(eq(incident.id, id)).limit(1)
  if (!row) return NextResponse.json({ error: 'Incident not found.' }, { status: 404 })
  return NextResponse.json({ incident: toIncident(row) })
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { user, response } = await requireApiUser(request, ['admin', 'traffic-operator', 'service-staff'])
  if (!user) return response

  const { id } = await ctx.params
  const body = await request.json().catch(() => null) as { status?: string; assignee?: string | null } | null

  const status = body?.status
  if (status && !['reported', 'dispatched', 'resolved'].includes(status)) {
    return NextResponse.json({ error: 'Unknown incident status.' }, { status: 400 })
  }

  // Only touch the fields the caller actually sent — a status-only dispatch
  // must never reset an existing assignment.
  const patch: { status?: string; assignee?: string | null; updatedAt: Date } = { updatedAt: new Date() }
  if (status) {
    patch.status = status
    patch.assignee =
      body?.assignee !== undefined
        ? body.assignee?.trim() || null
        : status === 'resolved'
          ? user.name
          : status === 'dispatched'
            ? user.name
            : null
  } else if (body?.assignee !== undefined) {
    patch.assignee = body.assignee?.trim() || null
  } else {
    return NextResponse.json({ error: 'Provide a status or assignee to update.' }, { status: 400 })
  }

  const [updated] = await db
    .update(incident)
    .set(patch)
    .where(eq(incident.id, id))
    .returning()

  if (!updated) return NextResponse.json({ error: 'Incident not found.' }, { status: 404 })

  await writeAudit({
    actor: user.name,
    actorRole: user.role,
    action: status ? `incident.${status}` : 'incident.assign',
    detail: `${updated.title} — assigned to ${updated.assignee ?? 'nobody'}`,
  })

  return NextResponse.json({ incident: toIncident(updated) })
}
