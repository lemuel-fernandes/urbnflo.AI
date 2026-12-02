import { NextResponse } from 'next/server'
import { desc } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { incident } from '@/lib/db/schema'
import { requireApiUser, writeAudit } from '@/lib/api'
import { toIncident } from '@/lib/serialize'
import { geocode } from '@/lib/services'
import { CITY_CENTER } from '@/lib/city-data'
import type { IncidentKind, IncidentRecord, IncidentSeverity } from '@/lib/types'

const KINDS: IncidentKind[] = ['collision', 'breakdown', 'flood', 'fire', 'medical', 'signal', 'other']
const SEVERITIES: IncidentSeverity[] = ['low', 'medium', 'high']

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
  if (title.length > 160) return NextResponse.json({ error: 'Keep the incident title under 160 characters.' }, { status: 400 })
  if ((body?.description?.length ?? 0) > 2000) {
    return NextResponse.json({ error: 'Keep the incident description under 2000 characters.' }, { status: 400 })
  }
  if ((body?.address?.length ?? 0) > 240) {
    return NextResponse.json({ error: 'Keep the incident address under 240 characters.' }, { status: 400 })
  }

  const kind = (body?.kind ?? 'other') as IncidentKind
  if (!KINDS.includes(kind)) return NextResponse.json({ error: 'Unknown incident kind.' }, { status: 400 })
  const severity = (body?.severity ?? 'medium') as IncidentSeverity
  if (!SEVERITIES.includes(severity)) {
    return NextResponse.json({ error: 'Unknown incident severity.' }, { status: 400 })
  }

  const providedLat = Number(body?.lat)
  const providedLon = Number(body?.lon)
  const hasCoords = Number.isFinite(providedLat) && Number.isFinite(providedLon)
  if (hasCoords && (Math.abs(providedLat) > 90 || Math.abs(providedLon) > 180 || (providedLat === 0 && providedLon === 0))) {
    return NextResponse.json({ error: 'Those coordinates are not valid.' }, { status: 400 })
  }

  let lat = hasCoords ? providedLat : CITY_CENTER.lat
  let lon = hasCoords ? providedLon : CITY_CENTER.lon
  let address = body?.address?.trim() || null

  if (!hasCoords) {
    const coords = await geocode(address ?? title)
    if (coords) {
      lat = coords.lat
      lon = coords.lon
    } else {
      address = address ?? 'Location pending verification'
    }
  }

  const record = {
    id: crypto.randomUUID(),
    title,
    description: body?.description?.trim() ?? '',
    kind,
    severity,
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
