import { NextResponse } from 'next/server'
import { pool } from '@/lib/db'
import { getMl } from '@/lib/ml/registry'
import { llmConfig } from '@/lib/llm'
import { hasTomTom } from '@/lib/services'

/**
 * Readiness probe for deployments and uptime monitors.
 *
 * Reports each dependency independently (database, model registry, auth config,
 * traffic feed, copilot). It never returns secrets and always answers 200 so a
 * load balancer keeps the app up in demo mode; callers should read `status`.
 */
export async function GET() {
  const startedAt = Date.now()

  let database: { status: 'up' | 'down'; latencyMs: number; error?: string }
  const dbStartedAt = Date.now()
  try {
    await pool.query('SELECT 1')
    database = { status: 'up', latencyMs: Date.now() - dbStartedAt }
  } catch (error) {
    database = {
      status: 'down',
      latencyMs: Date.now() - dbStartedAt,
      error: error instanceof Error ? error.message : 'unknown error',
    }
  }

  let model: {
    status: 'ready' | 'error'
    algorithm?: string
    testMaeSeconds?: number
    testR2?: number
    triageKindAccuracy?: number
    trainedAt?: string
    error?: string
  }
  try {
    const bundle = getMl()
    model = {
      status: 'ready',
      algorithm: bundle.delay.algorithm,
      testMaeSeconds: bundle.evaluation.test.mae,
      testR2: bundle.evaluation.test.r2,
      triageKindAccuracy: bundle.triage.metrics.kind.accuracy,
      trainedAt: bundle.delay.trainedAt,
    }
  } catch (error) {
    model = { status: 'error', error: error instanceof Error ? error.message : 'unknown error' }
  }

  const llm = llmConfig()
  const checks = {
    database,
    model,
    auth: {
      status: process.env.BETTER_AUTH_SECRET ? 'configured' : 'using-development-secret',
      secretConfigured: Boolean(process.env.BETTER_AUTH_SECRET),
      baseUrlConfigured: Boolean(process.env.BETTER_AUTH_URL),
    },
    traffic: {
      status: hasTomTom() ? 'live-feed-configured' : 'simulated',
      provider: hasTomTom() ? 'tomtom' : 'simulated',
    },
    copilot: {
      status: llm.apiKey ? 'llm' : 'rules',
      provider: llm.provider,
      model: llm.model || null,
    },
  }

  const healthy = database.status === 'up' && model.status === 'ready'
  return NextResponse.json(
    {
      status: healthy ? 'ok' : 'degraded',
      service: 'urbanflow-ai',
      version: '1.0.0',
      uptimeSeconds: Math.round(process.uptime()),
      responseMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      checks,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
