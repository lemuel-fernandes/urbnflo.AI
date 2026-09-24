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
  const body = await request.json().catch(() => null) as { status?: string; assignee?: string } | null

  const status = body?.status
  if (status && !['reported', 'dispatched', 'resolved'].includes(status)) {
    return NextResponse.json({ error: 'Unknown incident status.' }, { status: 400 })
  }

  const assignee = status === 'resolved' ? body?.assignee ?? user.name : status === 'dispatched' ? body?.assignee ?? user.name : body?.assignee ?? null

  const [updated] = await db
    .update(incident)
    .set({ status: status ?? 'reported', assignee, updatedAt: new Date() })
    .where(eq(incident.id, id))
    .returning()

  if (!updated) return NextResponse.json({ error: 'Incident not found.' }, { status: 404 })

  await writeAudit({
    actor: user.name,
    actorRole: user.role,
    action: `incident.${status ?? 'updated'}`,
    detail: `${updated.title} — assigned to ${assignee ?? 'nobody'}`,
  })

  return NextResponse.json({ incident: toIncident(updated) })
}
