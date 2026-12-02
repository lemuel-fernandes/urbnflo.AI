import { NextResponse } from 'next/server'
import { getModelCard } from '@/lib/ml/registry'
import { llmConfig } from '@/lib/llm'

/**
 * Public model card — the "AI methodology" exhibit: algorithm, features,
 * hyperparameters, held-out metrics, baselines, training curve and TRIAGE
 * classifier report. No user data is exposed.
 */
export async function GET() {
  const card = getModelCard()
  const llm = llmConfig()
  return NextResponse.json(
    {
      ...card,
      copilot: {
        llmEnabled: Boolean(llm.apiKey),
        provider: llm.provider,
        model: llm.model || null,
        fallback: 'deterministic intent engine',
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
