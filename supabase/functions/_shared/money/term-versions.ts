import { addDays, dayNumber, moneyAdd, moneyInt } from './stats.ts';

/** A rate is a fraction in parts per million. 3.65 percent is 36500 ppm. */
export type RateSlab = { lowerMinor: number; ratePpm: number };
export interface ProductRule {
  issuer: string;
  product: string;
  page: number;
  documentOn: string;
  retrievedOn: string;
  from: string;
  until: string | null;
  validThrough: string | null;
  eligibility: 'closing' | 'principal';
  method: 'whole' | 'marginal';
  cadence: 'monthly' | 'quarterly' | 'yearly' | 'maturity';
  dayCount: 'actual/365' | 'actual/366' | 'actual/actual';
  rounding: 'daily' | 'period';
  slabs: RateSlab[];
  replaces: string[];
}
export interface TermVersion {
  id: string;
  accountId: string;
  revision: number;
  approvedAt: string;
  rule: ProductRule;
}
export interface EstimateInput {
  accountId: string;
  asOf: string;
  closedOn: string | null;
  days: { on: string; closingMinor: number | null; principalMinor: number | null }[];
  credits: { on: string; amountMinor: number }[];
  /** False when some posted credits may be missing from the list. */
  creditsComplete?: boolean;
}
const validDate = (on: string) => Number.isFinite(dayNumber(on));
const validLabel = (label: string) => typeof label === 'string' && /^[\p{L}][\p{L}\p{N} .&()-]{0,79}$/u.test(label) && !/\d{5}/.test(label);
export function validRule(rule: ProductRule) {
  return validLabel(rule.issuer) && validLabel(rule.product) && Number.isInteger(rule.page) && rule.page > 0 && rule.page <= 9999 &&
    validDate(rule.documentOn) && validDate(rule.retrievedOn) && rule.retrievedOn >= rule.documentOn && validDate(rule.from) &&
    (rule.until === null || validDate(rule.until) && rule.until >= rule.from) &&
    (rule.validThrough === null || validDate(rule.validThrough) && rule.validThrough >= rule.retrievedOn) &&
    ['closing', 'principal'].includes(rule.eligibility) && ['whole', 'marginal'].includes(rule.method) &&
    ['monthly', 'quarterly', 'yearly', 'maturity'].includes(rule.cadence) &&
    ['actual/365', 'actual/366', 'actual/actual'].includes(rule.dayCount) && ['daily', 'period'].includes(rule.rounding) &&
    Array.isArray(rule.replaces) && rule.replaces.length <= 150 && rule.replaces.every(id => typeof id === 'string') &&
    Array.isArray(rule.slabs) && rule.slabs.length > 0 && rule.slabs.length <= 20 &&
    rule.slabs.every((s, i) => moneyInt(s.lowerMinor) && (i === 0 ? s.lowerMinor === 0 : s.lowerMinor > rule.slabs[i - 1].lowerMinor)
      && moneyInt(s.ratePpm) && s.ratePpm >= 0 && s.ratePpm <= 1_000_000);
}

