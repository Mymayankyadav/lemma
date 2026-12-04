import { evaluatePurchase, type PurchaseInput } from './decisions.ts';
import { evaluateMeals, evaluateTransport, preferencePrior, validPreferenceOrder, type MealOption, type TransportLeg } from './options.ts';
import { countStockProbability } from './supplies.ts';
import { learnTransportLegs, summarizeRouteArrivalCalibration, type RouteArrivalCalibration } from './transport-learning.ts';

type Data = Record<string, unknown>;
export type MoneyProofOptionInput = { key: string; label: string; amountMinor: number } & Data;
export type MoneyDecisionRequest = { kind: 'purchase' | 'meal' | 'transport' | 'investment' | 'debt_vs_invest' | 'subscription'; title: string; amountMinor: number; options?: MoneyProofOptionInput[];
  neededOn?: string; usableCount?: number; replacement?: boolean; minutesAvailable?: number; deadlineMinute?: number; deadlineKind?: 'hard' | 'soft' | 'flexible' };
export type MoneyProofGrade = 'confirmed' | 'derived' | 'alert' | 'reported' | 'estimated' | 'stale' | 'missing';
export type MoneyProofFact = { label: string; fact: { value: number | null; unit: string; grade: MoneyProofGrade;
  asOf: string; basis: string[]; note?: string; range?: { p05: number; p50: number; p95: number } } };
export type MoneyEvaluationContext = {
  input: PurchaseInput; title: string; facts: MoneyProofFact[]; grade: MoneyProofGrade;
  asOf: string; watermark: string; expiresAt: string; hardSpendMinor?: number | null;
  preference?: { weights: number[]; precision: number[]; observations: number; statedOrder?: number[] } | null;
  savedOptions?: MoneyProofOptionInput[] | null;
  optionPolicy?: { deliveryBlocked?: boolean; risk?: number; penaltyMinor?: number; timeValueMinor?: number } | null;
  stock: {
    quantity: number | null; ageDays: number; dailyRate: number; minimum: number; grade: string;
    shape?: number; rate?: number;
  } | null;
};
type TravelProof = {
  departureMinute: number; arrival05: number; arrival50: number; arrival95: number;
  deadlineMinute: number | null; probabilityLate: number | null; basis: 'modelled' | 'quote' | 'buffer'; earlierStartMinute?: number;
  presetVersion?: number; legKinds?: TransportLeg['type'][]; arrivalCalibration?: RouteArrivalCalibration;
};
type ProofOption = { key: string; label: string; amountMinor: number; feasible: boolean; reasons: string[]; utility: number | null;
  learningVector?: number[]; travel?: TravelProof };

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

function preferenceChoice(options: ProofOption[], fallback: string | null, context: MoneyEvaluationContext) {
  const model = context.preference;
  if (!model) return fallback;
  const stated = validPreferenceOrder(model.statedOrder) && model.statedOrder.length ? model.statedOrder : undefined;
  const weights = model.observations > 0 && Array.isArray(model.weights) && model.weights.length === 4 && model.weights.every(Number.isFinite)
    ? model.weights : stated ? preferencePrior(4, stated).weights : undefined;
  if (!weights) return fallback;
  const eligible = options.flatMap(option => {
    const vector = option.learningVector;
    if (!option.feasible || !vector || vector.length !== 4) return [];
    const score = vector.reduce((value, term, index) => value + term * weights[index], 0);
    return Number.isFinite(score) ? [{ key: option.key, score }] : [];
  });
  return eligible.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))[0]?.key ?? fallback;
}

