import { LemmaError } from '../api';
import { authGeneration, authOwner, onAccountChange } from '../authBoundary';
import { getDemoProfile, getMode } from '../mode';
import type { Account, Entry, EntryPage, Fact, MoneyApi, MoneyCommand, MoneySnapshot, MoneyTodayCard } from './contract';
import { createDemoMoneyApi, entriesPage } from './demo';
import { emptyMoneySnapshot } from './persona';
import { minor, moneyFact } from './value';

type Row = Record<string, unknown>;
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
function camel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camel);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['__proto__', 'constructor', 'prototype'].includes(key))
    .map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), camel(item)]));
}
function fact(value: unknown, fallback: Fact): Fact {
  if (value === undefined || value === null) return fallback;
  const row = record(value);
  if (typeof value === 'number' || typeof value === 'string') return moneyFact(minor(value), fallback.asOf, fallback.grade);
  if (row.value === undefined) return fallback;
  const grade = ['confirmed', 'derived', 'alert', 'reported', 'estimated', 'stale', 'missing'].includes(String(row.grade)) ? row.grade as Fact['grade'] : fallback.grade;
  return { value: row.value === null ? null : minor(row.value), unit: 'INR_minor', grade: row.value === null ? 'missing' : grade, asOf: String(row.asOf ?? fallback.asOf),
    basis: Array.isArray(row.basis) ? row.basis.filter((x): x is string => typeof x === 'string') : [],
    ...(typeof row.note === 'string' ? { note: row.note } : {}),
    ...(row.range ? { range: { p05: minor(record(row.range).p05), p50: minor(record(row.range).p50), p95: minor(record(row.range).p95) } } : {}),
  };
}
function accountRow(value: unknown, asOf: string): Account {
  const row = record(camel(value));
  const kinds: Record<string, Account['kind']> = { savings: 'bank', current: 'bank', bank: 'bank', demat: 'investment', mutual_fund: 'investment', credit_card: 'credit_card', cash: 'cash', upi_lite: 'upi_lite', wallet: 'wallet', loan: 'loan', investment: 'investment' };
  const balance = record(row.balance), rawBalance = row.balanceMinor ?? row.ledgerMinor ?? balance.value ?? balance.ledgerMinor ?? 0;
  return { id: String(row.id), version: Number(row.version ?? 1), label: String(row.label ?? row.labelText ?? 'Account'), kind: kinds[String(row.kind)] ?? 'bank',
    mask: row.mask ? String(row.mask) : row.maskText ? String(row.maskText) : null, currency: 'INR', balanceMinor: minor(rawBalance),
    availableMinor: row.availableMinor === null ? null : minor(row.availableMinor ?? rawBalance), includeInAvailable: row.includeInAvailable !== false,
    liquidity: ['locked', 'illiquid'].includes(String(row.liquidity)) ? 'locked' : ['delayed', 'near_liquid'].includes(String(row.liquidity)) ? 'delayed' : 'instant',
    grade: ['confirmed', 'derived', 'alert', 'reported', 'estimated', 'stale', 'missing'].includes(String(row.grade)) ? row.grade as Account['grade'] : fact(row.balance, moneyFact(0, asOf, 'reported')).grade,
    asOf: String(row.asOf ?? asOf), coverage: String(row.coverage ?? row.coverageMode ?? 'Your entries'),
    archived: row.archived === true || row.status === 'archived', statementDay: row.statementDay ? Number(row.statementDay) : null, dueDay: row.dueDay ? Number(row.dueDay) : null };
}
function entryRow(value: unknown): Entry {
  const row = record(camel(value));
  const postings = Array.isArray(row.postings) ? row.postings.map(value => { const post = record(value); return { id: String(post.id), entryId: String(row.id), accountId: post.accountId ? String(post.accountId) : null,
    bucket: post.bucket ? String(post.bucket) : null, amountMinor: minor(post.amountMinor ?? 0), currency: 'INR' as const }; }) : [];
  const real = postings.find(post => post.accountId);
  return { ...row, id: String(row.id), version: Number(row.version ?? 1), accountId: String(row.accountId ?? real?.accountId ?? ''),
    valueOn: String(row.valueOn ?? row.occurredOn), amountMinor: minor(row.amountMinor ?? real?.amountMinor ?? 0), currency: 'INR',
    kind: (row.kind === 'purchase' ? 'expense' : row.kind ?? 'expense') as Entry['kind'], status: (row.status === 'pending' ? 'draft' : row.status ?? 'posted') as Entry['status'], categoryId: row.categoryId ? String(row.categoryId) : null,
    merchantText: String(row.merchantText ?? row.counterpartyText ?? ''), noteText: String(row.noteText ?? ''), grade: (row.grade ?? 'reported') as Entry['grade'],
    createdAt: String(row.createdAt), reversesEntryId: row.reversesEntryId ? String(row.reversesEntryId) : null, postings,
    splits: Array.isArray(row.splits) ? row.splits.map(value => { const split = record(value); return { categoryId: String(split.categoryId), amountMinor: minor(split.amountMinor) }; }) : [] };
}
/** Normalize exact paise at the wire boundary, never silently round unsafe database bigints. */
export function normalizeMoneySnapshot(value: unknown): MoneySnapshot {
  const row = record(camel(value));
  const asOf = String(row.asOf ?? new Date().toISOString()), base = emptyMoneySnapshot('live', asOf);
  const arrays = ['categories', 'evidence', 'obligations', 'series', 'envelopes', 'policies', 'reservations', 'wishlist', 'supplies', 'shoppingList', 'holdings', 'goals', 'decisions', 'proposals', 'connections', 'payees', 'imports', 'notices'] as const;
  const result = { ...base, asOf, watermark: String(row.watermark ?? asOf), settings: { ...base.settings, ...record(row.settings) } };
  for (const key of arrays) if (Array.isArray(row[key])) Object.assign(result, { [key]: row[key] });
  if (row.investTargets && typeof row.investTargets === 'object') Object.assign(result, { investTargets: row.investTargets });
  result.accounts = Array.isArray(row.accounts) ? row.accounts.map(value => accountRow(value, asOf)) : [];
  result.entries = Array.isArray(row.entries) ? row.entries.map(entryRow) : [];
  result.availableNow = fact(row.availableNow ?? row.availableNowMinor, base.availableNow);
  result.investmentValue = fact(row.investmentValue ?? row.investmentsMinor, base.investmentValue);
  result.safeToSpend = row.safeToSpend ? fact(row.safeToSpend, moneyFact(0, asOf, 'estimated')) : null;
  result.forecast = row.forecast && typeof row.forecast === 'object' ? row.forecast as MoneySnapshot['forecast'] : null;
  result.settings.reserveMinor = minor(result.settings.reserveMinor);
  // Missing privacy settings remain masked, including old or incomplete server snapshots.
  result.settings.blurAmounts = record(row.settings).blurAmounts !== false;
  for (const key of ['committed', 'netWorth', 'lockedValue', 'todayAllowance'] as const) if (row[key]) result[key] = fact(row[key], moneyFact(0, asOf));
  for (const collection of [result.obligations, result.envelopes, result.reservations, result.wishlist, result.holdings, result.goals]) {
    for (const item of collection) for (const [key, value] of Object.entries(item)) if (key.endsWith('Minor') && value !== null) Object.assign(item, { [key]: minor(value, key) });
  }
  return result;
}
export function normalizeMoneyTodayCard(value: unknown): MoneyTodayCard | undefined {
  if (!value) return undefined;
  const row = record(camel(value)), asOf = String(row.asOf ?? new Date().toISOString());
  const urgent = record(row.urgent);
  return { asOf, availableNow: fact(row.availableNow ?? row.availableNowMinor, moneyFact(0, asOf, 'missing')),
    safeToSpend: row.safeToSpend ? fact(row.safeToSpend, moneyFact(0, asOf, 'estimated')) : null,
    hidden: row.hidden === true, blurAmounts: row.blurAmounts !== false,
    urgent: row.urgent ? { label: String(urgent.label ?? ''), dueOn: String(urgent.dueOn ?? ''), amountMinor: minor(urgent.amountMinor ?? 0), href: '/money/bills' } : null,
    ...(row.todayAllowance ? { todayAllowance: fact(row.todayAllowance, moneyFact(0, asOf, 'estimated')) } : {}),
    ...(typeof row.horizonOn === 'string' ? { horizonOn: row.horizonOn } : {}),
  };
}

