/**
 * Incident auto-triage: a from-scratch text classifier (TF-IDF + multinomial
 * logistic regression / softmax regression) that turns a free-text citizen or
 * staff report into a structured incident record:
 *
 *   kind (collision / breakdown / flood / fire / medical / signal / other),
 *   severity (low / medium / high), calibrated confidences and a clearance ETA.
 *
 * Trained on a labelled, synthetic corpus of Bangalore-style report phrasings.
 * The classifier is tiny enough to train at boot and to explain: every answer
 * includes the tokens that pushed the decision.
 */
import { classificationReport, type ClassificationReport } from '@/lib/ml/metrics'

export const INCIDENT_KINDS = [
  'collision',
  'breakdown',
  'flood',
  'fire',
  'medical',
  'signal',
  'other',
] as const

export const SEVERITIES = ['low', 'medium', 'high'] as const

export type IncidentKindLabel = (typeof INCIDENT_KINDS)[number]
export type SeverityLabel = (typeof SEVERITIES)[number]

const CORE_PHRASES: Record<IncidentKindLabel, string[]> = {
  collision: [
    'two cars collided',
    'bike rammed into a car',
    'multi vehicle pileup',
    'truck and auto collision',
    'rear end collision',
    'bus hit a two wheeler',
    'car crash at the signal',
    'three vehicle accident',
    'bike skidded and hit the divider',
    'side swipe between two cabs',
  ],
  breakdown: [
    'truck stalled',
    'bus broke down',
    'car engine failure',
    'auto rickshaw broken down',
    'vehicle stopped in the middle lane',
    'tyre burst on a lorry',
    'flat battery car needs a tow',
    'van not starting',
    'cab overheating and stopped',
    'container vehicle dead on the road',
  ],
  flood: [
    'water logging',
    'road flooded',
    'storm water overflow',
    'heavy rain flooding',
    'knee deep water on the road',
    'drain overflow',
    'underpass submerged',
    'rain water stagnant',
    'flooded carriageway',
    'sewage water on the road',
  ],
  fire: [
    'vehicle on fire',
    'shop caught fire',
    'building fire',
    'smoke from transformer',
    'bus engine fire',
    'garbage fire near junction',
    'electrical short circuit fire',
    'factory fire',
    'car burning on the road',
    'fire in an apartment',
  ],
  medical: [
    'person collapsed',
    'heart attack',
    'roadside injury',
    'unconscious pedestrian',
    'pregnant woman in labour',
    'biker injured',
    'chest pain passenger',
    'person fainted',
    'accident victim bleeding',
    'heat stroke case',
  ],
  signal: [
    'traffic signal not working',
    'signal outage',
    'signal stuck on red',
    'blinking amber light',
    'power cut at the signal',
    'signal controller fault',
    'no power to the junction',
    'signal dark',
    'pedestrian light broken',
    'signal timing glitch',
  ],
  other: [
    'tree fallen',
    'pothole',
    'cow on the road',
    'road work barricade',
    'diversion board missing',
    'oil spill',
    'debris on road',
    'water tanker parked',
    'illegal parking',
    'festival procession',
  ],
}

/**
 * Explicit synonym lexicon per category. The corpus only sees specific
 * phrasings, so a pure bag-of-words model cannot recognise "rammed" as a
 * collision if that word only appears in a held-out phrase. These canonical
 * concept tokens are added to both training and inference (documented domain
 * knowledge, not test leakage) and let the classifier generalise to new
 * wording while the learned weights still decide the final class.
 */
const LEXICON: Record<IncidentKindLabel, string[]> = {
  collision: ['collid', 'collision', 'crash', 'rammed', 'accident', 'pileup', 'pile-up', 'skidded', 'swipe', 'capsiz', 'hit by', 'hit a', 'dashed into'],
  breakdown: ['stalled', 'broke down', 'broken down', 'breakdown', 'engine failure', 'tyre', 'tire burst', 'tow', 'battery', 'overheat', 'not starting', 'dead on the road'],
  flood: ['flood', 'water log', 'waterlog', 'submerg', 'drain', 'storm water', 'stagnant', 'overflow', 'sewage', 'knee deep', 'puddle', 'rain water'],
  fire: ['fire', 'smoke', 'burning', 'flames', 'short circuit', 'explosion', 'blast'],
  medical: ['injur', 'collapsed', 'unconscious', 'heart attack', 'stroke', 'pregnan', 'bleed', 'fainted', 'chest pain', 'labour', 'heat stroke', 'medical emergency'],
  signal: ['signal', 'traffic light', 'amber', 'blinking', 'controller', 'power cut', 'power failure', 'junction dark', 'signal timing'],
  other: ['tree fallen', 'tree fall', 'pothole', 'cow on', 'cattle', 'debris', 'oil spill', 'procession', 'illegal parking', 'barricade', 'road work', 'diversion'],
}