function alternatives(request: MoneyDecisionRequest, context: MoneyEvaluationContext) {
  const saved = context.savedOptions ?? [];
  const savedIds = new Set(saved.map(row => row.key));
  const options = [...saved, ...(request.options ?? []).filter(row => !savedIds.has(row.key) && !['wait', 'skip', 'dismiss'].includes(row.key.toLowerCase()))];
  const safe = context.input.safeToSpendMinor;
  const hardLimit = context.input.envelopeHard ? context.input.envelopeRemainingMinor : undefined;
  const cashLimit = !validMinor(safe) || context.input.blocked ? -1
    : Math.min(safe, hardLimit ?? safe, context.hardSpendMinor ?? safe);
  const labels = new Map(options.map(row => [row.key, row.label]));
  if (request.kind === 'meal') {
    const meals = options.map((row): MealOption => ({
      id: row.key,
      type: row.type === 'cook' || row.type === 'nearby' || row.type === 'delivery' ? row.type
        : row.key === 'cook' || row.key === 'nearby' ? row.key : 'delivery',
      cashMinor: row.amountMinor,
      costPerMealMinor: validMinor(row.costPerMealMinor) ? row.costPerMealMinor : row.amountMinor,
      minutes: finite(row.minutes, 0, 360) ? row.minutes : Number.NaN,
      stockProbability: savedIds.has(row.key) && finite(row.stockProbability, 0, 1) ? row.stockProbability : row.stockConfirmed === true ? 1 : undefined,
      topUps: savedIds.has(row.key) && finite(row.topUps, 0, 12) ? row.topUps : undefined,
      wasteAvoidedMinor: validMinor(row.wasteAvoidedMinor) ? row.wasteAvoidedMinor : undefined,
      preferenceFit: finite(row.preferenceFit, -1, 1) ? row.preferenceFit : undefined,
    })).map(option => ({ ...option, blocked: option.type === 'delivery' && context.optionPolicy?.deliveryBlocked === true }));
    const result = evaluateMeals(meals, { safeToSpendMinor: cashLimit, minutesAvailable: request.minutesAvailable ?? Infinity });
    const evaluated = result.evaluated.map(row => ({
        key: row.option.id, label: labels.get(row.option.id) ?? row.option.id,
        amountMinor: row.option.cashMinor, feasible: row.reason === null,
        utility: row.score, reasons: row.reason ? [row.reason === 'stock' ? 'Confirm that the ingredients are available.' :
          row.reason === 'missing_inputs' ? 'Provide the time needed for this meal.' :
          row.reason === 'policy' ? 'Your delivery hours block this option now.' :
          row.reason === 'time' ? 'This option takes longer than you have.' :
          row.reason === 'reserve' || row.reason === 'envelope' ? 'This option exceeds the spending limit.' : 'Review this option.'] : [],
        ...(!row.reason ? { learningVector: [-row.option.cashMinor / 10000, -row.option.minutes / 30,
          (row.option.wasteAvoidedMinor ?? 0) / 10000, row.option.preferenceFit ?? 0] } : {}),
      } satisfies ProofOption));
    const best = preferenceChoice(evaluated, result.recommendation?.option.id ?? null, context);
    const bestType = meals.find(row => row.id === best)?.type;
    const backup = evaluated.filter(row => row.feasible && meals.find(option => option.id === row.key)?.type !== bestType)
      .sort((a, b) => (b.utility ?? -Infinity) - (a.utility ?? -Infinity) || a.key.localeCompare(b.key))[0]?.label;
    return {
      options: evaluated,
      best, backup,
      missingInputs: result.evaluated.some(row => row.reason === 'stock' || row.reason === 'missing_inputs'),
      assumptions: request.minutesAvailable === undefined ? ['No meal deadline was supplied.'] : [],
    };
  }
  const requestedHard = request.deadlineKind === 'hard';
  const suppliedDeadline = request.deadlineMinute ?? options.find(row => finite(row.deadlineMinute, 0, 2880))?.deadlineMinute;
  const deadline = finite(suppliedDeadline, 0, 2880) ? suppliedDeadline : null;
  const skipped = new Set<string>();
  const basis = new Map<string, TravelProof['basis']>();
  const presets = new Map<string, { presetVersion: number; legKinds: TransportLeg['type'][]; learnedCount: number;
    arrivalCalibration: RouteArrivalCalibration | null }>();
  const transport = options.flatMap(row => {
    const rawLegs = Array.isArray(row.legs) && row.legs.length <= 12 ? row.legs.map(routeLeg) : [];
    const template = rawLegs.every((leg): leg is TransportLeg => leg !== null) ? rawLegs : [];
    const preset = savedIds.has(row.key) && validMinor(row.presetVersion) && row.presetVersion > 0
      ? { presetVersion: row.presetVersion, legKinds: template.map(leg => leg.type), learnedCount: 0,
        arrivalCalibration: summarizeRouteArrivalCalibration(row.routeSamples) } : null;
    if (preset) presets.set(row.key, preset);
    const fitted = learnTransportLegs(template, preset ? row.routeSamples : undefined);
    const { legs } = fitted;
    const departure = finite(row.departureMinute, 0, 1440) ? row.departureMinute : undefined;
    const quoted = finite(row.minutes, 1, 360)
      ? row.minutes + (finite(row.delayMinutes, 0, 120) ? row.delayMinutes : 0) : undefined;
    const variance = legs.some(leg =>
      (leg.type === 'wait' && (leg.empirical?.length ? new Set(leg.empirical).size > 1 : leg.headway > 0) ||
        ('sd' in leg && (leg.sd > 0 || (leg.delayProbability ?? 0) > 0 && (leg.delayMean ?? 0) > 0)) ||
        ('logSd' in leg && leg.logSd > 0)));
    if ((!requestedHard || variance && deadline !== null && departure !== undefined) && legs.length) {
      basis.set(row.key, variance ? 'modelled' : 'quote');
      if (preset) preset.learnedCount = fitted.learnedCount;
      return [{ id: row.key, departureMinute: departure ?? 0, fareMinor: row.amountMinor, legs }];
    }
    if (quoted !== undefined && (!requestedHard ||
      deadline !== null && departure !== undefined && finite(row.bufferMinutes, 1, 240))) {
      const buffer = requestedHard ? Number(row.bufferMinutes) : 0;
      basis.set(row.key, buffer ? 'buffer' : 'quote');
      return [{ id: row.key, departureMinute: departure ?? 0, fareMinor: row.amountMinor,
        legs: [{ type: 'ride' as const, mean: quoted + buffer, sd: 0 }] }];
    }
    skipped.add(row.key);
    return [];
  });
  const evaluation = evaluateTransport(transport, {
    deadlineMinute: deadline ?? 1440, deadline: deadline === null ? 'flexible' : request.deadlineKind ?? 'flexible',
    risk: context.optionPolicy?.risk, penaltyMinor: context.optionPolicy?.penaltyMinor, timeValueMinor: context.optionPolicy?.timeValueMinor,
    seed: context.watermark, safeToSpendMinor: cashLimit, paths: 600,
  });
  const dominated = new Set(evaluation.evaluated.filter(row => row.dominated).map(row => row.option.id));
  const evaluated = [...evaluation.evaluated.map(row => {
    const source = basis.get(row.option.id) ?? 'quote';
    const preset = presets.get(row.option.id);
    const expectedCost = Math.round(row.expectedCostMinor);
    const earlier = evaluation.earlierDeparture?.routeId === row.option.id ? evaluation.earlierDeparture.leaveByMinute : undefined;
    const travel: TravelProof = { departureMinute: row.option.departureMinute, arrival05: row.arrival05, arrival50: row.arrival50,
      arrival95: row.arrival95, deadlineMinute: deadline, probabilityLate: source === 'modelled' && deadline !== null ? row.probabilityLate : null, basis: source,
      ...(preset ? { presetVersion: preset.presetVersion, legKinds: preset.legKinds } : {}),
      ...(preset?.arrivalCalibration ? { arrivalCalibration: preset.arrivalCalibration } : {}),
      ...(earlier !== undefined && earlier >= 0 && earlier < row.option.departureMinute ? { earlierStartMinute: earlier } : {}) };
    return {
      key: row.option.id, label: labels.get(row.option.id) ?? row.option.id,
      amountMinor: row.option.fareMinor, feasible: row.feasible, travel,
      utility: Number.isSafeInteger(expectedCost) ? -expectedCost : null,
      reasons: row.feasible ? [`${source === 'buffer' ? 'Travel time with buffer' : 'Typical travel time'} ${Math.round(row.arrival50 - row.option.departureMinute)} minutes.`,
        ...(preset?.learnedCount ? [`Measured trips inform ${preset.learnedCount} ${preset.learnedCount === 1 ? 'leg' : 'legs'}.`] : []),
        ...(row.dominated ? ['Another route costs no more and has equal or earlier arrival times.'] : [])]
        : ['This option exceeds the fare budget or deadline risk.'],
      ...(row.feasible ? { learningVector: [-row.option.fareMinor / 10000,
        -(row.arrival50 - row.option.departureMinute) / 60, deadline === null ? 0 : -row.probabilityLate,
        deadline === null ? 0 : -row.expectedMinutesLate / 30] } : {}),
    } satisfies ProofOption;
  }), ...options.filter(row => skipped.has(row.key)).map(row => ({
      key: row.key, label: row.label, amountMinor: row.amountMinor, feasible: false, utility: null,
      reasons: [requestedHard ? 'Provide a departure and delay evidence or an explicit travel buffer.' : 'Provide a travel duration.'],
    }))];
  return {
    options: evaluated, backup: undefined,
    best: preferenceChoice(evaluated.filter(row => !dominated.has(row.key)), evaluation.recommendation?.option.id ?? null, context),
    missingInputs: skipped.size>0,
    assumptions: [requestedHard
      ? 'Estimated delay distributions or explicit conservative buffers inform the deadline check.'
      : 'No hard arrival deadline was supplied.'],
  };
}