async function rpc(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const generation = authGeneration();
  const db = (await import('../live/client')).liveClient();
  const { data: { session }, error: authError } = await db.auth.getSession();
  if (authError || !session || generation !== authGeneration()) throw new LemmaError('auth', 'Sign in to access your money.');
  const owner = session.user.id;
  const { data, error } = await db.rpc(name, args);
  if (generation !== authGeneration() || (authOwner() && authOwner() !== owner)) throw new LemmaError('auth', 'The signed-in account changed.');
  if (error) throw new LemmaError('server', error.message);
  return data;
}
export function createLiveMoneyApi(): MoneyApi {
  return { mode: 'live',
    async snapshot() { return normalizeMoneySnapshot(await rpc('money_snapshot')); },
    async command(command: MoneyCommand) { return await rpc('money_command', { p: command }) as Awaited<ReturnType<MoneyApi['command']>>; },
    async listEntries(query = {}) {
      const { cursor, limit, ...filters } = query;
      const raw = record(camel(await rpc('money_entries_page', { p_filters: filters, p_cursor: cursor ?? null, p_limit: Math.min(50, limit ?? 50) })));
      const items = Array.isArray(raw.items) ? raw.items.map(entryRow) : [];
      return { items, total: Number(raw.total ?? items.length), nextCursor: raw.nextCursor ? String(raw.nextCursor) : null,
        totals: { debitMinor: minor(record(raw.totals).debitMinor ?? 0), creditMinor: minor(record(raw.totals).creditMinor ?? 0) } } as EntryPage;
    },
    async getEntry(id) { const value = await rpc('money_entry_read', { p_id: id }); return value ? entryRow(record(value).entry ?? value) : null; },
    async evaluate(request) {
      const generation = authGeneration(), db = (await import('../live/client')).liveClient();
      const { data: { session }, error: authError } = await db.auth.getSession();
      if (authError || !session || generation !== authGeneration()) throw new LemmaError('auth', 'Sign in to evaluate a money decision.');
      const { data, error } = await db.functions.invoke('mcp/money-app-evaluate', { body: request });
      if (generation !== authGeneration() || (authOwner() && authOwner() !== session.user.id)) throw new LemmaError('auth', 'The signed-in account changed.');
      if (error) throw new LemmaError('server', 'The money check could not complete. Refresh and try again.');
      return data as Awaited<ReturnType<MoneyApi['evaluate']>>;
    },
    async previewImport(request) { return await rpc('money_import_preview', { p: request }) as Awaited<ReturnType<MoneyApi['previewImport']>>; },
    async getImport(id, after) { return await rpc('money_import_read', { p_id: id, p_after: after ?? null, p_limit: 50 }) as Awaited<ReturnType<MoneyApi['getImport']>>; },
    async exportAll() { return JSON.stringify(await rpc('money_export'), null, 2); },
    async grantAudit(id) { return await rpc('money_grant_audit', { p_id: id }) as Awaited<ReturnType<MoneyApi['grantAudit']>>; },
  };
}
let live: MoneyApi | undefined;
let demo: MoneyApi | undefined;
let profile: string | undefined;
let override: MoneyApi | undefined;
export function getDemoMoneyApi(): MoneyApi {
  const selected = getDemoProfile();
  if (!demo || profile !== selected) {
    let storage: Storage | undefined;
    try { storage = typeof sessionStorage === 'undefined' ? undefined : sessionStorage; } catch { /* Use memory. */ }
    demo = createDemoMoneyApi({ profile: selected, firstUse: selected === 'first-use', storage }); profile = selected;
  }
  return demo;
}
export function getMoneyApi(): MoneyApi { return override ?? (getMode() === 'demo' ? getDemoMoneyApi() : live ??= createLiveMoneyApi()); }
export function setMoneyApiForTests(api?: MoneyApi): void { override = api; }
onAccountChange(() => { live = undefined; });
export { entriesPage };
