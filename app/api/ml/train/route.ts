import { NextResponse } from 'next/server'
import { requireApiUser, writeAudit } from '@/lib/api'
import { retrainMl } from '@/lib/ml/registry'

/**
 * Admin-only refit. The delay model and triage classifier train in-process, so
 * a retrain is a few hundred milliseconds — useful for a live demo of the
 * training pipeline and for the evaluation view.
 */
export async function POST(request: Request) {
  const { user, response } = await requireApiUser(request, ['admin'])
  if (!user) return response

  const bundle = retrainMl()
  await writeAudit({
    actor: user.name,
    actorRole: user.role,
    action: 'ml.retrain',
    detail: `${bundle.delay.algorithm} · ${bundle.delay.trees.length} trees · test MAE ${bundle.evaluation.test.mae}s · ${bundle.trainingMs}ms`,
  })

  return NextResponse.json(
    {
      retrained: true,
      trainingMs: bundle.trainingMs,
      trees: bundle.delay.trees.length,
      evaluation: bundle.evaluation,
      trainedAt: bundle.delay.trainedAt,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
