import { NextResponse } from 'next/server'
import { askCopilot, copilotStatus } from '@/lib/ai/assistant'

/**
 * UrbanFlow copilot endpoint.
 *
 * POST { message, history? } → grounded answer from the live city state.
 * Works without any LLM key (deterministic engine) and upgrades to an
 * OpenAI-compatible model when ZAI_API_KEY / OPENAI_API_KEY / LLM_API_KEY is set.
 *
 * Public with a small in-memory rate limit, because the copilot is also useful
 * to citizens on the public planner.
 */

const WINDOW_MS = 60_000
const MAX_REQUESTS = 20

const store = globalThis as unknown as { __urbanflowCopilotHits?: Map<string, { count: number; resetAt: number }> }
store.__urbanflowCopilotHits ??= new Map()

function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  return forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'local'
}

function rateLimited(request: Request): boolean {
  const hits = store.__urbanflowCopilotHits!
  const key = clientKey(request)
  const now = Date.now()
  const entry = hits.get(key)
  if (!entry || entry.resetAt < now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS })
    return false
  }
  entry.count++
  return entry.count > MAX_REQUESTS
}

export async function GET() {
  return NextResponse.json(copilotStatus(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  if (rateLimited(request)) {
    return NextResponse.json(
      { error: 'Too many copilot requests. Try again in a minute.' },
      { status: 429 },
    )
  }
  const body = (await request.json().catch(() => null)) as
    | { message?: string; history?: { role?: string; content?: string }[] }
    | null
  const message = (body?.message ?? '').trim()
  if (!message) {
    return NextResponse.json({ error: 'Ask a question to get started.' }, { status: 400 })
  }
  const history = (body?.history ?? [])
    .filter((entry) => (entry.role === 'user' || entry.role === 'assistant') && typeof entry.content === 'string')
    .slice(-6)
    .map((entry) => ({ role: entry.role as 'user' | 'assistant', content: entry.content as string }))

  try {
    const answer = await askCopilot(message, history)
    return NextResponse.json(answer, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    return NextResponse.json(
      {
        answer: `The copilot hit an error while reading live data (${detail}). The rest of the dashboard keeps working — try AI insights for the model-based view.`,
        intent: 'help',
        mode: 'rules',
        usedLlm: false,
        suggestions: ['Which junctions are worst right now?'],
        facts: [],
        dataSource: 'catalog',
        responseMs: 0,
      },
      { status: 200 },
    )
  }
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
