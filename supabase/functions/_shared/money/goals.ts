import { average, clamp, moneyAdd, moneyInt, moneyRound, quantile, stationaryBootstrap, stream, sum } from './stats.ts'

export interface GoalInput {
  initialMinor: number
  targetMinor: number
  months: number
  contributionsMinor: readonly number[] | number
  weights: readonly number[]
  history: readonly { returns: readonly number[]; cpi: number }[]
  annualInflation?: number
  annualCosts?: readonly number[]
  annualHaircuts?: readonly number[]
  exitTaxRate?: number
  priority?: 'essential' | 'important' | 'aspirational'
  seed: string
  paths?: number
  dateFlexMonths?: number
  probabilityTarget?: number
}

const dot = (a: readonly number[], b: readonly number[]) => sum(a.map((value, i) => value * b[i]))
const monthlyRate = (annual: number) => Math.expm1(Math.log1p(annual) / 12)

export function projectGoal(input: GoalInput) {
  const paths = input.paths ?? 10000
  const extension = input.dateFlexMonths ?? 0
  const length = input.months + extension
  const assets = input.weights.length
  const fee = input.annualCosts ?? input.weights.map(() => 0)
  const haircut = input.annualHaircuts ?? input.weights.map(() => 0)
  const threshold = input.probabilityTarget ?? .8
  if (![input.initialMinor,input.targetMinor].every(value => moneyInt(value) && value >= 0) || !assets ||
    Math.abs(sum(input.weights) - 1) > 1e-7 || input.weights.some(value => value < 0 || !Number.isFinite(value)) ||
    !Number.isInteger(input.months) || input.months < 1 || !Number.isInteger(extension) || extension < 0 || length > 600 ||
    !Number.isInteger(paths) || paths < 1 || paths > 10000 || !input.history.length || fee.length !== assets || haircut.length !== assets ||
    !Number.isFinite(threshold) || threshold <= 0 || threshold > 1 ||
    !Number.isFinite(input.exitTaxRate ?? 0) || (input.exitTaxRate ?? 0) < 0 || (input.exitTaxRate ?? 0) >= 1 ||
    (input.annualInflation !== undefined && (!Number.isFinite(input.annualInflation) || input.annualInflation <= -1))) return null
  if (input.history.some(row => !Number.isFinite(row.cpi) || row.cpi <= -1 || row.returns.length !== assets ||
    row.returns.some(value => !Number.isFinite(value) || value <= -1)) ||
    fee.some(value => !Number.isFinite(value) || value < 0 || value >= 1) ||
    haircut.some(value => !Number.isFinite(value) || value < 0 || value >= 1)) return null
  const contributions = Array.from({ length }, (_, month) => typeof input.contributionsMinor === 'number'
    ? input.contributionsMinor : input.contributionsMinor[month] ?? 0)
  if (contributions.some(value => !moneyInt(value) || value < 0)) return null
  const adjustedHistory = input.history.map(row => ({
    base: dot(row.returns, input.weights) - dot(fee.map(value => -monthlyRate(-value)), input.weights),
    conservative: dot(row.returns, input.weights) - dot(fee.map((value,i) => -monthlyRate(-value) - monthlyRate(-haircut[i])), input.weights),
    inflation: input.annualInflation === undefined ? row.cpi : monthlyRate(input.annualInflation),
  }))
  let successes = 0
  let conservativeSuccesses = 0
  const neededContributions: number[] = []
  const shortfall: number[] = []
  const shiftSuccesses = Array<number>(extension).fill(0)
  const random = stream(input.seed, 'goals')
  const tax = input.exitTaxRate ?? 0
  const afterTax = (total: number, contributed: number) => total - tax * Math.max(0, total - contributed)
  const preTax = (target: number, contributed: number, wa: number, amount: number, months: number) => {
    const basic = Math.max(0, (target - wa) / Math.max(1e-12, amount))
    const wealth = wa + basic * amount
    if (wealth <= contributed + basic * months || !tax) return basic
    return Math.max(0, (target - (1 - tax) * wa - tax * contributed) / ((1 - tax) * amount + tax * months))
  }
  for (let path = 0; path < paths; path++) {
    const indexes = stationaryBootstrap(input.history.length, length, 12, random)
    let target = input.targetMinor
    let base = input.initialMinor
    let noContributions = input.initialMinor
    let contributionMultiplier = 0
    let conservative = input.initialMinor
    let contributed = input.initialMinor
    for (let month = 0; month < length; month++) {
      const returns = adjustedHistory[indexes[month]]
      const principal = contributions[month]
      const growth = Math.max(0, 1 + returns.base)
      target *= 1 + returns.inflation
      base = (base + principal) * growth
      noContributions *= growth
      contributionMultiplier = (contributionMultiplier + 1) * growth
      conservative = (conservative + principal) * Math.max(0, 1 + returns.conservative)
      contributed += principal
      const funded = afterTax(base, contributed)
      if (month + 1 === input.months) {
        successes += Number(funded >= target)
        conservativeSuccesses += Number(afterTax(conservative, contributed) >= target)
        neededContributions.push(preTax(target, input.initialMinor, noContributions, contributionMultiplier, input.months))
        shortfall.push(Math.max(0, target - funded))
      }
      if (month + 1 > input.months && funded >= target) shiftSuccesses[month - input.months]++
    }
  }
  const p = successes / paths
  const lowerAssumption = conservativeSuccesses / paths
  const standardError = Math.sqrt(p * (1 - p) / paths)
  const dateShift = p >= threshold ? 0 : shiftSuccesses.findIndex(count => count / paths >= threshold) + 1
  const required = quantile(neededContributions, threshold)
  return {
    probability: p, probabilityRange: [clamp(lowerAssumption - 1.645 * standardError), clamp(p + 1.645 * standardError)] as const,
    conservativeProbability: lowerAssumption, expectedShortfall10Minor: moneyRound(quantile(shortfall, .9)!),
    requiredMonthlyMinor: required === null || required >= Number.MAX_SAFE_INTEGER ? null : Math.ceil(required),
    requiredDateShiftMonths: dateShift || (p >= threshold ? 0 : null),
    assumptions: { sampleCount: paths, historyMonths: input.history.length, blockMonths: 12, annualInflation: input.annualInflation ?? null,
      annualHaircuts: haircut, annualCosts: fee, exitTaxRate: tax, probabilityTarget: threshold },
  }
}

