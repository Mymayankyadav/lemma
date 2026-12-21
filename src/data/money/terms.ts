import { addDays, dayNumber, moneyAdd } from '../../../supabase/functions/_shared/money/stats.ts';
import { datedEstimate, validRule, type EstimateInput, type ProductRule, type TermVersion } from '../../../supabase/functions/_shared/money/term-versions.ts';
import { authGeneration, onAccountChange } from '../authBoundary';
import { getDemoProfile } from '../mode';
import type { MoneyAccrualInputs } from './accrual-inputs';
import type { Account, MoneySnapshot } from './contract';
import { getMoneyOwnerSession } from './session';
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
  const first = covered ? data!.fromOn : asOf;
  const byDay = new Map<string, number>();
  if (covered) for (const row of source!.movements) byDay.set(row.on, moneyAdd(byDay.get(row.on) ?? 0, row.amountMinor));
  const days: EstimateInput['days'] = [];
  let closing = source?.openingMinor ?? 0;
  const observed = new Date(account.asOf);
  const observationOn = !Number.isNaN(observed.getTime()) ? new Intl.DateTimeFormat('sv-SE', {
    timeZone: snapshot.settings.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(observed) : null;
  const totalDays = dayNumber(asOf) - dayNumber(first) + 1;
  if (totalDays < 1 || totalDays > 5500 || !Number.isSafeInteger(totalDays)) throw RangeError('Unknown interval');
  for (let offset = 0; offset < totalDays; offset++) {
    const on = addDays(first, offset);
    if (covered) closing = moneyAdd(closing, byDay.get(on) ?? 0);
    if (source?.openedOn && on < source.openedOn) continue;
    const known = observationOn === on && ['confirmed', 'derived'].includes(account.grade);
    const principal = source?.terms;
    days.push({ on, closingMinor: covered ? closing : known ? account.balanceMinor : null,
      principalMinor: principal && principal.startedOn <= on && on <= principal.maturityOn ? principal.principalMinor :
        known && account.kind === 'fd' ? account.balanceMinor : null });
  }
  const credits = source?.posted.map(({ on, amountMinor }) => ({ on, amountMinor })) ??
    snapshot.entries.filter(row => row.accountId === account.id && row.status === 'posted' && row.kind === 'income' &&
      /\binterest\b/i.test(row.merchantText)).map(row => ({ on: row.valueOn, amountMinor: row.amountMinor }));
  return { accountId: account.id, asOf, closedOn, days, credits };
}

export function previewVersion(versions: TermVersion[], accountId: string, rule: ProductRule, asOf: string) {
  if (!validRule(rule) || rule.retrievedOn > asOf) throw RangeError('Check product and source dates');
  const prior = versions.filter(v => v.accountId === accountId);
  const latest = prior.at(-1);
  const proposed = { ...rule, replaces: prior.filter(v => (!rule.until || v.rule.from <= rule.until) &&
    (!v.rule.until || v.rule.until >= rule.from)).map(v => v.id) };
  if (latest && Object.entries(latest.rule).every(([key, value]) =>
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
