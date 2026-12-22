import { addDays, dayNumber, moneyAdd } from '../../../supabase/functions/_shared/money/stats.ts';
import { datedEstimate, termsOn, validRule, type EstimateInput, type ProductRule, type TermVersion } from '../../../supabase/functions/_shared/money/term-versions.ts';
import { authGeneration, onAccountChange } from '../authBoundary';
import { getDemoProfile } from '../mode';
import type { MoneyAccrualInputs } from './accrual-inputs';
import type { Account, MoneySnapshot } from './contract';
import { getMoneyOwnerSession } from './session';
import { snapshotRows } from './workspace-projections';
export { datedEstimate, validRule };
export type { EstimateInput, ProductRule, TermVersion };

export function productCandidates(accounts: Account[], phrase: string) {
  const tokens = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const words = new Set<string>(tokens(phrase).filter(token => !['a', 'an', 'i', 'have', 'my', 'account', 'bank'].includes(token)));
  return accounts.filter(account => !account.archived && ['bank', 'fd', 'rd'].includes(account.kind) &&
    words.size > 0 && tokens(account.label).some(token => words.has(token)));
}

export function ratePpm(text: string) {
  const match = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!match) throw RangeError('Enter a yearly percentage with up to four decimal places.');
  const result = Number(match[1]) * 10_000 + Number((match[2] ?? '').padEnd(4, '0'));
  if (result > 1_000_000) throw RangeError('Percentage out of range.');
  return result;
}

/** Do not project backwards from today's balance. Use complete reconciled
 * movements, or just a dated observation on the day it is known. */
