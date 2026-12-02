/**
 * Model registry / training entrypoint.
 *
 * Training is deterministic and fast enough to run inside the server process:
 * the delay model trains in a few hundred milliseconds, the triage classifier in
 * well under a second. Results are cached on `globalThis` so hot reloads and
 * route handlers share one artifact, and `retrainModels()` forces a refit.
 */
import { DELAY_FEATURES } from '@/lib/ml/features'
import { buildDelayDataset, toMatrices } from '@/lib/ml/dataset'
import { predictBatch, trainGBDT, type GBDTModel, type RegressionMetrics, type TrainingCurvePoint } from '@/lib/ml/regression'
import { regressionMetrics } from '@/lib/ml/metrics'
import { trainTriageModel, type TriageModel } from '@/lib/ml/triage'

export type DelayEvaluation = {
  train: RegressionMetrics
  validation: RegressionMetrics
  test: RegressionMetrics
  baselines: {
    meanPredictor: RegressionMetrics
    ruleBasedHeuristic: RegressionMetrics
    improvementVsHeuristicPct: number
  }
}

export type MlBundle = {
  delay: GBDTModel
  triage: TriageModel
  evaluation: DelayEvaluation
  dataset: {
    samples: number
    train: number
    validation: number
    test: number
    seed: number
    generatedAt: string
    description: string
  }
  trainingCurve: TrainingCurvePoint[]
  /** Residual RMSE in seconds — used as the forecast uncertainty band. */
  residualSeconds: number
  trainingMs: number
}

const TRAIN_RATIO = 0.7
const VAL_RATIO = 0.15
const SEED = 20260824
const SAMPLE_COUNT = 4200

function trainBundle(): MlBundle {
  const startedAt = Date.now()
  const dataset = buildDelayDataset(SEED, SAMPLE_COUNT)
  const { X, y, heuristic } = toMatrices(dataset.samples)

  const trainEnd = Math.floor(X.length * TRAIN_RATIO)
  const valEnd = trainEnd + Math.floor(X.length * VAL_RATIO)
  const XTrain = X.slice(0, trainEnd)
  const yTrain = y.slice(0, trainEnd)
  const XVal = X.slice(trainEnd, valEnd)
  const yVal = y.slice(trainEnd, valEnd)
  const XTest = X.slice(valEnd)
  const yTest = y.slice(valEnd)
  const heuristicTest = heuristic.slice(valEnd)
  const meanTrain = yTrain.reduce((a, b) => a + b, 0) / yTrain.length

  const delay = trainGBDT(XTrain, yTrain, [...DELAY_FEATURES], XVal, yVal, {
    task: 'junction-delay-seconds',
    learningRate: 0.09,
    nEstimators: 120,
    maxDepth: 3,
    minSamplesLeaf: 14,
    subsample: 0.8,
    featureSubsample: 0.75,
    maxBins: 24,
    seed: SEED,
    earlyStoppingRounds: 8,
  })

  const evaluation: DelayEvaluation = {
    train: regressionMetrics(yTrain, predictBatch(delay, XTrain)),
    validation: regressionMetrics(yVal, predictBatch(delay, XVal)),
    test: regressionMetrics(yTest, predictBatch(delay, XTest)),
    baselines: {
      meanPredictor: regressionMetrics(yTest, yTest.map(() => meanTrain)),
      ruleBasedHeuristic: regressionMetrics(yTest, heuristicTest),
      improvementVsHeuristicPct: 0,
    },
  }
  const improvement =
    evaluation.baselines.ruleBasedHeuristic.mae > 0
      ? ((evaluation.baselines.ruleBasedHeuristic.mae - evaluation.test.mae) /
          evaluation.baselines.ruleBasedHeuristic.mae) *
        100
      : 0
  evaluation.baselines.improvementVsHeuristicPct = Math.round(improvement * 10) / 10

  const triage = trainTriageModel(SEED)

  return {
    delay,
    triage,
    evaluation,
    dataset: {
      samples: dataset.samples.length,
      train: XTrain.length,
      validation: XVal.length,
      test: XTest.length,
      seed: dataset.seed,
      generatedAt: dataset.generatedAt,
      description: dataset.description,
    },
    trainingCurve: delay.trainingCurve,
    residualSeconds: evaluation.test.rmse,
    trainingMs: Date.now() - startedAt,
  }
}

type Registry = { bundle: MlBundle | null }

const registry = globalThis as unknown as { __urbanflowMlRegistry?: Registry }
registry.__urbanflowMlRegistry ??= { bundle: null }

/** Trains once per process, then serves the cached artifact. */
export function getMl(): MlBundle {
  const state = registry.__urbanflowMlRegistry!
  state.bundle ??= trainBundle()
  return state.bundle
}

/** Forces a refit (admin-only endpoint) and returns the fresh artifact. */
export function retrainMl(): MlBundle {
  const state = registry.__urbanflowMlRegistry!
  state.bundle = trainBundle()
  return state.bundle
}

export type ModelCard = {
  task: string
  algorithm: string
  version: string
  trainedAt: string
  trainingMs: number
  featureCount: number
  features: string[]
  hyperparameters: Record<string, number | string>
  dataset: MlBundle['dataset']
  evaluation: DelayEvaluation
  featureImportance: GBDTModel['featureImportance']
  trainingCurve: TrainingCurvePoint[]
  residualSeconds: number
  triage: {
    algorithm: string
    trainedAt: string
    corpus: TriageModel['corpus']
    metrics: TriageModel['metrics']
    vocabularySize: number
  }
}

export function getModelCard(): ModelCard {
  const bundle = getMl()
  return {
    task: 'Predict extra seconds to cross a signalised junction',
    algorithm: bundle.delay.algorithm,
    version: 'v1',
    trainedAt: bundle.delay.trainedAt,
    trainingMs: bundle.trainingMs,
    featureCount: bundle.delay.featureNames.length,
    features: bundle.delay.featureNames,
    hyperparameters: bundle.delay.hyperparameters,
    dataset: bundle.dataset,
    evaluation: bundle.evaluation,
    featureImportance: bundle.delay.featureImportance,
    trainingCurve: bundle.trainingCurve,
    residualSeconds: bundle.residualSeconds,
    triage: {
      algorithm: bundle.triage.algorithm,
      trainedAt: bundle.triage.trainedAt,
      corpus: bundle.triage.corpus,
      metrics: bundle.triage.metrics,
      vocabularySize: bundle.triage.vocab.length,
    },
  }
}