function financialOptions(request: MoneyDecisionRequest, context: MoneyEvaluationContext) {
  const safe = context.input.safeToSpendMinor;
  const limit = !validMinor(safe) || context.input.blocked ? -1
    : Math.min(safe, context.hardSpendMinor ?? safe, context.input.envelopeHard ? context.input.envelopeRemainingMinor ?? -1 : safe);
  let incomplete = false;
  const options = (request.options ?? []).filter(row => !['wait', 'skip', 'dismiss'].includes(row.key.toLowerCase())).map(row => {
    const kind = request.kind;
    const fee = row.feeMinor === undefined ? 0 : row.feeMinor;
    const cashRequired = typeof fee === 'number' && validMinor(fee) ? row.amountMinor + fee : Infinity;
    const reservesPass = Number.isSafeInteger(cashRequired) && cashRequired <= limit;
    let utility: number | null = null;
    let reason = '';
    if (kind === 'debt_vs_invest') {
      const prepayment = row.action === 'prepay_loan' || row.action === 'reduce_debt';
      const annualRate = prepayment ? row.annualCostFraction : row.expectedAfterTaxReturnFraction;
      if (finite(annualRate, -1, 2) && typeof fee === 'number') {
        utility = Math.round(row.amountMinor * annualRate - fee);
        reason = prepayment ? 'Uses the reported interest avoided.' : 'Uses the reported after-tax return estimate.';
      }
    } else if (kind === 'subscription') {
      if (row.action === 'cancel' || row.action === 'pause') utility = -cashRequired;
      else if (validMinor(row.expectedPeriodValueMinor)) utility = row.expectedPeriodValueMinor - cashRequired;
      if (utility !== null) reason = 'Compares reported use value with the next payment and exit costs.';
    } else {
      const action = row.action;
      const supported = ['deploy', 'sip_change', 'redeem', 'switch', 'rebalance', 'prepay_loan', 'top_up_emergency'];
      if (typeof action === 'string' && supported.includes(action)) {
        utility = validMinor(row.expectedGoalGapReductionMinor) ? row.expectedGoalGapReductionMinor - cashRequired : -cashRequired;
        reason = 'Compares the reported cash requirement and goal contribution.';
      }
    }
    if (utility !== null && !Number.isSafeInteger(utility)) utility = null;
    if (utility === null) incomplete = true;
    return { key: row.key, label: row.label, amountMinor: row.amountMinor, utility,
      feasible: reservesPass && utility !== null,
      reasons: !reservesPass ? ['The full cost would breach the protected budget or a hard rule.']
        : utility === null ? ['Provide the assumptions needed to compare this option.'] : [reason] };
  });
  const ranked = [...options].sort((a, b) => Number(b.feasible) - Number(a.feasible) ||
    (b.utility ?? -Infinity) - (a.utility ?? -Infinity) || a.key.localeCompare(b.key));
  return {
    options: ranked, best: ranked.find(row => row.feasible) ?? null,
    missing: incomplete || !ranked.length || !validMinor(safe),
    assumption: request.kind === 'debt_vs_invest'
      ? 'Reported investment returns are uncertain. Compare the resulting range with the interest avoided.'
      : 'Comparison uses the terms and costs you supplied.',
  };
}

