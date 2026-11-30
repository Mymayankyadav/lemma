import { clamp, cleanText, dayNumber, median, sigmoid, sum, weekday } from './stats.ts'

export interface MatchObservation {
  id: string
  source: 'statement' | 'sms' | 'notification' | 'manual' | 'receipt' | 'provider'
  direction: 'debit' | 'credit'
  amountMinor: number
  on: string
  observedAt?: string
  accountId?: string
  entryId?: string
  accountMask?: string
  merchant?: string
  vpa?: string
  reference?: string
  rawHash?: string
  method?: string
  pending?: boolean
  adjustableAmount?: boolean
  ownAccount?: boolean
}

export function normaliseMerchant(merchant: string, aliases: Readonly<Record<string, string>> = {}): string {
  const normalized = cleanText(merchant).toLowerCase().replace(/^(?:upi|pos|ecom)[\s:/-]+/, '')
    .replace(/\b\d{6,}\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/\s+(?:mumbai|bombay|delhi|bengaluru|bangalore|chennai|hyderabad|kolkata|pune|india|in)(?:\s+india)?$/, '')
    .replace(/\s+/g, ' ')
  return Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized
}

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const distance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1)
  const left = Array<boolean>(a.length).fill(false)
  const right = Array<boolean>(b.length).fill(false)
  let matched = 0
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - distance); j < Math.min(b.length, i + distance + 1); j++) {
      if (right[j] || a[i] !== b[j]) continue
      left[i] = right[j] = true
      matched++
      break
    }
  }
  if (!matched) return 0
  const first = a.split('').filter((_, i) => left[i])
  const second = b.split('').filter((_, i) => right[i])
  const transpositions = first.filter((char, i) => char !== second[i]).length / 2
  const jaro = (matched / a.length + matched / b.length + (matched - transpositions) / matched) / 3
  let prefix = 0
  while (prefix < 4 && prefix < a.length && a[prefix] === b[prefix]) prefix++
  return jaro > .7 ? jaro + .1 * prefix * (1 - jaro) : jaro
}

const refKey = (value?: string) => value ? cleanText(value, 64).toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
const accountConflict = (a: MatchObservation, b: MatchObservation) =>
  Boolean((a.accountId && b.accountId && a.accountId !== b.accountId) ||
    (a.accountMask && b.accountMask && a.accountMask !== b.accountMask))
const amountDifference = (a: MatchObservation, b: MatchObservation) => Math.abs(a.amountMinor - b.amountMinor)
const ratioDifference = (a: MatchObservation, b: MatchObservation) => amountDifference(a,b) / Math.max(1, a.amountMinor, b.amountMinor)
const receiptCase = (a: MatchObservation, b: MatchObservation) => a.source === 'receipt' || b.source === 'receipt'
const adjustable = (a: MatchObservation, b: MatchObservation) => a.adjustableAmount || b.adjustableAmount || a.pending || b.pending
const maximumDays = (a: MatchObservation, b: MatchObservation) => receiptCase(a, b) ? 1 : a.pending || b.pending ? 10 : 3
const offsetDays = (a: MatchObservation, b: MatchObservation) => Math.abs(dayNumber(a.on) - dayNumber(b.on))
const amountsAgree = (a: MatchObservation, b: MatchObservation) =>
  amountDifference(a, b) === 0 || (receiptCase(a,b) && amountDifference(a,b) <= 100) || (adjustable(a,b) && ratioDifference(a,b) <= .03)

export interface MatchModel { prior: number; m: readonly (readonly number[])[]; u: readonly (readonly number[])[] }

export const priorMatchModel: MatchModel = {
  prior: .25,
  m: [[.7, .29999, .00001], [.94,.045,.014,.001], [.79,.13,.07,.01], [.60,.20,.08,.02,.10], [.70,.295,.005], [.55,.20,.05,.20]],
  u: [[.000001,.40,.599999], [.35,.15,.18,.32], [.23,.27,.32,.18], [.025,.06,.12,.45,.345], [.24,.51,.25], [.01,.07,.27,.65]],
}