export function estimateInput(account: Account, snapshot: MoneySnapshot, asOf: string, data?: MoneyAccrualInputs,
  closedOn: string | null = null): EstimateInput {
  const source = data?.accounts.find(row => row.id === account.id);
  const covered = !!(data && source && source.movementsComplete && data.asOfOn === asOf && source.grade !== 'missing' &&
    source.grade !== 'stale' && source.balanceMinor !== null &&
    source.movements.reduce((balance, row) => moneyAdd(balance, row.amountMinor), source.openingMinor) === source.balanceMinor);
  const deposit = account.kind === 'fd' || account.kind === 'rd';
  // A deposit is estimated from its first day. A day without a known principal is named, never left out in silence.
  const began = deposit ? [source?.openedOn, source?.terms?.startedOn].filter(on => on && on <= asOf).sort()[0] : null;
  const first = began ? [began, addDays(asOf, -5499)].sort()[1] : covered ? data!.fromOn : asOf;
  const byDay = new Map<string, number>();
  if (covered) for (const row of source!.movements) byDay.set(row.on, moneyAdd(byDay.get(row.on) ?? 0, row.amountMinor));
  const days: EstimateInput['days'] = [];
  let closing = covered ? source!.movements.filter(row => row.on < first).reduce((balance, row) => moneyAdd(balance, row.amountMinor), source!.openingMinor) : 0;
  const observed = new Date(account.asOf);
  const observationOn = !Number.isNaN(observed.getTime()) ? new Intl.DateTimeFormat('sv-SE', {
    timeZone: snapshot.settings.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(observed) : null;
  // Instalments add to a recurring deposit, so only its ledger knows the principal of a day.
  const recorded = account.kind === 'rd' ? null : source?.terms;
  // The ledger is sent from this day. Earlier movements and credits exist but are not known here.
  const sentFrom = source?.openedOn && source.openedOn < data!.fromOn ? data!.fromOn : '';
  const totalDays = dayNumber(asOf) - dayNumber(first) + 1;
  if (totalDays < 1 || totalDays > 5500 || !Number.isSafeInteger(totalDays)) throw RangeError('Unknown interval');
  for (let offset = 0; offset < totalDays; offset++) {
    const on = addDays(first, offset);
    if (covered) closing = moneyAdd(closing, byDay.get(on) ?? 0);
    const opened = !source?.openedOn || on >= source.openedOn;
    if (!opened && !deposit) continue;
    const known = observationOn === on && ['confirmed', 'derived'].includes(account.grade) && (!deposit || !!source);
    const ledger = covered && opened && on >= sentFrom ? closing : known ? account.balanceMinor : null;
    days.push({ on, closingMinor: ledger,
      principalMinor: recorded && recorded.startedOn <= on && on <= recorded.maturityOn ? on >= sentFrom ? recorded.principalMinor : null :
        deposit && (known || !recorded || on < recorded.startedOn) ? ledger : null });
  }
  const credits = (source?.credits ?? source?.posted)?.map(({ on, amountMinor }) => ({ on, amountMinor })) ??
    snapshot.entries.filter(row => row.accountId === account.id && row.status === 'posted' && row.kind === 'income' &&
      /\binterest\b/i.test(row.merchantText)).map(row => ({ on: row.valueOn, amountMinor: row.amountMinor }));
  // The ledger lists the first 100 interest credits, and every one while its movements are complete.
  const creditsComplete = snapshot.mode !== 'live' || (source ? source.posted.length < 100 || !!source.credits && source.movementsComplete
    : snapshot.entries.length < snapshotRows);
  return { accountId: account.id, asOf, closedOn, days, credits, creditsComplete };
}

const sourceName = (rule: ProductRule) => [rule.issuer, rule.product].map(name => name.trim().replace(/\s+/g, ' ').toLowerCase()).join('/');
const overlapping = (versions: TermVersion[], accountId: string, rule: ProductRule) => versions.filter(v => v.accountId === accountId &&
  (!rule.until || v.rule.from <= rule.until) && (!v.rule.until || v.rule.until >= rule.from));
/** Terms from another issuer or product that would still apply beside this rule. Only the owner can say whether it replaces them. */
export function otherSources(versions: TermVersion[], accountId: string, rule: ProductRule) {
  const prior = overlapping(versions, accountId, rule);
  const next: TermVersion = { id: '', accountId, revision: 0, approvedAt: '',
    rule: { ...rule, replaces: prior.filter(v => sourceName(v.rule) === sourceName(rule)).map(v => v.id) } };
  const changes = [rule.from, ...prior.flatMap(v => [v.rule.from, ...v.rule.until ? [addDays(v.rule.until, 1)] : []])]
    .filter(on => on >= rule.from && (!rule.until || on <= rule.until));
  return prior.filter(v => sourceName(v.rule) !== sourceName(rule) && changes.some(on => termsOn([...prior, next], on).includes(v)));
}
/** A renewal replaces its own source. Terms from another source stay beside it unless the owner says this one replaces them. */
export function previewVersion(versions: TermVersion[], accountId: string, rule: ProductRule, asOf: string, replaceOthers = false) {
  if (!validRule(rule) || rule.retrievedOn > asOf) throw RangeError('Check product and source dates');
  const latest = versions.filter(v => v.accountId === accountId).at(-1);
  const others = replaceOthers ? otherSources(versions, accountId, rule) : [];
  const proposed = { ...rule, replaces: overlapping(versions, accountId, rule)
    .filter(v => sourceName(v.rule) === sourceName(rule) || others.includes(v)).map(v => v.id) };
  if (latest && !others.length && Object.entries(latest.rule).every(([key, value]) =>
    key === 'replaces' || (key === 'slabs' ? latest.rule.slabs.length === rule.slabs.length &&
      latest.rule.slabs.every((s, i) => s.lowerMinor === rule.slabs[i].lowerMinor && s.ratePpm === rule.slabs[i].ratePpm)
      : value === rule[key as keyof ProductRule]))) throw Error('Already recorded');
  return { id: crypto.randomUUID(), accountId, revision: (latest?.revision ?? 0) + 1, approvedAt: '', rule: proposed };
}

// Local names and passages never go to the server. Drop them on account change.
const draftNames = new Map<string, string>();
const passages = new Map<string, string>();
onAccountChange(() => { draftNames.clear(); passages.clear(); });
export function draftName(key: string, value?: string) {
  if (value !== undefined) draftNames.set(key, value);
  return draftNames.get(key) ?? '';
}
export function termPassage(id: string, text?: string) {
  if (text) passages.set(id, text);
  return passages.get(id);
}
const demoKey = () => 'lemma.money.terms.' + getDemoProfile();
function checked(value: unknown): TermVersion[] {
  if (!Array.isArray(value) || !value.every(v => typeof v?.id === 'string' && typeof v?.accountId === 'string' &&
    Number.isSafeInteger(v?.revision) && validRule(v.rule))) throw Error('Check source');
  return value;
}
export async function readTerms(mode: MoneySnapshot['mode'], accountId?: string): Promise<TermVersion[]> {
  if (mode === 'demo') {
    const stored = checked(JSON.parse(sessionStorage.getItem(demoKey()) ?? '[]'));
    return stored.filter(v => !accountId || v.accountId === accountId);
  }
  const session = await getMoneyOwnerSession();
  const { data, error } = await session.client.rpc('money_terms_export', { p_account: accountId ?? null });
  session.assertCurrent();
  if (error) throw Error('Terms unavailable');
  return checked(data);
}
export async function approveVersion(mode: MoneySnapshot['mode'], next: TermVersion): Promise<TermVersion[]> {
  if (!validRule(next.rule)) throw Error('Check inputs');
  const generation = authGeneration();
  if (mode === 'demo') {
    const all = checked(JSON.parse(sessionStorage.getItem(demoKey()) ?? '[]'));
    const own = all.filter(v => v.accountId === next.accountId);
    if (own.some(v => v.id === next.id)) return own;
    if (next.revision !== own.length + 1) throw Error('Review newer terms');
    const version = { ...next, approvedAt: new Date().toISOString() };
    sessionStorage.setItem(demoKey(), JSON.stringify([...all, version]));
    return [...own, version];
  }
  const session = await getMoneyOwnerSession();
  if (generation !== authGeneration()) throw Error('Access removed');
  const { error } = await session.client.rpc('money_terms_approve', { p_account: next.accountId,
    p_id: next.id, p_previous: next.revision - 1, p_rule: next.rule });
  session.assertCurrent();
  if (error) throw Error('Not saved');
  return readTerms(mode, next.accountId);
}
