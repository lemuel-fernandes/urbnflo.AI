/**
 * Gradient-boosted regression trees, written from scratch (no dependencies).
 *
 * Why a GBDT here: junction delay is a small, tabular, non-linear problem with
 * strong interactions (queue × rain × signal mode). Boosted shallow trees handle
 * that well, train in a few hundred milliseconds, and — unlike a black-box
 * neural net — expose feature importances we can show on the model card.
 *
 * Implementation notes
 * - Features are pre-binned into quantile-free uniform bins, so split search is
 *   a single histogram pass per feature per node (fast in plain JS).
 * - Squared loss; each tree fits the gradient (residual) of the current model.
 * - Row subsampling + feature subsampling per tree (stochastic boosting).
 */

export type TreeNode =
  | { leaf: number }
  | { feature: number; threshold: number; left: TreeNode; right: TreeNode }

export type RegressionMetrics = {
  n: number
  mae: number
  rmse: number
  r2: number
}

export type TrainingCurvePoint = { iteration: number; trainMae: number; valMae: number }

export type GBDTModel = {
  task: string
  algorithm: string
  basePrediction: number
  learningRate: number
  trees: TreeNode[]
  featureNames: string[]
  featureImportance: { feature: string; gain: number; share: number }[]
  hyperparameters: Record<string, number | string>
  trainingCurve: TrainingCurvePoint[]
  trainedAt: string
}

export type TrainOptions = {
  task: string
  learningRate?: number
  nEstimators?: number
  maxDepth?: number
  minSamplesLeaf?: number
  subsample?: number
  featureSubsample?: number
  maxBins?: number
  seed?: number
  /** Stop when validation MAE has not improved for this many checks (0 = off). */
  earlyStoppingRounds?: number
}

type Matrix = number[][]

function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function mean(values: number[], indices: number[]): number {
  if (indices.length === 0) return 0
  let sum = 0
  for (const i of indices) sum += values[i]
  return sum / indices.length
}

function mae(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return 0
  let total = 0
  for (let i = 0; i < actual.length; i++) total += Math.abs(actual[i] - predicted[i])
  return total / actual.length
}

type Binned = { bins: Uint8Array[]; edges: number[][] }

/** Uniform min/max binning per feature — cheap, and monotone in the raw value. */
function binFeatures(X: Matrix, maxBins: number): Binned {
  const nFeatures = X[0]?.length ?? 0
  const bins: Uint8Array[] = []
  const edges: number[][] = []
  for (let f = 0; f < nFeatures; f++) {
    let min = Infinity
    let max = -Infinity
    for (const row of X) {
      const value = row[f]
      if (value < min) min = value
      if (value > max) max = value
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max - min < 1e-9) {
      min = 0
      max = 1
    }
    const width = (max - min) / maxBins
    const column = new Uint8Array(X.length)
    const thresholds: number[] = []
    for (let b = 1; b <= maxBins; b++) thresholds.push(min + width * b)
    for (let i = 0; i < X.length; i++) {
      const raw = (X[i][f] - min) / width
      column[i] = Math.max(0, Math.min(maxBins - 1, Math.floor(raw)))
    }
    bins.push(column)
    edges.push(thresholds)
  }
  return { bins, edges }
}

type HistogramSplit = { feature: number; bin: number; gain: number }

/**
 * Finds the best split for a node using per-feature histograms of the target.
 * SSE reduction is computed from bucket counts/sums/sums-of-squares.
 */
function bestSplit(
  rows: number[],
  binned: Binned,
  targets: number[],
  candidateFeatures: number[],
  minSamplesLeaf: number,
): HistogramSplit | null {
  const total = rows.length
  if (total < 2 * minSamplesLeaf) return null
  let totalSum = 0
  let totalSq = 0
  for (const i of rows) {
    totalSum += targets[i]
    totalSq += targets[i] * targets[i]
  }
  const parentSse = totalSq - (totalSum * totalSum) / total
  if (parentSse <= 1e-9) return null
  // SSE reduction for a split = (between-group SS) - (parent mean SS).
  // Leaving out the parent term silently rewards splits that explain *least*
  // variance, which is the classic way to make a boosted ensemble predict the
  // mean forever.
  const parentMeanTerm = (totalSum * totalSum) / total

  let best: HistogramSplit | null = null
  for (const feature of candidateFeatures) {
    const column = binned.bins[feature]
    const nBins = binned.edges[feature].length
    const counts = new Float64Array(nBins)
    const sums = new Float64Array(nBins)
    for (const i of rows) {
      const b = column[i]
      counts[b] += 1
      sums[b] += targets[i]
    }
    let leftCount = 0
    let leftSum = 0
    for (let b = 0; b < nBins - 1; b++) {
      leftCount += counts[b]
      leftSum += sums[b]
      const rightCount = total - leftCount
      if (leftCount < minSamplesLeaf || rightCount < minSamplesLeaf) continue
      const rightSum = totalSum - leftSum
      const gain =
        (leftSum * leftSum) / leftCount + (rightSum * rightSum) / rightCount - parentMeanTerm
      if (gain > (best?.gain ?? 0)) best = { feature, bin: b, gain }
    }
  }
  return best
}