export function compareObservations(a: MatchObservation, b: MatchObservation): number[] {
  const refA = refKey(a.reference)
  const refB = refKey(b.reference)
  const amount = ratioDifference(a, b)
  const days = offsetDays(a, b)
  const textA = normaliseMerchant(a.merchant ?? '')
  const textB = normaliseMerchant(b.merchant ?? '')
  const similarity = textA && textB ? jaroWinkler(textA, textB) : null
  const instrument = accountConflict(a, b) || (a.vpa && b.vpa && a.vpa.toLowerCase() !== b.vpa.toLowerCase()) ? 2 :
    ((a.accountId && a.accountId === b.accountId) || (a.accountMask && a.accountMask === b.accountMask) ||
      (a.vpa && b.vpa && a.vpa.toLowerCase() === b.vpa.toLowerCase())) ? 0 : 1
  const time = a.observedAt && b.observedAt ? Math.abs(Date.parse(a.observedAt) - Date.parse(b.observedAt)) / 60000 : NaN
  return [
    !refA || !refB ? 1 : refA === refB ? 0 : 2,
    amount === 0 ? 0 : amount <= .01 ? 1 : amountsAgree(a, b) ? 2 : 3,
    days === 0 ? 0 : days === 1 ? 1 : days <= 3 ? 2 : 3,
    similarity === null ? 4 : similarity >= .95 ? 0 : similarity >= .85 ? 1 : similarity >= .70 ? 2 : 3,
    instrument,
    !Number.isFinite(time) ? 3 : time <= 2 ? 0 : time <= 30 ? 1 : days === 0 ? 2 : 3,
  ]
}

export function scoreComparison(vector: readonly number[], model: MatchModel = priorMatchModel) {
  const bits = sum(vector.map((level, i) => Math.log2(Math.max(1e-12, model.m[i][level]) / Math.max(1e-12, model.u[i][level]))))
  const prior = clamp(model.prior, 1e-6, 1 - 1e-6)
  return { bits, probability: sigmoid(Math.log(prior / (1 - prior)) + Math.LN2 * bits) }
}

export function learnMatchModel(pairs: readonly { comparison: readonly number[]; matched?: boolean }[], iterations = 15): MatchModel {
  let model = priorMatchModel
  if (!pairs.length) return model
  for (let step = 0; step < iterations; step++) {
    const m = priorMatchModel.m.map(levels => levels.map(level => 12 * level))
    const u = priorMatchModel.u.map(levels => levels.map(level => 12 * level))
    let matches = 0
    for (const pair of pairs) {
      if (pair.comparison.length !== m.length || pair.comparison.some((level, i) => !Number.isInteger(level) || level < 0 || level >= m[i].length)) continue
      const p = pair.matched === undefined ? scoreComparison(pair.comparison, model).probability : Number(pair.matched)
      matches += p
      for (const [feature, level] of pair.comparison.entries()) {
        m[feature][level] += p
        u[feature][level] += 1 - p
      }
    }
    model = {
      prior: clamp((matches + 3) / (pairs.length + 12), .02, .98),
      m: m.map(levels => levels.map(level => level / sum(levels))),
      u: u.map(levels => levels.map(level => level / sum(levels))),
    }
  }
  return model
}

export interface MatchCandidate {
  incomingId: string
  existingId: string
  bits: number
  probability: number
  exactReference: boolean
  role: 'primary' | 'amount_adjust' | 'receipt_detail'
}

