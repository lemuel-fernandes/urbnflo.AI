/**
 * Evaluation metrics for the UrbanFlow ML layer.
 * Kept dependency-free so the same code runs in route handlers and in tests.
 */

export type RegressionMetrics = {
  n: number
  /** Mean absolute error — the headline number for delay prediction. */
  mae: number
  rmse: number
  /** Coefficient of determination; 1 = perfect, 0 = no better than the mean. */
  r2: number
  /** Mean absolute percentage error (%). */
  mape: number
  /** Mean signed error — positive means the model under-predicts. */
  bias: number
}

export function regressionMetrics(actual: number[], predicted: number[]): RegressionMetrics {
  const n = Math.min(actual.length, predicted.length)
  if (n === 0) return { n: 0, mae: 0, rmse: 0, r2: 0, mape: 0, bias: 0 }
  let abs = 0
  let sq = 0
  let signed = 0
  let pct = 0
  let pctCount = 0
  let meanActual = 0
  for (let i = 0; i < n; i++) {
    const error = predicted[i] - actual[i]
    abs += Math.abs(error)
    sq += error * error
    signed += error
    meanActual += actual[i]
    if (actual[i] > 1) {
      pct += Math.abs(error) / actual[i]
      pctCount++
    }
  }
  meanActual /= n
  let ssTot = 0
  for (let i = 0; i < n; i++) ssTot += (actual[i] - meanActual) ** 2
  return {
    n,
    mae: round(abs / n, 2),
    rmse: round(Math.sqrt(sq / n), 2),
    r2: ssTot > 0 ? round(1 - sq / ssTot, 4) : 0,
    mape: pctCount > 0 ? round((pct / pctCount) * 100, 2) : 0,
    bias: round(signed / n, 2),
  }
}

export type ClassificationReport = {
  n: number
  accuracy: number
  macroF1: number
  perClass: { label: string; precision: number; recall: number; f1: number; support: number }[]
  confusion: { label: string; counts: Record<string, number> }[]
}

export function classificationReport(actual: string[], predicted: string[], labels: string[]): ClassificationReport {
  const n = Math.min(actual.length, predicted.length)
  const correct = actual.slice(0, n).filter((label, i) => label === predicted[i]).length
  const perClass = labels.map((label) => {
    let tp = 0
    let fp = 0
    let fn = 0
    let support = 0
    for (let i = 0; i < n; i++) {
      const a = actual[i] === label
      const p = predicted[i] === label
      if (a) support++
      if (a && p) tp++
      else if (!a && p) fp++
      else if (a && !p) fn++
    }
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp)
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn)
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
    return { label, precision: round(precision, 3), recall: round(recall, 3), f1: round(f1, 3), support }
  })
  const confusion = labels.map((label) => {
    const counts: Record<string, number> = {}
    for (const other of labels) counts[other] = 0
    for (let i = 0; i < n; i++) {
      if (actual[i] === label) counts[predicted[i]] = (counts[predicted[i]] ?? 0) + 1
    }
    return { label, counts }
  })
  const macroF1 = perClass.length === 0 ? 0 : perClass.reduce((sum, c) => sum + c.f1, 0) / perClass.length
  return {
    n,
    accuracy: n === 0 ? 0 : round(correct / n, 4),
    macroF1: round(macroF1, 4),
    perClass,
    confusion,
  }
}

export function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}
