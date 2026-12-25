import { normalizeMoneyReview } from './review';
import { normalizeExecutions } from './execution-record';
import { normalizeMoneyAccrualInputs, normalizeMoneyEssentialsSummary } from './accrual-inputs';
import { LemmaError } from '../api';
import { onAccountChange } from '../authBoundary';
import { getDemoProfile, getMode } from '../mode';
import type { Account, Entry, EntryPage, Fact, MoneyApi, MoneyCategoryRule, MoneyCommand, MoneyExperiment, MoneyPreferences, MoneyReceipt, MoneySnapshot, MoneyTodayCard, SavedDecisionOption, SupplyObservation, TravelOutcome, TravelOutcomeContext } from './contract';
import { validPreferenceOrder } from '../../../supabase/functions/_shared/money/options';
import { createDemoMoneyApi, entriesPage } from './demo';
import { emptyMoneySnapshot } from './persona';
import { makeMoneyCommand, minor, moneyFact } from './value';
import { normalizeInvestmentImport, normalizeInvestmentReport } from './investment-report';
import { getMoneyOwnerSession } from './session';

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
    ...(row.cashBreakdown && typeof row.cashBreakdown === 'object' ? { cashBreakdown: row.cashBreakdown as Fact['cashBreakdown'] } : {}),
  };
}
function accountRow(value: unknown, asOf: string): Account {
  const row = record(camel(value));
  const kinds: Record<string, Account['kind']> = { savings: 'bank', current: 'bank', bank: 'bank', demat: 'investment', mf_folio: 'investment', mutual_fund: 'investment', credit_card: 'credit_card', cash: 'cash', upi_lite: 'upi_lite', wallet: 'wallet', loan: 'loan', investment: 'investment',
    fd: 'fd', rd: 'rd', ppf: 'ppf', epf: 'epf', nps: 'nps', sgb: 'sgb', gold_physical: 'gold_physical', receivable: 'receivable', payable: 'payable', property: 'property', other_asset: 'other_asset', bnpl: 'bnpl' };
  const balance = record(row.balance), candidateBalance = row.balanceMinor ?? row.ledgerMinor ?? balance.value ?? balance.ledgerMinor;
  const hasBalance = candidateBalance !== undefined && candidateBalance !== null, rawBalance = hasBalance ? candidateBalance : 0;
  return { id: String(row.id), version: Number(row.version ?? 1), label: String(row.label ?? row.labelText ?? 'Account'), kind: kinds[String(row.kind)] ?? 'bank',
    mask: row.mask ? String(row.mask) : row.maskText ? String(row.maskText) : null, currency: 'INR', balanceMinor: minor(rawBalance),
    availableMinor: row.availableMinor === null || !hasBalance ? null : minor(row.availableMinor ?? rawBalance), includeInAvailable: row.includeInAvailable !== false,
    liquidity: ['locked', 'illiquid'].includes(String(row.liquidity)) ? 'locked' : ['delayed', 'near_liquid'].includes(String(row.liquidity)) ? 'delayed' : 'instant',
    grade: !hasBalance ? 'missing' : ['confirmed', 'derived', 'alert', 'reported', 'estimated', 'stale', 'missing'].includes(String(row.grade)) ? row.grade as Account['grade'] : fact(row.balance, moneyFact(0, asOf, 'reported')).grade,
    asOf: String(row.asOf ?? asOf), coverage: String(row.coverage ?? row.coverageMode ?? 'Your entries'),
    archived: row.archived === true || row.status === 'archived', statementDay: row.statementDay ? Number(row.statementDay) : null, dueDay: row.dueDay ? Number(row.dueDay) : null,
    ...(typeof row.balanceSource === 'string' && ['statement', 'alert', 'provider', 'manual', 'ledger'].includes(row.balanceSource)
      ? { balanceSource: row.balanceSource as Account['balanceSource'], balanceIncludesEntries: row.balanceIncludesEntries === true, balanceIncludesManual: row.balanceIncludesManual === true } : {}),
    statementThrough: typeof row.statementThrough === 'string' ? row.statementThrough : null };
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
  const arrays = ['categories', 'evidence', 'obligations', 'series', 'envelopes', 'policies', 'categoryRules', 'experiments', 'reservations', 'wishlist', 'supplies', 'shoppingList', 'holdings', 'goals', 'investPlans', 'decisions', 'proposals', 'connections', 'payees', 'imports', 'notices'] as const;
  const result = { ...base, asOf, watermark: String(row.watermark ?? asOf), settings: { ...base.settings, ...record(row.settings) } };
  for (const key of arrays) if (Array.isArray(row[key])) Object.assign(result, { [key]: row[key] });
  if (row.investTargets && typeof row.investTargets === 'object') Object.assign(result, { investTargets: row.investTargets });
  const spent = record(row.spending), optional = (value: unknown) => value == null ? null : minor(value);
  if (typeof spent.on === 'string') result.spending = { on: spent.on, todayMinor: optional(spent.todayMinor),
    sevenDayMinor: optional(spent.sevenDayMinor), monthMinor: optional(spent.monthMinor) };
  const totals = record(row.totals), portfolio = record(totals.portfolio);
  if (Array.isArray(totals.holds) && Array.isArray(totals.deposits) && Array.isArray(totals.repaid)) result.totals = {
    holds: totals.holds, deposits: totals.deposits,
    portfolio: { holdings: Number(portfolio.holdings ?? 0), valueMinor: optional(portfolio.valueMinor), costMinor: optional(portfolio.costMinor),
      asOf: portfolio.asOf ? String(portfolio.asOf) : null, stale: portfolio.stale === true },
    repaid: totals.repaid.map(record).map(item => ({ accountId: String(item.accountId), amountMinor: optional(item.amountMinor) })),
  };
  result.executions = normalizeExecutions(row.executions);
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
  for (const collection of [result.obligations, result.envelopes, result.reservations, result.wishlist, result.holdings, result.goals,
    result.totals?.holds ?? [], result.totals?.deposits ?? []]) {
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
  const session = await getMoneyOwnerSession();
  const { data, error } = await session.client.rpc(name, args);
  session.assertCurrent();
  if (error) throw new LemmaError('server', error.message);
  return data;
}
function normalizePreferences(value: unknown): MoneyPreferences {
  const row = record(value), stated = record(row.statedOrder);
  const estimate = (raw: unknown) => {
    const item = record(raw), observations = Number(item.observations), weight = Number(item.revealedMinorPerMinute);
    return { observations: Number.isSafeInteger(observations) && observations >= 0 ? observations : 0,
      revealedMinorPerMinute: item.revealedMinorPerMinute != null && Number.isSafeInteger(weight) && weight >= 0 ? weight : null };
  };
  return { enabled: row.enabled === true, meal: estimate(row.meal), transport: estimate(row.transport),
    statedOrder: { meal: validPreferenceOrder(stated.meal) ? [...stated.meal] : [],
      transport: validPreferenceOrder(stated.transport) ? [...stated.transport] : [] } };
}
export function createLiveMoneyApi(): MoneyApi {
  return { mode: 'live',
    async snapshot() { return normalizeMoneySnapshot(await rpc('money_snapshot')); },
    async command(command: MoneyCommand) { return await rpc('money_command', { p: command }) as Awaited<ReturnType<MoneyApi['command']>>; },
    async stockActivity(itemId, goals) {
      return await rpc('money_stock_activity', { p_item: itemId, p_goals: goals }) as import('./stockActivity').StockActivity | null;
    },
    async recordStock(itemId, expected, operationId, command) {
      return await rpc('money_stock_record', { p_item: itemId, p_expected: expected, p_operation: operationId, p_request: command }) === true;
    },
    async supplyHistory(itemId) {
      return await rpc('money_supply_history', { p_item_id: itemId }) as SupplyObservation[];
    },
    async listEntries(query = {}) {
      const { cursor, limit, ...filters } = query;
      const raw = record(camel(await rpc('money_entries_page', { p_filters: filters, p_cursor: cursor ?? null, p_limit: Math.min(50, limit ?? 50) })));
      const items = Array.isArray(raw.items) ? raw.items.map(entryRow) : [];
      return { items, total: Number(raw.total ?? items.length), nextCursor: raw.nextCursor ? String(raw.nextCursor) : null,
        totals: { debitMinor: minor(record(raw.totals).debitMinor ?? 0), creditMinor: minor(record(raw.totals).creditMinor ?? 0) } } as EntryPage;
    },
    async getEntry(id) { const value = await rpc('money_entry_read', { p_id: id }); return value ? entryRow(record(value).entry ?? value) : null; },
    async evaluate(request) {
      const session = await getMoneyOwnerSession();
      const { data, error } = await session.client.functions.invoke('mcp/money-app-evaluate', { body: request });
      session.assertCurrent();
      if (error) throw new LemmaError('server', 'The money check could not complete. Refresh and try again.');
      return data as Awaited<ReturnType<MoneyApi['evaluate']>>;
    },
    async savedDecisionOptions(kind) {
      return await rpc('money_decision_options_read', { p_kind: kind ?? null }) as SavedDecisionOption[];
    },
    async saveDecisionOption({ id, ...draft }, expectedVersion = 0) {
      const command = makeMoneyCommand('money_decision_options', expectedVersion ? 'update' : 'create', draft, id, expectedVersion);
      const receipt = await rpc('money_command', { p: command }) as MoneyReceipt;
      if (receipt.status !== 'applied' || !receipt.result) throw new LemmaError('server', receipt.conflict?.message ?? receipt.message ?? 'Could not save this option.');
      return receipt.result as unknown as SavedDecisionOption;
    },
    async archiveDecisionOption(id, expectedVersion) {
      const command = makeMoneyCommand('money_decision_options', 'archive', {}, id, expectedVersion);
      const receipt = await rpc('money_command', { p: command }) as MoneyReceipt;
      if (receipt.status !== 'applied') throw new LemmaError('server', receipt.conflict?.message ?? receipt.message ?? 'Could not archive this option.');
    },
    async travelOutcome(decisionId) {
      return await rpc('money_travel_outcome_read', { p_decision: decisionId }) as TravelOutcomeContext | null;
    },
    async saveTravelOutcome(decisionId, draft, expectedVersion = 0) {
      const command = makeMoneyCommand('money_travel_outcomes', expectedVersion ? 'correct' : 'record', { ...draft }, decisionId, expectedVersion);
      const receipt = await rpc('money_command', { p: command }) as MoneyReceipt;
      if (receipt.status !== 'applied' || !receipt.result) throw new LemmaError('server', receipt.conflict?.message ?? receipt.message ?? 'Could not save this trip.');
      return receipt.result as unknown as TravelOutcome;
    },
    async previewImport(request) { return await rpc('money_import_preview', { p: request }) as Awaited<ReturnType<MoneyApi['previewImport']>>; },
    async getImport(id, after) { return await rpc('money_import_read', { p_id: id, p_after: after ?? null, p_limit: 50 }) as Awaited<ReturnType<MoneyApi['getImport']>>; },
    async investReport(holdingId, fromOn, toOn) { return normalizeInvestmentReport(await rpc('money_invest_analytics', { p_holding: holdingId ?? null, p_from: fromOn ?? null, p_to: toOn ?? null })); },
    async previewInvestmentImport(request) { return normalizeInvestmentImport(await rpc('money_invest_import_preview', { p: request })); },
    async previewReceipt(request) { return await rpc('money_receipt_preview', { p: request }) as Awaited<ReturnType<MoneyApi['previewReceipt']>>; },
    async startKiteSync(accountId) {
      const session = await getMoneyOwnerSession();
      const { data, error } = await session.client.functions.invoke('mcp/money-sync/kite/start', { body: { accountId } });
      session.assertCurrent();
      if (error || !data?.url || !data.jobId) throw new LemmaError('server', 'Kite sync is not configured or could not start. Try an investment file import.');
      const url = new URL(String(data.url));
      if (url.origin !== 'https://kite.zerodha.com' || url.pathname !== '/connect/login' || url.username || url.password || url.hash) throw new LemmaError('server', 'Kite returned an invalid sign-in address.');
      return { url: url.toString(), jobId: String(data.jobId), expiresInSeconds: Number(data.expiresInSeconds ?? 600) };
    },
    async kiteSyncStatus(jobId) { return await rpc('money_kite_sync_status', { p_id: jobId }) as Awaited<ReturnType<MoneyApi['kiteSyncStatus']>>; },
    async kitePlanDecision(planId) { return await rpc('money_invest_plan_decision', { p_id: planId }) as Awaited<ReturnType<MoneyApi['kitePlanDecision']>>; },
    async kitePublicKey() {
      const session = await getMoneyOwnerSession();
      const { data, error } = await session.client.functions.invoke('mcp/money-sync/kite/config', { body: {} });
      session.assertCurrent();
      if (error || typeof data?.apiKey !== 'string' || !/^[A-Za-z0-9]{6,64}$/.test(data.apiKey)) throw new LemmaError('server', 'Kite basket review is not configured for this account.');
      return data.apiKey;
    },
    async categoryRules() {
      const data = camel(await rpc('money_category_rules_read'));
      return Array.isArray(data) ? data.flatMap(item => {
        const row = record(item);
        return typeof row.id === 'string' && typeof row.category === 'string' && Number.isSafeInteger(Number(row.version)) && Number.isSafeInteger(Number(row.priority))
          ? [{ id: row.id, category: row.category, version: Number(row.version), priority: Number(row.priority), enabled: row.enabled === true,
            merchant: typeof row.merchant === 'string' ? row.merchant : null, method: typeof row.method === 'string' ? row.method : null } satisfies MoneyCategoryRule] : [];
      }) : [];
    },
    async reviewQueue() { return normalizeMoneyReview(camel(await rpc('money_review_queue', { p_limit: 5 }))); },
    async evaluateExperiment(id) {
      const session = await getMoneyOwnerSession();
      const { data, error, response } = await session.client.functions.invoke('mcp/money-sync/experiments/evaluate', { body: { id } });
      session.assertCurrent();
      if (error) {
        const payload = response?.status === 409 ? await response.json().catch(() => null) : null;
        session.assertCurrent();
        return { status: payload?.error === 'experiment_needs_complete_weeks' ? 'needs_data' : 'unavailable' };
      }
      const result = record(data);
      return result.id === id && result.status === 'concluded' && result.result
        ? { status: 'concluded', experiment: data as MoneyExperiment } : { status: 'unavailable' };
    },
    async executionHistory() { return normalizeExecutions(camel(await rpc('money_execution_history', { p_limit: 50 }))); },
    async executionStatus(lookup) {
      const args = 'executionId' in lookup ? { p_execution_id: lookup.executionId } :
        'decisionId' in lookup ? { p_decision_id: lookup.decisionId } : { p_plan_id: lookup.planId };
      const value = await rpc('money_execution_status', args);
      if (value === null) return null;
      const [status] = normalizeExecutions([value]);
      if (!status) throw new LemmaError('server', 'The handoff status could not be read.');
      return status;
    },
    async accrualInputs() { return normalizeMoneyAccrualInputs(await rpc('money_accrual_inputs')); },
    async essentialsSummary() { return normalizeMoneyEssentialsSummary(await rpc('money_essentials_summary')); },
    async preferences(enabled) {
      return normalizePreferences(await rpc('money_preferences_settings', { p_enabled: enabled ?? null }));
    },
    async setPreferenceOrder(kind, order) {
      return normalizePreferences(await rpc('money_set_preference_order', { p_kind: kind, p_order: order }));
    },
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
