import { NextResponse } from 'next/server'
import { desc, gte, sql } from 'drizzle-orm'
import { db, ensureDatabase } from '@/lib/db'
import { auditLog } from '@/lib/db/schema'
import { requireApiUser } from '@/lib/api'
import { toAudit } from '@/lib/serialize'
import type { AuditRecord } from '@/lib/types'

export async function GET(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin'])
  if (!user) return response
  await ensureDatabase()

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const rows = await db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(50)
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(auditLog).where(gte(auditLog.createdAt, since))

  const entries: AuditRecord[] = rows.map(toAudit)
  return NextResponse.json({ entries, last24h: count }, { headers: { 'Cache-Control': 'no-store' } })
}