function buildTree(
  rows: number[],
  binned: Binned,
  targets: number[],
  depth: number,
  options: {
    maxDepth: number
    minSamplesLeaf: number
    featureSubsample: number
    rng: () => number
    importance: number[]
  },
): TreeNode {
  if (depth >= options.maxDepth || rows.length <= options.minSamplesLeaf * 2) {
    return { leaf: mean(targets, rows) }
  }
  const nFeatures = binned.bins.length
  const count = Math.max(1, Math.round(nFeatures * options.featureSubsample))
  const candidates: number[] = []
  // Fisher-Yates partial shuffle for a random feature subset.
  const pool = Array.from({ length: nFeatures }, (_, i) => i)
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(options.rng() * (pool.length - i))
    const tmp = pool[i]
    pool[i] = pool[j]
    pool[j] = tmp
    candidates.push(pool[i])
  }

  const split = bestSplit(rows, binned, targets, candidates, options.minSamplesLeaf)
  if (!split) return { leaf: mean(targets, rows) }

  // Normalise by node size so importances are comparable MSE reductions
  // instead of raw sums-of-squares that grow with the dataset.
  options.importance[split.feature] += split.gain / Math.max(1, rows.length)
  const column = binned.bins[split.feature]
  const left: number[] = []
  const right: number[] = []
  for (const i of rows) (column[i] <= split.bin ? left : right).push(i)
  if (left.length < options.minSamplesLeaf || right.length < options.minSamplesLeaf) {
    return { leaf: mean(targets, rows) }
  }

  return {
    feature: split.feature,
    threshold: binned.edges[split.feature][split.bin],
    left: buildTree(left, binned, targets, depth + 1, options),
    right: buildTree(right, binned, targets, depth + 1, options),
  }
}

function predictTree(tree: TreeNode, row: number[]): number {
  let node = tree
  while (!('leaf' in node)) {
    node = row[node.feature] <= node.threshold ? node.left : node.right
  }
  return node.leaf
}

export function predictBatch(model: GBDTModel, X: Matrix): number[] {
  return X.map((row) => predictOne(model, row))
}

/**
 * Each tree is fitted on the residual but contributes `learningRate × leaf`,
 * exactly as the training loop updates its running predictions. Forgetting this
 * shrinkage makes the served model overshoot every target.
 */
export function predictOne(model: GBDTModel, x: number[]): number {
  let value = model.basePrediction
  for (const tree of model.trees) value += model.learningRate * predictTree(tree, x)
  return value
}

/** Trains a GBDT regressor and returns the model plus a validation curve. */
export function trainGBDT(
  X: Matrix,
  y: number[],
  featureNames: string[],
  XVal: Matrix,
  yVal: number[],
  options: TrainOptions,
): GBDTModel {
  const learningRate = options.learningRate ?? 0.08
  const nEstimators = options.nEstimators ?? 90
  const maxDepth = options.maxDepth ?? 3
  const minSamplesLeaf = options.minSamplesLeaf ?? 12
  const subsample = options.subsample ?? 0.75
  const featureSubsample = options.featureSubsample ?? 0.7
  const maxBins = options.maxBins ?? 24
  const earlyStoppingRounds = options.earlyStoppingRounds ?? 0
  const rng = mulberry32(options.seed ?? 42)

  const binned = binFeatures(X, maxBins)
  const basePrediction = mean(y, y.map((_, i) => i))
  const trainPred = new Array(X.length).fill(basePrediction)
  const valPred = new Array(XVal.length).fill(basePrediction)
  const importance = new Array(featureNames.length).fill(0)
  const trees: TreeNode[] = []
  const trainingCurve: TrainingCurvePoint[] = []
  let bestVal = Infinity
  let bestTreeCount = 0
  let staleChecks = 0

  for (let iteration = 0; iteration < nEstimators; iteration++) {
    const residuals = new Array(X.length)
    for (let i = 0; i < X.length; i++) residuals[i] = y[i] - trainPred[i]

    const rowCount = Math.max(minSamplesLeaf * 2, Math.round(X.length * subsample))
    const rows: number[] = []
    for (let i = 0; i < rowCount; i++) rows.push(Math.floor(rng() * X.length))

    const tree = buildTree(rows, binned, residuals, 0, {
      maxDepth,
      minSamplesLeaf,
      featureSubsample,
      rng,
      importance,
    })
    trees.push(tree)

    for (let i = 0; i < X.length; i++) trainPred[i] += learningRate * predictTree(tree, X[i])
    for (let i = 0; i < XVal.length; i++) valPred[i] += learningRate * predictTree(tree, XVal[i])

    const valMae = mae(yVal, valPred)
    trainingCurve.push({
      iteration: iteration + 1,
      trainMae: Math.round(mae(y, trainPred) * 100) / 100,
      valMae: Math.round(valMae * 100) / 100,
    })
    if (earlyStoppingRounds > 0) {
      if (valMae < bestVal - 0.05) {
        bestVal = valMae
        bestTreeCount = trees.length
        staleChecks = 0
      } else {
        staleChecks++
        if (staleChecks >= earlyStoppingRounds) break
      }
    }
  }

  if (earlyStoppingRounds > 0 && bestTreeCount > 0 && bestTreeCount < trees.length) {
    trees.length = bestTreeCount
    trainingCurve.length = bestTreeCount
  }

  const totalGain = importance.reduce((a, b) => a + b, 0) || 1
  return {
    task: options.task,
    algorithm: 'Gradient Boosted Regression Trees',
    basePrediction,
    learningRate,
    trees,
    featureNames,
    featureImportance: featureNames
      .map((feature, i) => ({
        feature,
        gain: Math.round(importance[i] * 100) / 100,
        share: Math.round((importance[i] / totalGain) * 1000) / 10,
      }))
      .sort((a, b) => b.gain - a.gain),
    hyperparameters: {
      learningRate,
      nEstimators,
      maxDepth,
      minSamplesLeaf,
      subsample,
      featureSubsample,
      maxBins,
      earlyStoppingRounds,
    },
    trainingCurve,
    trainedAt: new Date().toISOString(),
  }
}

export { mae as meanAbsoluteError }