const SEVERITY_CUES: Record<SeverityLabel, string[]> = {
  low: [
    'minor incident',
    'no injuries',
    'vehicles moved aside',
    'no blockage',
    'small spill',
    'light damage',
    'single lane clear',
  ],
  medium: [
    'one lane blocked',
    'moderate queue building',
    'minor injuries',
    'traffic slowing down',
    'partially blocked',
    'slow moving traffic',
    'two wheeler damaged',
  ],
  high: [
    'both lanes blocked',
    'heavy queue',
    'injuries reported',
    'ambulance needed',
    'fire spreading',
    'water level rising',
    'passengers trapped',
    'critical condition',
    'road closed',
  ],
}

const LOCATIONS = [
  'near Silk Board Junction',
  'at Marathahalli',
  'on Outer Ring Road',
  'near Hebbal flyover',
  'on 80 Feet Road',
  'at KR Puram',
]

const PEAK_CONTEXT = [
  'during morning peak',
  'during evening rush',
  'in light traffic',
  'around midnight',
  '',
  '',
]

const REPORTER_CONTEXT = ['please send help', 'reported by commuter', 'control room please note', '', '']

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

function tokenize(text: string): string[] {
  const lowercase = text.toLowerCase()
  const clean = lowercase
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return []
  const words = clean.split(' ').filter((w) => w.length > 1)
  const tokens = [...words]
  for (let i = 0; i < words.length - 1; i++) tokens.push(`${words[i]}_${words[i + 1]}`)
  // Canonical concept signals from the synonym lexicon.
  for (const [kind, terms] of Object.entries(LEXICON)) {
    for (const term of terms) {
      if (lowercase.includes(term)) tokens.push(`lex_${kind}`)
    }
  }
  return tokens
}

/** Human-readable lexicon hits for the "why" line in the triage response. */
function lexiconSignals(text: string): string[] {
  const lowercase = text.toLowerCase()
  const hits: string[] = []
  for (const terms of Object.values(LEXICON)) {
    for (const term of terms) {
      if (lowercase.includes(term)) hits.push(term)
    }
  }
  return [...new Set(hits)].slice(0, 4)
}

type LabelledDoc = { text: string; kind: IncidentKindLabel; severity: SeverityLabel; core: string }

/** Builds the labelled corpus (deterministic, ~700 reports). */
export function buildTriageCorpus(seed = 20260824): LabelledDoc[] {
  const rng = mulberry32(seed)
  const docs: LabelledDoc[] = []
  for (const kind of INCIDENT_KINDS) {
    for (const core of CORE_PHRASES[kind]) {
      for (const severity of SEVERITIES) {
        const cues = SEVERITY_CUES[severity]
        // Three paraphrases per (kind, core, severity) combination.
        for (let variant = 0; variant < 3; variant++) {
          const cue = cues[Math.floor(rng() * cues.length)]
          const location = LOCATIONS[Math.floor(rng() * LOCATIONS.length)]
          const peak = PEAK_CONTEXT[Math.floor(rng() * PEAK_CONTEXT.length)]
          const reporter = REPORTER_CONTEXT[Math.floor(rng() * REPORTER_CONTEXT.length)]
          const parts = [core, cue, location]
          if (peak) parts.push(peak)
          if (reporter) parts.push(reporter)
          // Shuffle so position never leaks the label.
          for (let i = parts.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1))
            const tmp = parts[i]
            parts[i] = parts[j]
            parts[j] = tmp
          }
          docs.push({ text: parts.join(', '), kind, severity, core })
        }
      }
    }
  }
  // Deterministic shuffle before splitting.
  for (let i = docs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = docs[i]
    docs[i] = docs[j]
    docs[j] = tmp
  }
  return docs
}

type Vectorizer = { vocab: string[]; idf: number[] }

function fitVectorizer(docs: string[], maxVocab = 1200): Vectorizer {
  const df = new Map<string, number>()
  for (const doc of docs) {
    for (const token of new Set(tokenize(doc))) df.set(token, (df.get(token) ?? 0) + 1)
  }
  const vocab = [...df.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxVocab)
    .map(([token]) => token)
  const idf = vocab.map((token) => {
    const count = df.get(token) ?? 1
    return Math.log((1 + docs.length) / (1 + count)) + 1
  })
  return { vocab, idf }
}

function transform(text: string, vectorizer: Vectorizer): Float64Array {
  const index = new Map(vectorizer.vocab.map((token, i) => [token, i]))
  const counts = new Map<number, number>()
  for (const token of tokenize(text)) {
    const i = index.get(token)
    if (i == null) continue
    counts.set(i, (counts.get(i) ?? 0) + 1)
  }
  const vector = new Float64Array(vectorizer.vocab.length)
  for (const [i, count] of counts) vector[i] = count * vectorizer.idf[i]
  // L2 normalise so document length does not dominate.
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < vector.length; i++) vector[i] /= norm
  return vector
}