export function buildMoneyProof(request: MoneyDecisionRequest, context: MoneyEvaluationContext) {
  const savedFacts = (context.savedOptions ?? []).flatMap(option => {
    if (typeof option.priceAsOf !== 'string' || (option.type === 'cook' && (!finite(option.stockProbability, .8, 1) || Number(option.topUps) > 2))) return [];
    return [{ label: option.label, fact: { value: option.amountMinor, unit: 'INR_minor',
      grade: option.type === 'cook' ? 'estimated' as const : 'reported' as const, asOf: option.priceAsOf,
      basis: [option.key], note: option.type === 'cook' ? 'Cash needed now, including recorded top-up costs.' : 'Last price you recorded.' } }];
  });
  const base = {
    kind: request.kind, title: context.title, amountMinor: request.amountMinor, currency: 'INR',
    asOf: context.asOf, watermark: context.watermark, expiresAt: context.expiresAt, grade: context.grade,
    facts: [...context.facts, ...savedFacts], evidenceIds: [], chosenKey: null,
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
      ...(request.kind === 'transport' && request.neededOn ? { neededOn: request.neededOn } : {}),
      summary: result.best ? `Choose ${sorted[0].label}.${result.backup ? ` Backup: ${result.backup}.` : ''}` : incomplete
        ? 'Record the price, timing and current available cash first.' : 'None of these options meets your current constraints.',
      options: [...sorted, ...noCost],
      rules: [{ label: 'At least one option meets the reserve and timing constraints', hard: true, passed: Boolean(result.best) }],
      assumptions: result.assumptions, questions: [],
    };
  }
  if (request.kind !== 'purchase') {
    const result = financialOptions(request, context);
    return { ...base, verdict: result.best ? 'buy' : result.missing ? 'needs_input' : 'blocked',
      strength: result.best ? 'advise' : 'inform',
      summary: result.best ? `Review ${result.best.label} against the reported assumptions.`
        : result.missing ? 'Add the option costs and terms before comparing.' : 'The options exceed the protected budget or a hard rule.',
      options: [...result.options, ...noCost],
      rules: [{ label: 'At least one option fits the protected budget and has enough evidence',
        hard: true, passed: Boolean(result.best) }], assumptions: [result.assumption], questions: [] };
  }
  const stock = context.stock;
  const minimum = stock?.minimum;
  const observed = request.usableCount;
  const prior = stock && (!finite(stock.shape, .001, 1e8) || !finite(stock.rate, .001, 1e8));
  const duplicate = minimum !== undefined && Number.isInteger(minimum) && minimum > 0
    ? observed !== undefined
      ? { minimum, probability: Number(observed >= minimum) }
      : stock && stock.grade !== 'stale' && stock.quantity !== null && Number.isInteger(stock.quantity) && stock.quantity >= 0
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