const precision = 1_000_000n * 365n * 366n;
// Fixed integer precision for the two possible year lengths. Like moneyRound,
// halve ties toward the even paise, including at exact tier boundaries.
function rounded(units: bigint) {
  const q = units / precision, remainder = (units % precision) * 2n;
  const amount = Number(q + (remainder > precision || remainder === precision && q % 2n === 1n ? 1n : 0n));
  if (!moneyInt(amount)) throw RangeError('Estimate out of range');
  return amount;
}
function dailyUnits(rule: ProductRule, on: string, balance: number) {
  const basis = rule.dayCount === 'actual/365' ? 365 : rule.dayCount === 'actual/366' ? 366 :
    validDate(on.slice(0, 4) + '-02-29') ? 366 : 365;
  const eligible = Math.max(0, balance);
  let annual = 0n;
  for (const [i, slab] of rule.slabs.entries()) {
    if (eligible < slab.lowerMinor) break;
    if (rule.method === 'whole') annual = BigInt(eligible) * BigInt(slab.ratePpm);
    else annual += BigInt(Math.min(eligible, rule.slabs[i + 1]?.lowerMinor ?? eligible) - slab.lowerMinor) * BigInt(slab.ratePpm);
  }
  return annual * (basis === 365 ? 366n : 365n);
}
/** The versions in force on a day, once each replacement is applied. */
export function termsOn(versions: readonly TermVersion[], on: string) {
  const active = versions.filter(v => v.rule.from <= on && (!v.rule.until || on <= v.rule.until));
  const replaced = new Set(active.flatMap(v => v.rule.replaces));
  return active.filter(v => !replaced.has(v.id));
}
export function datedEstimate(input: EstimateInput, history: readonly TermVersion[]) {
  if (!validDate(input.asOf) || (input.closedOn !== null && !validDate(input.closedOn)) || input.days.length > 5500 ||
      input.days.some((day, index) => !validDate(day.on) || day.on > input.asOf ||
        index > 0 && day.on !== addDays(input.days[index - 1].on, 1))) throw RangeError('Expected consecutive civil days');
  const versions = history.filter(v => v.accountId === input.accountId).sort((a, b) => a.revision - b.revision);
  const retrieved = versions.filter(v => v.rule.retrievedOn <= input.asOf);
  const seen = new Set<string>();
  for (const { id, rule } of versions) {
    if (seen.has(id) || !validRule(rule) || rule.replaces.some(prior => !seen.has(prior))) throw RangeError('Invalid term version');
    seen.add(id);
  }
  const skipped: { from: string; until: string; reason: 'missing' | 'stale' | 'conflict' | 'balance' }[] = [];
  const rows: { on: string; version: string; balanceMinor: number; dailyMinor: number }[] = [];
  const periods = new Map<string, bigint>();
  let accrued = 0;
  function skip(on: string, reason: typeof skipped[number]['reason']) {
    const last = skipped.at(-1);
    if (last?.reason === reason && addDays(last.until, 1) === on) last.until = on;
    else skipped.push({ from: on, until: on, reason });
  }
  for (const { on, closingMinor, principalMinor } of input.days) {
    if (input.closedOn && on >= input.closedOn) break;
    const matching = termsOn(retrieved, on);
    if (!matching.length) { skip(on, 'missing'); continue; }
    if (matching.length > 1) { skip(on, 'conflict'); continue; }
    const { id, rule } = matching[0];
    if (rule.validThrough && rule.validThrough < input.asOf) { skip(on, 'stale'); continue; }
    const balance = rule.eligibility === 'closing' ? closingMinor : principalMinor;
    if (balance === null || !moneyInt(balance)) { skip(on, 'balance'); continue; }
    const units = dailyUnits(rule, on, balance), dailyMinor = rounded(units);
    rows.push({ on, version: id, balanceMinor: balance, dailyMinor });
    if (rule.rounding === 'daily') accrued = moneyAdd(accrued, dailyMinor);
    else {
      const period = rule.cadence === 'monthly' ? on.slice(0, 7) : rule.cadence === 'quarterly' ?
        on.slice(0, 4) + '-Q' + Math.ceil(Number(on.slice(5, 7)) / 3) : rule.cadence === 'yearly' ? on.slice(0, 4) : 'maturity';
      periods.set(period, (periods.get(period) ?? 0n) + units);
    }
  }
  for (const units of periods.values()) accrued = moneyAdd(accrued, rounded(units));
  const suspended = skipped.some(entry => entry.reason === 'conflict' || entry.reason === 'stale');
  const estimatedMinor = suspended || !rows.length ? null : accrued;
  const credits = input.credits.filter(row => validDate(row.on) && row.on >= (input.days[0]?.on ?? input.asOf) &&
    row.on <= input.asOf && moneyInt(row.amountMinor));
  // Every posted credit stays listed. Only one on a covered day pays for this estimate.
  // The closure day earns nothing, but its credit pays for the days before it.
  const covered = new Set(rows.map(row => row.on));
  if (input.closedOn && termsOn(retrieved, input.closedOn).length === 1) covered.add(input.closedOn);
  const creditedMinor = credits.filter(row => covered.has(row.on)).reduce((sum, row) => moneyAdd(sum, row.amountMinor), 0);
  return { inputs: structuredClone(input), rows, skipped, credits, creditedMinor, estimatedMinor,
    outstandingMinor: estimatedMinor === null || input.creditsComplete === false ? null : Math.max(0, moneyAdd(estimatedMinor, -creditedMinor)),
    checkCredits: creditedMinor > (estimatedMinor ?? 0), versions: [...new Set(rows.map(row => row.version))] };
}
