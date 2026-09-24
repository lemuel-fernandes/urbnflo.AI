import { NextResponse } from 'next/server'
import { desc } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { incident } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'
import { toIncident } from '@/lib/serialize'
import { geocode } from '@/lib/services'
import type { IncidentRecord } from '@/lib/types'

export async function GET() {
  await ensureDatabase()
  const rows = await db.select().from(incident).orderBy(desc(incident.createdAt)).limit(100)
  const incidents: IncidentRecord[] = rows.map(toIncident)
  return NextResponse.json({ incidents }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const { user, response } = await requireApiUser(request)
  if (!user) return response

  const body = await request.json().catch(() => null) as
    | { title?: string; description?: string; kind?: string; severity?: string; address?: string; lat?: number; lon?: number }
    | null

  const title = body?.title?.trim()
  if (!title) return NextResponse.json({ error: 'An incident title is required.' }, { status: 400 })

  let lat = Number(body?.lat)
  let lon = Number(body?.lon)
  let address = body?.address?.trim() || null

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    const coords = await geocode(address ?? title)
    if (coords) {
      lat = coords.lat
      lon = coords.lon
    } else {
      lat = 12.9352
      lon = 77.6412
      address = address ?? 'Location pending verification'
    }
  }

  const record = {
    id: crypto.randomUUID(),
    title,
    description: body?.description?.trim() ?? '',
    kind: body?.kind ?? 'other',
    severity: body?.severity ?? 'medium',
    status: 'reported' as const,
    lat,
    lon,
    address,
    reportedBy: user.id,
    reportedByName: user.name,
  }

  const [created] = await db.insert(incident).values(record).returning()
  await writeAudit({ actor: user.name, actorRole: user.role, action: 'incident.report', detail: `${title} (${address ?? 'no address'})` })

  return NextResponse.json({ incident: toIncident(created) }, { status: 201 })
}

export const dynamic = 'force-dynamic'
