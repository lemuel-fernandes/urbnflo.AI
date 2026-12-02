import { NextResponse } from 'next/server'
import { classifyIncident } from '@/lib/ml/triage'
import { getMl } from '@/lib/ml/registry'

/**
 * Incident auto-triage. POST { text } → predicted kind + severity with
 * confidences, suggested response unit and a clearance-time estimate.
 *
 * Public on purpose: the report form calls it while the citizen types, so the
 * form can pre-select the right category without asking them to know the
 * taxonomy. Nothing is stored.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { text?: string } | null
  const text = (body?.text ?? '').trim()
  if (text.length < 3) {
    return NextResponse.json({ error: 'Provide a short incident description.' }, { status: 400 })
  }
  if (text.length > 1200) {
    return NextResponse.json({ error: 'Description is too long.' }, { status: 413 })
  }
  const result = classifyIncident(getMl().triage, text)
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
}

export const runtime = 'nodejs'