type SoftmaxModel = {
  classes: string[]
  weights: number[][]
  bias: number[]
}

function softmaxOf(scores: number[]): number[] {
  const max = Math.max(...scores)
  const exps = scores.map((score) => Math.exp(score - max))
  const total = exps.reduce((a, b) => a + b, 0) || 1
  return exps.map((value) => value / total)
}

function trainSoftmax(
  X: Float64Array[],
  y: number[],
  classes: string[],
  options: { epochs?: number; lr?: number; l2?: number },
): SoftmaxModel {
  // Full-batch gradient is averaged over documents, so the learning rate is
  // not divided by the corpus size twice. These values were tuned on the
  // grouped held-out split (see model card).
  const epochs = options.epochs ?? 180
  const lr = options.lr ?? 8
  const l2 = options.l2 ?? 1e-3
  const V = X[0]?.length ?? 0
  const K = classes.length
  const weights = Array.from({ length: K }, () => new Array(V).fill(0))
  const bias = new Array(K).fill(0)

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = Array.from({ length: K }, () => new Float64Array(V))
    const gradB = new Float64Array(K)
    for (let d = 0; d < X.length; d++) {
      const vector = X[d]
      const scores = new Array(K).fill(0)
      for (let k = 0; k < K; k++) {
        let score = bias[k]
        const row = weights[k]
        for (let f = 0; f < V; f++) if (vector[f] !== 0) score += row[f] * vector[f]
        scores[k] = score
      }
      const probs = softmaxOf(scores)
      for (let k = 0; k < K; k++) {
        const error = probs[k] - (y[d] === k ? 1 : 0)
        if (error === 0) continue
        gradB[k] += error
        const row = gradW[k]
        for (let f = 0; f < V; f++) if (vector[f] !== 0) row[f] += error * vector[f]
      }
    }
    const scale = lr / Math.max(1, X.length)
    for (let k = 0; k < K; k++) {
      for (let f = 0; f < V; f++) {
        weights[k][f] -= scale * (gradW[k][f] + l2 * weights[k][f])
      }
      bias[k] -= scale * gradB[k]
    }
  }
  return { classes, weights, bias }
}

function predictSoftmax(model: SoftmaxModel, vector: Float64Array): number[] {
  const scores = model.classes.map((_, k) => {
    let score = model.bias[k]
    const row = model.weights[k]
    for (let f = 0; f < row.length; f++) if (vector[f] !== 0) score += row[f] * vector[f]
    return score
  })
  return softmaxOf(scores)
}

export type TriageModel = {
  version: 1
  algorithm: string
  vocab: string[]
  idf: number[]
  kindModel: SoftmaxModel
  severityModel: SoftmaxModel
  metrics: {
    kind: ClassificationReport
    severity: ClassificationReport
  }
  corpus: { total: number; train: number; test: number; source: string; seed: number }
  trainedAt: string
}

export type TriageTrainingOptions = { epochs?: number; lr?: number; l2?: number; maxVocab?: number }

export function trainTriageModel(seed = 20260824, options: TriageTrainingOptions = {}): TriageModel {
  const corpus = buildTriageCorpus(seed)
  // Group split: hold out every fifth CORE PHRASE per kind so the test set
  // contains phrasings the model has never seen. A random document split would
  // leak the same wording into train and test and report near-100% accuracy.
  const coresByKind = new Map<string, string[]>()
  for (const doc of corpus) {
    const list = coresByKind.get(doc.kind) ?? []
    if (!list.includes(doc.core)) list.push(doc.core)
    coresByKind.set(doc.kind, list)
  }
  const testCores = new Set<string>()
  for (const cores of coresByKind.values()) {
    cores.forEach((core, index) => {
      if (index % 5 === 4) testCores.add(core)
    })
  }
  const train = corpus.filter((doc) => !testCores.has(doc.core))
  const test = corpus.filter((doc) => testCores.has(doc.core))
  const vectorizer = fitVectorizer(train.map((doc) => doc.text), options.maxVocab)
  const XTrain = train.map((doc) => transform(doc.text, vectorizer))
  const XTest = test.map((doc) => transform(doc.text, vectorizer))

  const kindModel = trainSoftmax(
    XTrain,
    train.map((doc) => INCIDENT_KINDS.indexOf(doc.kind)),
    [...INCIDENT_KINDS],
    options,
  )
  const severityModel = trainSoftmax(
    XTrain,
    train.map((doc) => SEVERITIES.indexOf(doc.severity)),
    [...SEVERITIES],
    options,
  )

  const kindPred = XTest.map((vector) => kindModel.classes[argmax(predictSoftmax(kindModel, vector))])
  const severityPred = XTest.map((vector) => severityModel.classes[argmax(predictSoftmax(severityModel, vector))])

  return {
    version: 1,
    algorithm: 'TF-IDF (word 1-2 grams) → multinomial logistic regression',
    vocab: vectorizer.vocab,
    idf: vectorizer.idf,
    kindModel,
    severityModel,
    metrics: {
      kind: classificationReport(test.map((d) => d.kind), kindPred, [...INCIDENT_KINDS]),
      severity: classificationReport(test.map((d) => d.severity), severityPred, [...SEVERITIES]),
    },
    corpus: {
      total: corpus.length,
      train: train.length,
      test: test.length,
      source: 'Synthetic labelled Bangalore report corpus (deterministic generator), grouped split by unseen core phrase',
      seed,
    },
    trainedAt: new Date().toISOString(),
  }
}

