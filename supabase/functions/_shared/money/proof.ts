import { evaluatePurchase, type PurchaseInput } from './decisions.ts';
import { evaluateMeals, evaluateTransport, type MealOption, type TransportLeg } from './options.ts';
import { countStockProbability } from './supplies.ts';

type Data = Record<string, unknown>;
export type MoneyProofOptionInput = { key: string; label: string; amountMinor: number } & Data;
export type MoneyDecisionRequest = { kind: 'purchase' | 'meal' | 'transport' | 'investment' | 'debt_vs_invest' | 'subscription'; title: string; amountMinor: number; options?: MoneyProofOptionInput[];
  usableCount?: number; replacement?: boolean; minutesAvailable?: number; deadlineMinute?: number; deadlineKind?: 'hard' | 'soft' | 'flexible' };
export type MoneyProofGrade = 'confirmed' | 'derived' | 'alert' | 'reported' | 'estimated' | 'stale' | 'missing';
export type MoneyProofFact = { label: string; fact: { value: number | null; unit: string; grade: MoneyProofGrade;
  asOf: string; basis: string[]; note?: string; range?: { p05: number; p50: number; p95: number } } };
export type MoneyEvaluationContext = {
  input: PurchaseInput; title: string; facts: MoneyProofFact[]; grade: MoneyProofGrade;
  asOf: string; watermark: string; expiresAt: string; hardSpendMinor?: number | null;
  stock: {
    quantity: number; ageDays: number; dailyRate: number; minimum: number; grade: string;
    shape?: number; rate?: number;
  } | null;
};
type ProofOption = { key: string; label: string; amountMinor: number; feasible: boolean; reasons: string[]; utility: number | null };

export const moneyRecord = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
export const validMinor = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const finite = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
function routeLeg(value: unknown): TransportLeg | null {
  const leg = moneyRecord(value);
  if (leg.type === 'wait' && finite(leg.headway, 0, 180)) {
    const empirical = Array.isArray(leg.empirical) && leg.empirical.length <= 120 && leg.empirical.every(n => finite(n, 0, 180))
      ? leg.empirical as number[] : undefined;
    return { type: 'wait', headway: leg.headway, empirical };
  }
  if ((leg.type === 'pickup' || leg.type === 'drive') && finite(leg.median, 0, 360) && finite(leg.logSd, 0, 2)) {
    return { type: leg.type, median: leg.median, logSd: leg.logSd };
  }
  if ((leg.type === 'walk' || leg.type === 'ride') && finite(leg.mean, 0, 360) && finite(leg.sd, 0, 120)) {
    return { type: leg.type, mean: leg.mean, sd: leg.sd,
      delayProbability: finite(leg.delayProbability, 0, 1) ? leg.delayProbability : undefined,
      delayMean: finite(leg.delayMean, 0, 240) ? leg.delayMean : undefined };
  }
  return null;
}