export interface GoalDPInput {
  wealthGridMinor: readonly number[]
  initialMinor: number
  contributionsMinor: readonly number[]
  portfolios: readonly { id: string; growth: readonly { factor: number; probability: number }[] }[]
  goals: readonly { id: string; month: number; targetMinor: number; utility: number; partialMinimum?: number }[]
}

/** Backward induction over bounded wealth states with weighted discrete return kernels. */
export function goalAllocationPolicy(input: GoalDPInput) {
  const grid = input.wealthGridMinor
  const periods = input.contributionsMinor.length
  const portfolios = input.portfolios
  if (grid.length < 2 || grid.length > 400 || !periods || periods > 240 || !portfolios.length || portfolios.length > 12 ||
    !moneyInt(input.initialMinor) || input.initialMinor < 0 || grid.some((value, i) => !moneyInt(value) || value < 0 || (i && value <= grid[i-1])) ||
    input.contributionsMinor.some(value => !moneyInt(value) || value < 0) || input.goals.length === 0 ||
    input.goals.some(goal => !Number.isInteger(goal.month) || goal.month < 1 || goal.month > periods ||
      !moneyInt(goal.targetMinor) || goal.targetMinor < 0 || !Number.isFinite(goal.utility) || goal.utility < 0 ||
      (goal.partialMinimum !== undefined && (!Number.isFinite(goal.partialMinimum) || goal.partialMinimum <= 0 || goal.partialMinimum >= 1))) ||
    portfolios.some(portfolio => !portfolio.growth.length || portfolio.growth.length > 50 ||
      Math.abs(sum(portfolio.growth.map(row => row.probability)) - 1) > 1e-7 ||
      portfolio.growth.some(row => !Number.isFinite(row.factor + row.probability) || row.factor < 0 || row.probability < 0))) return null
  const lowerIndex = (value: number) => {
    let lower = 0
    let upper = grid.length
    while (lower < upper) {
      const middle = (lower + upper) >>> 1
      if (grid[middle] <= value) lower = middle + 1
      else upper = middle
    }
    return Math.max(0, lower - 1)
  }
  const project = (value: number) => {
    const low = lowerIndex(value)
    const high = Math.min(grid.length - 1, low + 1)
    const fraction = low === high ? 0 : clamp((value - grid[low]) / (grid[high] - grid[low]))
    return { low, high, fraction }
  }
  const interpolate = (values: Float64Array, value: number) => {
    const { low, high, fraction } = project(value)
    return (1 - fraction) * values[low] + fraction * values[high]
  }
  const due = Array.from({ length: periods + 1 }, (_, month) => input.goals.filter(goal => goal.month === month))
  type FundingAction = { spent: number; utility: number; full: string[] }
  const funding = (wealth: number, goals: GoalDPInput['goals']) => {
    let choices: FundingAction[] = [{ spent: 0, utility: 0, full: [] }]
    for (const goal of goals) {
      const expansions = choices.flatMap(choice => {
        const possible = []
        if (choice.spent + goal.targetMinor <= wealth) possible.push({
          spent: choice.spent + goal.targetMinor, utility: choice.utility + goal.utility, full: [...choice.full, goal.id],
        })
        if (goal.partialMinimum !== undefined) {
          const partial = Math.ceil(goal.targetMinor * goal.partialMinimum)
          if (choice.spent + partial <= wealth) possible.push({
            spent: choice.spent + partial, utility: choice.utility + goal.utility * goal.partialMinimum, full: choice.full,
          })
        }
        return possible
      })
      choices = [...choices, ...expansions]
      choices.sort((a,b) => a.spent - b.spent || b.utility - a.utility)
      let best = -1
      choices = choices.filter(choice => {
        if (choice.utility <= best) return false
        best = choice.utility
        return true
      })
    }
    return choices
  }
  const decision: number[][] = Array.from({ length: periods }, () => Array(grid.length).fill(0))
  const fundingChoice: FundingAction[][] = Array.from({ length: periods + 1 }, () => [])
  let next = new Float64Array(grid.length)
  for (let month = periods; month >= 0; month--) {
    const preGoal = new Float64Array(grid.length)
    if (month < periods) for (const [index, wealth] of grid.entries()) {
      let best = -Infinity
      for (const [portfolioIndex, portfolio] of portfolios.entries()) {
        const total = wealth + input.contributionsMinor[month]
        const score = sum(portfolio.growth.map(row => row.probability * interpolate(next, total * row.factor)))
        if (score > best + 1e-12) { best = score; decision[month][index] = portfolioIndex }
      }
      preGoal[index] = best
    }
    next = Float64Array.from(grid, (wealth, index) => {
      const choices = funding(wealth, due[month])
      let best = -Infinity
      for (const choice of choices) {
        const score = choice.utility + interpolate(preGoal, wealth - choice.spent)
        if (score > best + 1e-12) { best = score; fundingChoice[month][index] = choice }
      }
      return best
    })
  }
  const addMass = (mass: Float64Array, wealth: number, probability: number) => {
    const { low, high, fraction } = project(wealth)
    mass[low] += probability * (1 - fraction)
    mass[high] += probability * fraction
  }
  let mass = new Float64Array(grid.length)
  addMass(mass, input.initialMinor, 1)
  const funded = new Map(input.goals.map(goal => [goal.id, 0]))
  for (let month = 0; month <= periods; month++) {
    const afterFunding = new Float64Array(grid.length)
    for (const [index, wealth] of grid.entries()) {
      if (mass[index] <= 0) continue
      const action = fundingChoice[month][index]
      for (const id of action.full) funded.set(id, (funded.get(id) ?? 0) + mass[index])
      addMass(afterFunding, wealth - action.spent, mass[index])
    }
    if (month === periods) break
    const nextMass = new Float64Array(grid.length)
    for (const [index, wealth] of grid.entries()) {
      if (afterFunding[index] <= 0) continue
      const portfolio = portfolios[decision[month][index]]
      for (const row of portfolio.growth) addMass(nextMass, (wealth + input.contributionsMinor[month]) * row.factor, afterFunding[index] * row.probability)
    }
    mass = nextMass
  }
  const decisionIndex = lowerIndex(input.initialMinor)
  return {
    initialPortfolio: portfolios[decision[0][decisionIndex]].id, expectedUtility: interpolate(next, input.initialMinor),
    probabilities: Object.fromEntries([...funded].map(([id, value]) => [id, clamp(value)])),
    policy: decision.map(month => month.map(index => portfolios[index].id)),
  }
}