/** Maximum-weight rectangular assignment with an unmatched column per incoming row. */
function assign(weights: readonly (readonly number[])[]): [number, number][] {
  const n = weights.length
  if (!n) return []
  const realColumns = weights[0].length
  const m = realColumns + n
  const rowPotential = Array<number>(n + 1).fill(0)
  const columnPotential = Array<number>(m + 1).fill(0)
  const matched = Array<number>(m + 1).fill(0)
  const previous = Array<number>(m + 1).fill(0)
  for (let row = 1; row <= n; row++) {
    matched[0] = row
    const cost = Array<number>(m + 1).fill(Infinity)
    const seen = Array<boolean>(m + 1).fill(false)
    let column = 0
    do {
      seen[column] = true
      const currentRow = matched[column]
      let next = 0
      let delta = Infinity
      for (let candidate = 1; candidate <= m; candidate++) {
        if (seen[candidate]) continue
        const weight = weights[currentRow - 1][candidate - 1] ?? 0
        const reduced = -weight - rowPotential[currentRow] - columnPotential[candidate]
        if (reduced < cost[candidate]) { cost[candidate] = reduced; previous[candidate] = column }
        if (cost[candidate] < delta) { delta = cost[candidate]; next = candidate }
      }
      for (let current = 0; current <= m; current++) {
        if (seen[current]) { rowPotential[matched[current]] += delta; columnPotential[current] -= delta }
        else cost[current] -= delta
      }
      column = next
    } while (matched[column] !== 0)
    do {
      const old = previous[column]
      matched[column] = matched[old]
      column = old
    } while (column)
  }
  return matched.slice(1, realColumns + 1).flatMap((row, column): [number, number][] =>
    row && weights[row - 1][column] > 0 ? [[row - 1, column]] : [])
}

const pairKey = (left: string, right: string) => JSON.stringify([left, right])
const candidateOrder = (a: MatchCandidate, b: MatchCandidate) =>
  Number(b.exactReference) - Number(a.exactReference) || b.bits - a.bits || a.existingId.localeCompare(b.existingId)