function alternatives(request: MoneyDecisionRequest, context: MoneyEvaluationContext) {
  const options = request.options ?? [];
  const safe = context.input.safeToSpendMinor;
  const hardLimit = context.input.envelopeHard ? context.input.envelopeRemainingMinor : undefined;
  const cashLimit = !validMinor(safe) || context.input.blocked ? -1
    : Math.min(safe, hardLimit ?? safe, context.hardSpendMinor ?? safe);
  const labels = new Map(options.map(row => [row.key, row.label]));
  if (request.kind === 'meal') {
    const meals: MealOption[] = options.map(row => ({
      id: row.key,
      type: row.type === 'cook' || row.type === 'nearby' || row.type === 'delivery' ? row.type
        : row.key === 'cook' || row.key === 'nearby' ? row.key : 'delivery',
      cashMinor: row.amountMinor,
      costPerMealMinor: validMinor(row.costPerMealMinor) ? row.costPerMealMinor : row.amountMinor,
      minutes: finite(row.minutes, 0, 360) ? row.minutes : Number.NaN,
      stockProbability: row.stockConfirmed === true ? 1 : undefined,
    }));
    const result = evaluateMeals(meals, { safeToSpendMinor: cashLimit, minutesAvailable: request.minutesAvailable ?? Infinity });
    return {
      options: result.evaluated.map(row => ({
        key: row.option.id, label: labels.get(row.option.id) ?? row.option.id,
        amountMinor: row.option.cashMinor, feasible: row.reason === null,
        utility: row.score, reasons: row.reason ? [row.reason === 'stock' ? 'Confirm that the ingredients are available.' :
          row.reason === 'missing_inputs' ? 'Provide the time needed for this meal.' :
          row.reason === 'reserve' || row.reason === 'envelope' ? 'This option exceeds the spending limit.' : 'Review this option.'] : [],
      } satisfies ProofOption)),
      best: result.recommendation?.option.id ?? null,
      missingInputs: result.evaluated.some(row => row.reason === 'stock' || row.reason === 'missing_inputs'),
      assumptions: request.minutesAvailable === undefined ? ['No meal deadline was supplied.'] : [],
    };
  }
  const requestedHard = request.deadlineKind === 'hard';
  const deadline = request.deadlineMinute ?? options.find(row => finite(row.deadlineMinute, 0, 2880))?.deadlineMinute;
  const skipped = new Set<string>();
  const transport = options.flatMap(row => {
    const legs = Array.isArray(row.legs) && row.legs.length <= 12 ? row.legs.map(routeLeg) : [];
    const departure = finite(row.departureMinute, 0, 1440) ? row.departureMinute : undefined;
    const quoted = finite(row.minutes, 1, 360)
      ? row.minutes + (finite(row.delayMinutes, 0, 120) ? row.delayMinutes : 0) : undefined;
    const variance = legs.some(leg => leg &&
      (leg.type === 'wait' && (leg.headway > 0 || (leg.empirical?.length ?? 0) > 1) ||
        ('sd' in leg && (leg.sd > 0 || (leg.delayProbability ?? 0) > 0 && (leg.delayMean ?? 0) > 0)) ||
        ('logSd' in leg && leg.logSd > 0)));
    if ((!requestedHard || variance && deadline !== undefined && departure !== undefined) &&
      legs.length && legs.every((leg): leg is TransportLeg => leg !== null)) {
      return [{ id: row.key, departureMinute: departure ?? 0, fareMinor: row.amountMinor, legs }];
    }
    if (quoted !== undefined && (!requestedHard ||
      deadline !== undefined && departure !== undefined && finite(row.bufferMinutes, 1, 240))) {
      const buffer = requestedHard ? Number(row.bufferMinutes) : 0;
      return [{ id: row.key, departureMinute: departure ?? 0, fareMinor: row.amountMinor,
        legs: [{ type: 'ride' as const, mean: quoted + buffer, sd: 0 }] }];
    }
    skipped.add(row.key);
    return [];
  });
  const evaluation = evaluateTransport(transport, {
    deadlineMinute: Number(deadline ?? 1440), deadline: request.deadlineKind ?? 'flexible',
    seed: context.watermark, safeToSpendMinor: cashLimit, paths: 600,
  });
  return {
    options: [...evaluation.evaluated.map(row => ({
      key: row.option.id, label: labels.get(row.option.id) ?? row.option.id,
      amountMinor: row.option.fareMinor, feasible: row.feasible,
      utility: -Math.round(row.expectedCostMinor),
      reasons: row.feasible ? [`Typical travel time ${Math.round(row.arrival50 - row.option.departureMinute)} minutes.`]
        : ['This option exceeds the fare budget or deadline risk.'],
    } satisfies ProofOption)), ...options.filter(row => skipped.has(row.key)).map(row => ({
      key: row.key, label: row.label, amountMinor: row.amountMinor, feasible: false, utility: null,
      reasons: [requestedHard ? 'Provide a departure and delay evidence or an explicit travel buffer.' : 'Provide a travel duration.'],
    }))],
    best: evaluation.recommendation?.option.id ?? null,
    missingInputs: skipped.size>0,
    assumptions: [requestedHard
      ? 'Estimated delay distributions or explicit conservative buffers inform the deadline check.'
      : 'No hard arrival deadline was supplied.'],
  };
}