export function emergencyFund(input: {
  monthlyEssentialsMinor: readonly number[]; disruptionMonths: number; earmarkedMinor: number; seed: string;
}) {
  const monthly = input.monthlyEssentialsMinor
  if (!monthly.length || monthly.some(value => !moneyInt(value) || value < 0) ||
    !moneyInt(input.earmarkedMinor) || input.earmarkedMinor < 0 ||
    !Number.isInteger(input.disruptionMonths) || input.disruptionMonths < 1 || input.disruptionMonths > 36) return null
  const random = stream(input.seed, 'reserve')
  const scenarios = Array.from({ length: 2000 }, () => sum(stationaryBootstrap(monthly.length, input.disruptionMonths, 3, random).map(index => monthly[index])))
  const monthlyMedianMinor = quantile(monthly, .5)!
  const targetMinor = moneyRound(quantile(scenarios, .9)!)
  return { monthlyMedianMinor, targetMinor, coverageMonths: monthlyMedianMinor ? input.earmarkedMinor / monthlyMedianMinor : null,
    shortfallMinor: Math.max(0, targetMinor - input.earmarkedMinor) }
}

export function deployNewMoney(input: {
  budgetMinor: number; revolvingMinor: number; emergencyGapMinor: number; urgentGoalGapMinor?: number;
  loan?: { prepayableMinor: number; rate: number; conservativeAfterTax: number }; belowBand?: string;
  taxAdvantagedRoomMinor?: number;
}) {
  if (![input.budgetMinor,input.revolvingMinor,input.emergencyGapMinor,input.urgentGoalGapMinor ?? 0,input.loan?.prepayableMinor ?? 0]
    .every(value => moneyInt(value) && value >= 0)) return null
  let remaining = input.budgetMinor
  const actions: { kind: string; amountMinor: number; key?: string }[] = []
  const allocate = (kind: string, maximum: number, key?: string) => {
    const amountMinor = Math.min(maximum, remaining)
    if (amountMinor) { actions.push({ kind, amountMinor, key }); remaining = moneyAdd(remaining, -amountMinor) }
  }
  allocate('revolving_card', input.revolvingMinor)
  allocate('emergency_fund', input.emergencyGapMinor)
  allocate('urgent_goal', input.urgentGoalGapMinor ?? 0)
  if (input.loan && input.loan.rate - input.loan.conservativeAfterTax > .02) allocate('loan_prepayment', input.loan.prepayableMinor)
  allocate(input.belowBand ? 'below_band' : 'target_split', remaining, input.belowBand)
  return { actions, taxAdvantagedRoomMinor: input.taxAdvantagedRoomMinor ?? null }
}