export function matchObservations(
  incoming: readonly MatchObservation[], existing: readonly MatchObservation[],
  options: { model?: MatchModel; calibrate?: (probability: number) => number; rejected?: readonly (readonly [string, string])[]; automaticProbability?: number; reviewProbability?: number; marginBits?: number } = {},
) {
  const rejected = new Set((options.rejected ?? []).flatMap(([left, right]) => [pairKey(left, right), pairKey(right, left)]))
  const duplicateKeys = new Map<string, string>()
  const duplicates: { observationId: string; duplicateOf: string }[] = []
  const observationKey = (row: MatchObservation) => {
    if (row.source === 'statement') return []
    const keys = row.rawHash ? [pairKey(row.source, row.rawHash)] : []
    const ref = refKey(row.reference)
    if (row.source === 'sms' && ref && row.accountId && row.observedAt) {
      keys.push(JSON.stringify([row.source, ref, row.accountId, row.direction, row.amountMinor, row.on]))
    }
    return keys
  }
  for (const row of existing) for (const key of observationKey(row)) duplicateKeys.set(key, row.id)
  const fresh = [...incoming].sort((a, b) => a.id.localeCompare(b.id)).filter(row => {
    const keys = observationKey(row)
    const previous = keys.map(key => duplicateKeys.get(key)).find(Boolean)
    if (previous && previous !== row.id) { duplicates.push({ observationId: row.id, duplicateOf: previous }); return false }
    for (const key of keys) duplicateKeys.set(key, row.id)
    return true
  })
  const byDate = new Map<number, MatchObservation[]>()
  const byRef = new Map<string, MatchObservation[]>()
  for (const row of existing) {
    const on = dayNumber(row.on)
    const ref = refKey(row.reference)
    const dates = byDate.get(on) ?? []
    dates.push(row)
    byDate.set(on, dates)
    if (ref) {
      const refs = byRef.get(ref) ?? []
      refs.push(row)
      byRef.set(ref, refs)
    }
  }
  const candidates: MatchCandidate[] = []
  const reviewThreshold = options.reviewProbability ?? .8
  for (const row of fresh) {
    const on = dayNumber(row.on)
    const ref = refKey(row.reference)
    if (!Number.isFinite(on)) continue
    const peers = new Map<string, MatchObservation>()
    for (let day = on - 10; day <= on + 10; day++) for (const peer of byDate.get(day) ?? []) peers.set(peer.id, peer)
    for (const peer of byRef.get(ref) ?? []) peers.set(peer.id, peer)
    for (const peer of peers.values()) {
      if (row.id === peer.id || row.source === peer.source || row.direction !== peer.direction ||
        accountConflict(row, peer) || !amountsAgree(row, peer) || rejected.has(pairKey(row.id, peer.id)) ||
        offsetDays(row, peer) > maximumDays(row, peer)) continue
      const comparison = compareObservations(row, peer)
      if (comparison[0] === 2 || comparison[4] === 2) continue
      const exactReference = comparison[0] === 0
      const score = scoreComparison(comparison, exactReference && options.calibrate ? priorMatchModel : options.model)
      const probability = !exactReference && options.calibrate ? options.calibrate(score.probability) : score.probability
      if (comparison[0] !== 0 && probability < reviewThreshold) continue
      candidates.push({
        incomingId: row.id, existingId: peer.id, bits: score.bits, probability, exactReference,
        role: receiptCase(row, peer) ? 'receipt_detail' : amountDifference(row, peer) ? 'amount_adjust' : 'primary',
      })
    }
  }
  const byIncoming = new Map<string, MatchCandidate[]>()
  const byExisting = new Map<string, MatchCandidate[]>()
  for (const candidate of candidates) {
    const left = byIncoming.get(candidate.incomingId) ?? []
    const right = byExisting.get(candidate.existingId) ?? []
    left.push(candidate)
    right.push(candidate)
    byIncoming.set(candidate.incomingId, left)
    byExisting.set(candidate.existingId, right)
  }
  for (const list of byIncoming.values()) list.sort(candidateOrder)
  for (const list of byExisting.values()) list.sort(candidateOrder)
  const links: MatchCandidate[] = []
  const linkedIncoming = new Set<string>()
  // Different independent sources may confirm the same statement row. Each source assigns one-to-one.
  for (const source of new Set(fresh.map(row => row.source))) {
    const group = fresh.filter(row => row.source === source)
    const ids = new Set(group.map(row => row.id))
    const used = new Set<string>()
    const exact = group.flatMap(row => {
      const matches = (byIncoming.get(row.id) ?? []).filter(candidate => candidate.exactReference)
      if (matches.length !== 1) return []
      const candidate = matches[0]
      return (byExisting.get(candidate.existingId) ?? []).filter(other => ids.has(other.incomingId) && other.exactReference).length === 1 ? [candidate] : []
    })
    for (const link of exact) { links.push(link); used.add(link.existingId); linkedIncoming.add(link.incomingId) }

    // Solve connected components separately so unrelated payment days do not enlarge a cubic solve.
    const componentSeen = new Set<string>()
    for (const start of group) {
      if (linkedIncoming.has(start.id) || componentSeen.has(start.id)) continue
      const left: string[] = [start.id]
      const right = new Set<string>()
      componentSeen.add(start.id)
      for (const rowId of left) for (const candidate of byIncoming.get(rowId) ?? []) {
        if (used.has(candidate.existingId) || right.has(candidate.existingId)) continue
        right.add(candidate.existingId)
        for (const other of byExisting.get(candidate.existingId) ?? []) {
          if (!ids.has(other.incomingId) || linkedIncoming.has(other.incomingId) || componentSeen.has(other.incomingId)) continue
          componentSeen.add(other.incomingId)
          left.push(other.incomingId)
        }
      }
      const columns = [...right].sort()
      // Large ambiguous blocks go to review without dropping alternative candidates to manufacture certainty.
      if (!columns.length || left.length > 80 || columns.length > 80) continue
      const lookup = left.map(id => new Map((byIncoming.get(id) ?? []).map(candidate => [candidate.existingId, candidate])))
      const matches = assign(lookup.map(row => columns.map(id => {
        const candidate = row.get(id)
        return candidate ? Math.max(.001, candidate.bits) : 0
      })))
      for (const [i, j] of matches) {
        const candidate = lookup[i].get(columns[j])!
        const alternatives = byIncoming.get(candidate.incomingId)!.filter(other => other.existingId !== candidate.existingId && !used.has(other.existingId))
        const rivals = byExisting.get(candidate.existingId)!.filter(other => other.incomingId !== candidate.incomingId && ids.has(other.incomingId) && !linkedIncoming.has(other.incomingId))
        const second = Math.max(-Infinity, ...alternatives.map(other => other.bits), ...rivals.map(other => other.bits))
        if (candidate.probability >= (options.automaticProbability ?? .995) && candidate.bits - second >= (options.marginBits ?? 4)) {
          links.push(candidate)
          linkedIncoming.add(candidate.incomingId)
        }
      }
    }
  }
  const review = candidates.filter(row => !linkedIncoming.has(row.incomingId)).sort(candidateOrder)
  const reviewIds = new Set(review.map(row => row.incomingId))
  return {
    links, duplicates, review,
    unmatched: fresh.filter(row => !linkedIncoming.has(row.id) && !reviewIds.has(row.id)).map(row => row.id),
  }
}