export function buildMoneyProof(request: MoneyDecisionRequest, context: MoneyEvaluationContext) {
  const base = {
    kind: request.kind, title: context.title, amountMinor: request.amountMinor, currency: 'INR',
    asOf: context.asOf, watermark: context.watermark, expiresAt: context.expiresAt, grade: context.grade,
    facts: context.facts, evidenceIds: [], chosenKey: null,
  };
  const noCost = [
    { key: 'wait', label: 'Wait', amountMinor: 0, feasible: true, reasons: [], utility: null },
    { key: 'skip', label: 'Skip', amountMinor: 0, feasible: true, reasons: [], utility: null },
  ];
  if (request.kind === 'meal' || request.kind === 'transport') {
    const result = alternatives(request, context);
    const sorted = [...result.options].sort((a, b) => Number(b.key === result.best) - Number(a.key === result.best));
    const incomplete = !validMinor(context.input.safeToSpendMinor) || !sorted.length || result.missingInputs;
    return {
      ...base, verdict: result.best ? 'buy' : incomplete ? 'needs_input' : 'blocked',
      strength: result.best ? 'advise' : 'block_in_lemma',
      summary: result.best ? `Choose ${sorted[0].label}.` : incomplete
        ? 'Record the price, timing and current available cash first.' : 'None of these options meets your current constraints.',
      options: [...sorted, ...noCost],
      rules: [{ label: 'At least one option meets the reserve and timing constraints', hard: true, passed: Boolean(result.best) }],
      assumptions: result.assumptions, questions: [],
    };
  }
  if (request.kind !== 'purchase') {
    return { ...base, verdict: 'needs_input', strength: 'inform', summary: 'Open Money to review evidence and compare the investment or subscription plan.',
      options: noCost, rules: [], assumptions: [], questions: [] };
  }
  const stock = context.stock;
  const minimum = stock?.minimum;
  const observed = request.usableCount;
  const prior = stock && (!finite(stock.shape, .001, 1e8) || !finite(stock.rate, .001, 1e8));
  const duplicate = minimum !== undefined && Number.isInteger(minimum) && minimum > 0
    ? observed !== undefined
      ? { minimum, probability: Number(observed >= minimum) }
      : stock && stock.grade !== 'stale' && Number.isInteger(stock.quantity) && stock.quantity >= 0
        ? { minimum, probability: countStockProbability({ units: stock.quantity, elapsedDays: stock.ageDays,
          shape: stock.shape ?? 2, rate: stock.rate ?? 2 / Math.max(.001, stock.dailyRate) }, minimum) }
        : undefined
    : undefined;
  const result = evaluatePurchase({ ...context.input, amountMinor: request.amountMinor, duplicate,
    replacement: request.replacement ?? context.input.replacement });
  const rules = result.premises.map(row => ({
    label: ({ safe_to_spend: 'Protected reserve and scheduled cash', envelope: 'Category allowance',
      owner_rule: 'Your spending rules', stock_at_least_minimum: 'Check whether you already have enough',
      waiting_days: 'Waiting rule' } as Record<string, string>)[row.key] ?? row.key,
    passed: row.passed ?? false,
    hard: row.key === 'safe_to_spend' || row.key === 'owner_rule' || row.key === 'envelope' && Boolean(context.input.envelopeHard),
  }));
  const hardBlock = rules.some(rule => rule.hard && !rule.passed);
  return {
    ...base, verdict: result.verdict === 'need_info' ? 'needs_input' : hardBlock ? 'blocked'
      : result.verdict === 'replacement' ? 'buy' : result.verdict,
    strength: result.strength, summary: result.reason, rules,
    options: [
      { key: 'buy', label: 'Buy', amountMinor: request.amountMinor,
        feasible: !hardBlock && result.verdict !== 'need_info', reasons: [], utility: null }, ...noCost,
    ],
    assumptions: [...(result.unless ? [result.unless.text] : []),
      ...(duplicate && observed === undefined && prior ? ['Stock estimate uses a starting assumption until more counts are recorded.'] : [])], questions: result.question ? [result.question] : [],
    waitDays: result.waitDays,
  };
}

