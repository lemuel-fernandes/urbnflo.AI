import { NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { junction } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'
import { toJunction } from '@/lib/serialize'
import type { JunctionRecord } from '@/lib/types'

export async function GET() {
  await ensureDatabase()
  const rows = await db.select().from(junction).orderBy(asc(junction.name))
  const junctions: JunctionRecord[] = rows.map(toJunction)
  return NextResponse.json({ junctions }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PATCH(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin', 'traffic-operator'])
  if (!user) return response

  const body = await request.json().catch(() => null) as
    | { id?: string; mode?: string; status?: string; queueMeters?: number }
    | null

  if (!body?.id) return NextResponse.json({ error: 'Junction id is required.' }, { status: 400 })

  const mode = body.mode
  if (mode && !['adaptive', 'fixed', 'manual'].includes(mode)) {
    return NextResponse.json({ error: 'Unknown signal mode.' }, { status: 400 })
  }
  if (body.status && !['online', 'degraded', 'offline'].includes(body.status)) {
    return NextResponse.json({ error: 'Unknown junction status.' }, { status: 400 })
  }
  if (body.queueMeters !== undefined) {
    if (typeof body.queueMeters !== 'number' || !Number.isFinite(body.queueMeters) || body.queueMeters < 0 || body.queueMeters > 5000) {
      return NextResponse.json({ error: 'Queue length must be between 0 and 5000 metres.' }, { status: 400 })
    }
  }
  if (!mode && !body.status && body.queueMeters === undefined) {
    return NextResponse.json({ error: 'Provide a mode, status or queue length to update.' }, { status: 400 })
  }

  const [updated] = await db
    .update(junction)
    .set({
      ...(mode ? { mode } : {}),
      ...(body.status ? { status: body.status } : {}),
      ...(body.queueMeters !== undefined ? { queueMeters: Math.round(body.queueMeters) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(junction.id, body.id))
    .returning()

  if (!updated) return NextResponse.json({ error: 'Junction not found.' }, { status: 404 })

  const changes = [
    mode ? `mode ${mode}` : '',
    body.status ? `status ${body.status}` : '',
    body.queueMeters !== undefined ? `queue ${updated.queueMeters} m` : '',
  ].filter(Boolean)
  await writeAudit({
    actor: user.name,
    actorRole: user.role,
    action: 'junction.update',
    detail: `${updated.name} → ${changes.join(' · ')}`,
  })

  return NextResponse.json({ junction: toJunction(updated) })
}