export function relatedTransfersAndRefunds(newRow: MatchObservation, prior: readonly MatchObservation[]) {
  const merchant = normaliseMerchant(newRow.merchant ?? '')
  return prior.flatMap<{ id: string; kind: 'transfer' | 'refund' }>(row => {
    if (row.id === newRow.id || row.direction === newRow.direction) return []
    if (newRow.ownAccount && row.ownAccount && accountConflict(row, newRow) &&
      row.amountMinor === newRow.amountMinor && offsetDays(row, newRow) <= 3) return [{ id: row.id, kind: 'transfer' as const }]
    if (newRow.direction === 'credit' && row.direction === 'debit' && merchant &&
      merchant === normaliseMerchant(row.merchant ?? '') && newRow.on >= row.on && offsetDays(row, newRow) <= 60 &&
      newRow.amountMinor <= row.amountMinor) return [{ id: row.id, kind: 'refund' as const }]
    return []
  })
}

export interface CategoryObservation {
  merchant: string
  amountMinor: number
  vpa?: string
  mcc?: string
  method?: string
  accountId?: string
  on?: string
  hour?: number
  priorCategory?: string
}
export interface CategoryRule {
  category: string
  merchant?: string
  vpaHandle?: string
  mcc?: string
  method?: string
}
export interface CategoryModel {
  counts: Record<string, { labels: number; tokens: Record<string, number>; total: number }>
  vocabulary: string[]
  labels: number
  temperature: number
}

const handle = (vpa?: string) => vpa?.toLowerCase().split('@')[0]
function categoryTokens(input: CategoryObservation) {
  const merchant = '^' + normaliseMerchant(input.merchant) + '$'
  const result = new Set<string>()
  for (let size = 3; size <= 5; size++) {
    for (let index = 0; index + size <= merchant.length; index++) result.add('ng:' + merchant.slice(index, index + size))
  }
  for (const [id, value] of Object.entries({
    vpa: handle(input.vpa), band: Math.floor(Math.log10(Math.max(1, input.amountMinor) / 100) * 2),
    method: input.method, account: input.accountId, weekday: input.on ? weekday(input.on) : undefined,
    hour: input.hour === undefined ? undefined : Math.floor(input.hour / 4), prior: input.priorCategory,
  })) if (value !== undefined && !(typeof value === 'number' && !Number.isFinite(value))) result.add(`${id}:${value}`)
  return [...result]
}

const ruleMatches = (rule: CategoryRule, input: CategoryObservation) =>
  Boolean(rule.merchant || rule.vpaHandle || rule.mcc || rule.method) &&
  (!rule.merchant || normaliseMerchant(input.merchant) === normaliseMerchant(rule.merchant)) &&
  (!rule.vpaHandle || handle(input.vpa) === rule.vpaHandle.toLowerCase()) &&
  (!rule.mcc || input.mcc === rule.mcc) && (!rule.method || input.method === rule.method)