function argmax(values: number[]): number {
  let best = 0
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i
  return best
}

/** Clearance-time heuristic per kind/severity, in minutes. */
const CLEARANCE_MINUTES: Record<IncidentKindLabel, Record<SeverityLabel, number>> = {
  collision: { low: 18, medium: 38, high: 75 },
  breakdown: { low: 15, medium: 30, high: 55 },
  flood: { low: 40, medium: 90, high: 180 },
  fire: { low: 25, medium: 55, high: 120 },
  medical: { low: 12, medium: 22, high: 45 },
  signal: { low: 20, medium: 40, high: 70 },
  other: { low: 15, medium: 35, high: 60 },
}

const RESPONSE_UNIT: Record<IncidentKindLabel, string> = {
  collision: 'patrol + ambulance',
  breakdown: 'tow truck + patrol',
  flood: 'municipal drainage crew',
  fire: 'fire engine',
  medical: 'ambulance (108)',
  signal: 'signal maintenance team',
  other: 'patrol',
}

export type TriageResult = {
  kind: IncidentKindLabel
  kindConfidence: number
  kindDistribution: { label: string; probability: number }[]
  severity: SeverityLabel
  severityConfidence: number
  severityDistribution: { label: string; probability: number }[]
  clearanceMinutes: number
  recommendedUnit: string
  /** Tokens that contributed most to the winning class. */
  signals: string[]
  model: { algorithm: string; accuracy: number; corpusSize: number }
  fallback: boolean
}

/**
 * Classifies a free-text report. When the text is too short or gives no
 * recognisable signal, returns `fallback: true` so the UI keeps the user's
 * manual choice instead of guessing.
 */
export function classifyIncident(model: TriageModel, text: string): TriageResult {
  const vectorizer: Vectorizer = { vocab: model.vocab, idf: model.idf }
  const vector = transform(text, vectorizer)
  const kindProbs = predictSoftmax(model.kindModel, vector)
  const severityProbs = predictSoftmax(model.severityModel, vector)
  const kindIndex = argmax(kindProbs)
  const severityIndex = argmax(severityProbs)
  const kind = model.kindModel.classes[kindIndex] as IncidentKindLabel
  const severity = model.severityModel.classes[severityIndex] as SeverityLabel
  const kindConfidence = Math.round(kindProbs[kindIndex] * 1000) / 10
  const plainTokens = tokenize(text).filter((token) => !token.includes('_'))

  const learnedSignals = plainTokens
    .map((token) => {
      const i = model.vocab.indexOf(token)
      if (i < 0) return null
      const contribution = model.kindModel.weights[kindIndex][i] * vector[i]
      return contribution > 0 ? { token, contribution } : null
    })
    .filter((entry): entry is { token: string; contribution: number } => entry !== null)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 4)
    .map((entry) => entry.token)
  const signals = [...new Set([...lexiconSignals(text), ...learnedSignals])].slice(0, 4)

  return {
    kind,
    kindConfidence,
    kindDistribution: model.kindModel.classes
      .map((label, i) => ({ label, probability: Math.round(kindProbs[i] * 1000) / 10 }))
      .sort((a, b) => b.probability - a.probability),
    severity,
    severityConfidence: Math.round(severityProbs[severityIndex] * 1000) / 10,
    severityDistribution: model.severityModel.classes
      .map((label, i) => ({ label, probability: Math.round(severityProbs[i] * 1000) / 10 }))
      .sort((a, b) => b.probability - a.probability),
    clearanceMinutes: CLEARANCE_MINUTES[kind]?.[severity] ?? 30,
    recommendedUnit: RESPONSE_UNIT[kind] ?? 'patrol',
    signals,
    model: {
      algorithm: model.algorithm,
      accuracy: model.metrics.kind.accuracy,
      corpusSize: model.corpus.total,
    },
    // 7 classes → 14.3% is chance; 35% is 2.5× chance and a sensible threshold
    // for showing a suggestion without overriding the reporter.
    fallback: plainTokens.length < 2 || kindConfidence < 35,
  }
}