export function trainCategoryModel(rows: readonly { input: CategoryObservation; category: string }[], temperature = 1): CategoryModel {
  const counts = Object.create(null) as CategoryModel['counts']
  const vocabulary = new Set<string>()
  for (const { input, category } of rows) {
    const row = counts[category] ??= { labels: 0, total: 0, tokens: Object.create(null) }
    row.labels++
    for (const token of categoryTokens(input)) {
      row.tokens[token] = (row.tokens[token] ?? 0) + 1
      row.total++
      vocabulary.add(token)
    }
  }
  return { counts, vocabulary: [...vocabulary], labels: rows.length, temperature: Math.max(.05, temperature) }
}

function probabilities(input: CategoryObservation, model: CategoryModel, temperature = model.temperature) {
  const vocabulary = new Set(model.vocabulary)
  const tokens = categoryTokens(input).filter(token => vocabulary.has(token))
  const rows = Object.entries(model.counts)
  const scores = rows.map(([category, row]) => ({
    category, score: (Math.log((row.labels + 1) / (model.labels + rows.length)) +
      sum(tokens.map(token => Math.log(((row.tokens[token] ?? 0) + 1) / (row.total + vocabulary.size))))) / temperature,
  }))
  const maximum = Math.max(-Infinity, ...scores.map(row => row.score))
  const normalizer = sum(scores.map(row => Math.exp(row.score - maximum)))
  return scores.map(row => ({ category: row.category, probability: Math.exp(row.score - maximum) / normalizer }))
    .sort((a, b) => b.probability - a.probability || a.category.localeCompare(b.category))
}

export function calibrateCategoryModel(model: CategoryModel, holdout: readonly { input: CategoryObservation; category: string }[]) {
  const rows = holdout.slice(-200)
  if (!rows.length) return { ...model, calibrationError: null }
  const candidates = [.35,.5,.75,1,1.25,1.5,2,3,4,6,8]
  const best = candidates.map(temperature => ({
    temperature, loss: sum(rows.map(row => -Math.log(Math.max(1e-12,
      probabilities(row.input, model, temperature).find(value => value.category === row.category)?.probability ?? 0)))),
  })).sort((a, b) => a.loss - b.loss)[0]
  const bins = Array.from({ length: 10 }, () => ({ confidence: 0, correct: 0, count: 0 }))
  for (const row of rows) {
    const top = probabilities(row.input, model, best.temperature)[0]
    if (!top) continue
    const bin = bins[Math.min(9, Math.floor(top.probability * 10))]
    bin.confidence += top.probability
    bin.correct += Number(top.category === row.category)
    bin.count++
  }
  return { ...model, temperature: best.temperature, calibrationError: sum(bins.map(bin => Math.abs(bin.confidence - bin.correct))) / rows.length }
}

export function categoriseObservation(
  observation: CategoryObservation, rules: readonly CategoryRule[], dictionary: readonly CategoryRule[], model?: CategoryModel,
) {
  const known = rules.find(rule => ruleMatches(rule, observation))
  if (known) return { category: known.category, probability: 1, source: 'rule' as const, review: false, learning: false }
  const dictionaryMatch = dictionary.find(rule => ruleMatches(rule, observation))
  if (dictionaryMatch) return { category: dictionaryMatch.category, probability: .9, source: 'dictionary' as const, review: false, learning: false }
  const top = model && model.labels >= 50 ? probabilities(observation, model)[0] : undefined
  return {
    category: top && top.probability >= .6 ? top.category : null,
    probability: top?.probability ?? 0, source: 'model' as const,
    review: !top || top.probability < .9, learning: !model || model.labels < 200,
  }
}

export function rankCategoryReviews<T extends { probability: number; amountMinor: number; envelopeSensitivity?: number; kindWeight?: number }>(
  candidates: readonly T[], cap = 5,
): T[] {
  const typical = Math.max(1, median(candidates.map(row => Math.abs(row.amountMinor))))
  const score = (row: T) => (1 - clamp(row.probability)) * Math.abs(row.amountMinor) / typical *
    (row.kindWeight ?? 1) * (1 + (row.envelopeSensitivity ?? 0))
  return [...candidates].sort((a, b) => score(b) - score(a)).slice(0, Math.min(5, cap))
}
