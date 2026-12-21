import { applyLocalStock, localActivity, type LocalActivity } from './stockActivity';
import type { Account, Entry, EntryPage, EntryQuery, EvaluateRequest, ImportBatch, ImportRequest, MoneyApi, MoneyCommand, MoneyReceipt, MoneyResource, MoneySnapshot, ProofCard, SavedDecisionOption, SupplyItem, SupplyObservation, TravelOutcome, TravelOutcomeContext } from './contract';
import { buildMoneyPersona, emptyMoneySnapshot, MONEY_PERSONA_AS_OF } from './persona';
import { civilDate, cleanMoneyText, makeMoneyCommand, minor, moneyFact, moneyToday } from './value';
import { buildMoneyProof, type MoneyEvaluationContext } from '../../../supabase/functions/_shared/money/proof';
import { preferencePrior, validPreferenceOrder } from '../../../supabase/functions/_shared/money/options';
import { localClockInstant, localWallParts } from '../../features/time-log/local-time';
import { cashConfidenceLevels, cashForecastScenarios, pacedAllowance, scheduledForecastEvents, simpleCashflow, summarizeCashflow,
  type CashBreakdown } from '../../../supabase/functions/_shared/money/forecast';
import { moneyRound } from '../../../supabase/functions/_shared/money/stats';
import { buildDemoInvestmentReport, readDemoInvestmentReport, recordDemoInvestmentTrade, investmentDecimal, decimalText } from './demo-investments';
import type { InvestmentReport } from './investment-report';
import { commitDemoInvestmentImport, previewDemoInvestmentImport, type DemoInvestmentImportStore } from './demo-investment-imports';
import type { ReceiptPreview } from './receipt';
import { availableDemoCash, envelopeSpent, withinEnvelope } from './demo-budget';
import { demoAccrualInputs, demoEssentialsSummary, type DemoInterestRule } from './demo-accruals';
import { demoPlanDraft } from './demo-plans';
import { resolveDemoDecisionOption } from './saved-options';
import { cardStatementIssue } from './card-statements';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const collections: Partial<Record<MoneyResource, keyof MoneySnapshot>> = {
  money_accounts: 'accounts', money_entries: 'entries', money_categories: 'categories', money_obligations: 'obligations',
  money_series: 'series', money_envelopes: 'envelopes', money_policies: 'policies', money_reservations: 'reservations',
  money_wishlist: 'wishlist', supply_items: 'supplies', supply_list_items: 'shoppingList', invest_holdings: 'holdings', invest_goals: 'goals', invest_plans: 'investPlans',
  money_decisions: 'decisions', money_proposals: 'proposals', money_grants: 'connections', money_import_batches: 'imports', money_experiments: 'experiments',
};
const mutable: Record<string, readonly string[]> = {
  money_accounts: ['label', 'mask', 'includeInAvailable', 'liquidity', 'coverage', 'statementDay', 'dueDay'],
  money_obligations: ['label', 'dueOn', 'amountMinor', 'accountId', 'kind', 'autopay', 'statementOn', 'minimumDueMinor', 'unbilledMinor', 'unbilledOn'],
  money_series: ['label', 'amountMinor', 'cadence', 'nextOn', 'accountId', 'kind'],
  money_envelopes: ['label', 'period', 'categoryId', 'budgetMinor', 'hard'],
  money_policies: ['label', 'enabled', 'effect', 'kind', 'limitMinor', 'categoryId', 'days'],
  money_reservations: ['label', 'amountMinor', 'dueOn', 'decisionId'],
  money_wishlist: ['title', 'amountMinor', 'checkOn'],
  supply_items: ['label', 'area', 'unit', 'quantity', 'observedOn', 'dailyRate', 'reorderAt', 'expiresOn'],
  supply_list_items: ['title', 'supplyId', 'quantity', 'neededOn'],
  invest_goals: ['label', 'targetMinor', 'targetOn', 'allocatedMinor', 'monthlyMinor', 'priority'],
  invest_holdings: ['label', 'units', 'price', 'costMinor', 'valueMinor', 'kind', 'assetClass', 'accountId', 'instrumentId', 'asOf'],
  money_categories: ['label', 'essential'],
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
function reject(message: string): never { throw new Error(message); }
function label(value: unknown): string { const text = cleanMoneyText(value, 120); return text || reject('Enter a name'); }
function safePatch(resource: string, patch: Record<string, unknown>): Record<string, unknown> {
  const allowed = mutable[resource];
  if (!allowed) return reject('This resource cannot be edited directly');
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key)) reject(`Unknown ${resource} field: ${key}`);
    if (/Minor$/.test(key) && value !== null) result[key] = minor(value);
    else if (/On$/.test(key) && value !== null) result[key] = civilDate(String(value));
    else if (['label', 'title', 'area', 'unit', 'coverage'].includes(key)) result[key] = label(value);
    else result[key] = value;
  }
  return result;
}
export function entriesPage(entries: Entry[], query: EntryQuery = {}): EntryPage {
  if (query.fromOn) civilDate(query.fromOn);
  if (query.toOn) civilDate(query.toOn);
  if (query.fromOn && query.toOn && (Date.parse(query.toOn) - Date.parse(query.fromOn)) / 86400000 > 400) reject('Use a date range of 400 days or less');
  const filtered = entries.filter(row => row.kind !== 'opening' && (!query.fromOn || row.valueOn >= query.fromOn) && (!query.toOn || row.valueOn <= query.toOn)
    && (!query.accountId || row.accountId === query.accountId) && (!query.categoryId || row.categoryId === query.categoryId)
    && (!query.merchantName || row.merchantText.trim().toLowerCase() === query.merchantName.toLowerCase())
    && (!query.grade || row.grade === query.grade)
    && (!query.kind || row.kind === query.kind) && (!query.text || `${row.merchantText} ${row.noteText}`.toLowerCase().includes(query.text.toLowerCase())))
    .sort((a, b) => b.valueOn.localeCompare(a.valueOn) || b.id.localeCompare(a.id));
  const offset = query.cursor ? Number(query.cursor) : 0;
  if (!Number.isSafeInteger(offset) || offset < 0) reject('Invalid entry cursor');
  const limit = Math.max(1, Math.min(50, Math.floor(query.limit ?? 50)));
  const movement = filtered.filter(row => row.kind !== 'transfer');
  return { items: structuredClone(filtered.slice(offset, offset + limit)), total: filtered.length,
    nextCursor: offset + limit < filtered.length ? String(offset + limit) : null,
    totals: { debitMinor: minor(movement.reduce((sum, row) => sum + Math.max(0, -row.amountMinor), 0)), creditMinor: minor(movement.reduce((sum, row) => sum + Math.max(0, row.amountMinor), 0)) } };
}

/** Tab-scoped synthetic state only. Live financial records never use this store. */
export function createDemoMoneyApi(options: { firstUse?: boolean; storage?: Pick<Storage, 'getItem' | 'setItem'>; profile?: string } = {}): MoneyApi {
  const key = `lemma.money-demo.v1:${options.profile ?? (options.firstUse ? 'first-use' : 'default')}`;
  let state = options.firstUse ? emptyMoneySnapshot('demo', MONEY_PERSONA_AS_OF) : buildMoneyPersona();
  let investments = buildDemoInvestmentReport(state);
  let investmentImports: DemoInvestmentImportStore = { batches: [], sourceKeys: [] };
  let documents: (ReceiptPreview & { fileHash: string })[] = [];
  let usage: Record<string, LocalActivity> = {};
  let supplyObservations: Record<string, SupplyObservation[]> = {};
  let savedOptions: SavedDecisionOption[] = [];
  let travelOutcomes: Record<string, TravelOutcome> = {};
  let travelZones: Record<string, string> = {};
  let statedOrder: Record<'meal' | 'transport', number[]> = { meal: [], transport: [] };
  let preferencesEnabled = false;
  let interestRules: DemoInterestRule[] = [];
  let sequence = 1;
  const receipts = new Map<string, { fingerprint: string; receipt: MoneyReceipt }>();
  try {
    const saved = options.storage?.getItem(key);
    if (saved) {
      const stored = JSON.parse(saved) as { state?: MoneySnapshot; investments?: InvestmentReport; investmentImports?: DemoInvestmentImportStore; documents?: typeof documents; usage?: typeof usage; supplyObservations?: typeof supplyObservations; savedOptions?: SavedDecisionOption[]; travelOutcomes?: typeof travelOutcomes; travelZones?: typeof travelZones; statedOrder?: typeof statedOrder; preferencesEnabled?: boolean; interestRules?: DemoInterestRule[]; sequence?: number; receipts?: [string, { fingerprint: string; receipt: MoneyReceipt }][] };
      if (stored.state?.mode === 'demo' && stored.state.accounts && stored.state.settings) {
        const pristineForecast = state.forecast;
        const pristineCommitted = state.committed;
        const pristineAllowance = state.safeToSpend;
        state = stored.state; sequence = stored.sequence ?? 1;
        if (state.watermark === 'demo:persona:1' && !state.forecast?.points[0]?.explanation && pristineForecast) {
          state.forecast = pristineForecast;
          state.committed = pristineCommitted;
          state.safeToSpend = pristineAllowance;
        }
        investments = stored.investments ?? buildDemoInvestmentReport(state);
        investmentImports = stored.investmentImports ?? { batches: [], sourceKeys: [] };
        documents = stored.documents ?? [];
        usage = stored.usage ?? {};
        supplyObservations = stored.supplyObservations ?? {};
        savedOptions = stored.savedOptions ?? [];
        travelOutcomes = stored.travelOutcomes ?? {};
        travelZones = stored.travelZones ?? {};
        if (stored.statedOrder && validPreferenceOrder(stored.statedOrder.meal) && validPreferenceOrder(stored.statedOrder.transport)) statedOrder = stored.statedOrder;
        preferencesEnabled = stored.preferencesEnabled === true;
        interestRules = stored.interestRules ?? [];
        for (const [id, receipt] of stored.receipts ?? []) receipts.set(id, receipt);
      }
    }
  } catch { /* A damaged demo store starts again; real account data is not involved. */ }
  const save = () => { try { options.storage?.setItem(key, JSON.stringify({ state, investments, investmentImports, documents, supplyObservations, usage, savedOptions, travelOutcomes, travelZones, statedOrder, preferencesEnabled, interestRules, sequence, receipts: [...receipts.entries()] })); } catch { /* Memory remains usable when storage is full or disabled. */ } };
  const now = () => new Date().toISOString();
  const account = (id: unknown) => state.accounts.find(row => row.id === id && !row.archived) ?? reject('Choose an active account');
  function travelInstant(day: string, minute: number, zone: string): number | null {
    const wall = Date.parse(day) + Math.round(minute * 60_000);
    if (!Number.isFinite(wall)) return null;
    const clock = new Date(wall).toISOString();
    const instant = localClockInstant(clock.slice(0, 10), clock.slice(11, 23), zone);
    return instant === null ? null : Date.parse(instant);
  }
  function routeSamples(route: SavedDecisionOption, at: string) {
    const cutoff = Date.parse(at) - 180 * 86_400_000;
    const key = `saved-${route.id}`;
    const recorded = state.decisions.flatMap(decision => {
      const report = travelOutcomes[decision.id];
      if (!report || decision.kind !== 'transport' || decision.status !== 'chosen' || decision.chosenKey !== key) return [];
      const proof = decision.options.find(row => row.key === key && row.feasible)?.travel;
      if (!proof || proof.presetVersion !== route.version) return [];
      const depart = Date.parse(report.departedAt), arrive = Date.parse(report.arrivedAt);
      return Number.isFinite(depart) && Number.isFinite(arrive) && arrive >= cutoff && arrive > depart
        ? [{ decision, report, proof, depart, arrive }] : [];
    }).sort((first, second) => second.report.asOf.localeCompare(first.report.asOf) || second.decision.id.localeCompare(first.decision.id));
    const unique = new Set<string>();
    return recorded.filter(({ depart, arrive }) => {
      const interval = `${depart}:${arrive}`;
      if (unique.has(interval)) return false;
      unique.add(interval);
      return true;
    }).sort((first, second) => second.arrive - first.arrive || second.decision.id.localeCompare(first.decision.id)).slice(0, 40)
      .map(({ decision, report, proof, depart, arrive }) => {
        const zone = travelZones[decision.id];
        let arrivedLate: boolean | null = null, predictedLate: number | null = null;
        if (zone && proof.deadlineMinute !== null) {
          const day = decision.neededOn ?? localWallParts(report.departedAt, zone).day;
          const deadline = travelInstant(day, proof.deadlineMinute, zone);
          const scheduled = travelInstant(day, proof.departureMinute, zone);
          if (deadline !== null) arrivedLate = arrive > deadline;
          if (arrivedLate !== null && scheduled !== null && proof.basis === 'modelled' && Math.abs(depart - scheduled) <= 120_000)
            predictedLate = proof.probabilityLate;
        }
        return { durationMinutes: (arrive - depart) / 60_000, legs: report.legs ?? [], arrivedLate, predictedLate };
      });
  }
  function observationHistory(item: SupplyItem): SupplyObservation[] {
    return supplyObservations[item.id] ?? [{ id: item.id, on: item.observedOn, source: 'reported',
      kind: item.levelState ? 'level' : 'count', quantity: item.quantity || '0', levelState: item.levelState }];
  }
  function recordObservation(item: SupplyItem, observation: Omit<SupplyObservation, 'id'>): string {
    const id = crypto.randomUUID();
    supplyObservations[item.id] = [{ ...observation, id }, ...observationHistory(item)]
      .sort((first, second) => second.on.localeCompare(first.on));
    return id;
  }
  function adjustStock(item: SupplyItem, delta: bigint): void {
    delete item.levelEstimate;
    if (item.estimatedQuantity === '') { item.status = 'check'; item.grade = 'missing'; return; }
    const remaining = investmentDecimal(item.estimatedQuantity) + delta;
    item.estimatedQuantity = decimalText(remaining >= 0n ? remaining : 0n);
    item.grade = 'estimated';
    item.status = remaining <= 0n ? 'out' : Number(item.estimatedQuantity) <= item.reorderAt ? 'low' : 'enough';
  }
  function recalculate(): void {
    for (const row of state.accounts) {
      row.balanceMinor = minor(state.entries.filter(entry => entry.status !== 'draft' && entry.valueOn <= moneyToday(state.settings.timeZone)).flatMap(entry => entry.postings).filter(post => post.accountId === row.id).reduce((sum, post) => minor(sum + post.amountMinor), 0));
      row.availableMinor = row.kind === 'credit_card' ? null : row.balanceMinor;
    }
    const balance = availableDemoCash(state.accounts, state.reservations);
    state.availableNow = moneyFact(balance, now(), state.accounts.length ? 'derived' : 'missing', state.accounts.map(row => `account:${row.id}@${row.version}`));
    state.investmentValue = moneyFact(state.holdings.reduce((sum, row) => sum + row.valueMinor, 0), now(), state.holdings.length ? 'derived' : 'missing', state.holdings.map(row => `holding:${row.id}@${row.version}`));
    for (const envelope of state.envelopes) envelope.spentMinor = envelopeSpent(state.entries, envelope, moneyToday(state.settings.timeZone));
    // Recompute against the new watermark; a previous proof never silently becomes current.
    state.forecast = null; state.safeToSpend = null;
    state.todayAllowance = undefined; state.committed = undefined; state.netWorth = undefined; state.lockedValue = undefined;
    state.asOf = now(); state.watermark = `demo:${++sequence}`;
    const essentials = demoEssentialsSummary(state);
    if (state.accounts.some(row => row.includeInAvailable && !row.archived) && essentials.medianMinor !== null) {
      const startOn = moneyToday(state.settings.timeZone), days = Math.min(366, Math.max(2, state.settings.horizonDays + 1));
      const input = { owner: 'synthetic-demo', watermark: state.watermark, policyVersion: String(state.settings.version), startOn, days,
        startingMinor: balance, reserveMinor: state.settings.reserveMinor, countExpectedIncome: state.settings.countExpectedIncome,
        nominalHorizonDays: days - 1, fallbackHorizonDays: days - 1,
        essentials: [{ id: 'observed-essential', rate: 1, amount: { meanMinor: moneyRound(essentials.medianMinor / 30) }, learning: true }],
        events: state.obligations.filter(row => row.status === 'scheduled' && row.kind !== 'card_due' && (row.kind !== 'income' || row.dueOn >= startOn)).map(row => ({ id: row.id, on: row.dueOn < startOn ? startOn : row.dueOn,
          kind: row.kind === 'income' ? 'income' as const : row.kind === 'sip' ? 'sip' as const : 'bill' as const,
          amountMinor: row.amountMinor, confirmed: row.grade === 'confirmed', horizonAnchor: row.kind === 'income' })),
      };
      let breakdown: CashBreakdown | null = null;
      const path = simpleCashflow(input, {}, value => { breakdown = value; });
      const summary = summarizeCashflow(input, [path]);
      const timing = cashForecastScenarios(input, path, summary.horizonEnd);
      const explanation = { baseline: breakdown, income: timing.income, events: scheduledForecastEvents(input, summary.horizonEnd) };
      const limit = summary.safeToSpend[`0.${state.settings.certainty}` as '0.90' | '0.95' | '0.99'];
      state.safeToSpend = { ...moneyFact(limit, state.asOf, 'estimated', [state.watermark]), note: 'Synthetic Simple estimate from entered balances, commitments and observed essentials.' };
      state.todayAllowance = moneyFact(pacedAllowance(limit, startOn, summary.horizonEnd), state.asOf, 'estimated');
      state.forecast = { asOf: state.asOf, watermark: state.watermark, engine: 'simple', seed: summary.seed, horizonOn: summary.horizonEnd,
        points: summary.daily.map((day, index) => ({ date: day.on, p05: day.q05, p50: day.q50, p95: day.q95,
          reserveMinor: state.settings.reserveMinor, expected: timing.expected[index], delayed: timing.delayed[index],
          ...(index === 0 ? { explanation } : {}) })),
        safeToSpend: cashConfidenceLevels.map(certainty => ({ certainty, amountMinor: summary.safeToSpend[`0.${certainty}` as const] })),
        calibration: { periods: 0, breaches: 0, status: 'learning', note: 'This forecast uses a single conservative estimate.' },
        assumptions: ['Entered obligations and 120% of median essentials from at least three observed completed months.', 'A single deterministic path has no calibrated uncertainty band.'], grade: 'estimated',
      };
    }
  }
  function addEntry(id: string, patch: Record<string, unknown>, kind?: Entry['kind'], reverseOf?: Entry): Entry {
    const target = account(patch.accountId), amount = minor(patch.amountMinor);
    if (!amount) reject('Amount must be nonzero');
    const valueOn = civilDate(String(patch.valueOn ?? patch.occurredOn ?? state.asOf.slice(0, 10)));
    const entry: Entry = { id, version: 1, accountId: target.id, valueOn, amountMinor: amount, currency: 'INR',
      kind: kind ?? (amount < 0 ? 'expense' : 'income'), status: 'posted', categoryId: typeof patch.categoryId === 'string' ? patch.categoryId : null,
      merchantText: cleanMoneyText(patch.merchantText ?? patch.counterpartyText ?? '', 120), noteText: cleanMoneyText(patch.noteText),
      grade: 'reported', createdAt: now(), reversesEntryId: reverseOf?.id ?? null, splits: [], postings: [] };
    if (patch.currency !== undefined && patch.currency !== 'INR') reject('Only INR is supported');
    if (entry.categoryId && !state.categories.some(row => row.id === entry.categoryId)) reject('Choose a category');
    if (Array.isArray(patch.splits)) {
      entry.splits = patch.splits.map(split => {
        if (!split || typeof split !== 'object') return reject('Invalid category split');
        const row = split as Record<string, unknown>;
        const amountMinor = minor(row.amountMinor);
        if (amountMinor < 0 || !state.categories.some(category => category.id === row.categoryId)) reject('Invalid category split');
        return { categoryId: String(row.categoryId), amountMinor };
      });
      if (entry.splits.reduce((sum, split) => sum + split.amountMinor, 0) !== Math.abs(amount)) reject('Splits must equal the entry amount');
    }
    entry.postings = reverseOf ? reverseOf.postings.map(post => ({ ...post, id: crypto.randomUUID(), entryId: id, amountMinor: -post.amountMinor })) : [
      { id: crypto.randomUUID(), entryId: id, accountId: target.id, bucket: null, amountMinor: amount, currency: 'INR' },
      { id: crypto.randomUUID(), entryId: id, accountId: null, bucket: kind === 'opening' ? 'opening_equity' : amount < 0 ? 'expense' : 'income', amountMinor: -amount, currency: 'INR' },
    ];
    state.entries.push(entry); return entry;
  }
  function reversal(entry: Entry, reason: unknown): Entry {
    if (entry.status !== 'posted') return reject('Only a posted entry can be reversed');
    const reversed = addEntry(crypto.randomUUID(), { accountId: entry.accountId, amountMinor: -entry.amountMinor, valueOn: moneyToday(state.settings.timeZone),
      categoryId: entry.categoryId, merchantText: entry.merchantText, noteText: label(reason ?? 'Reversed by you') }, 'reversal', entry);
    reversed.splits = structuredClone(entry.splits);
    entry.status = 'reversed'; entry.version++; return reversed;
  }
  function importProofs(input: ImportRequest): void {
    account(input.accountId); minor(input.openingMinor); minor(input.closingMinor);
    civilDate(input.fromOn); civilDate(input.toOn);
    if (input.fromOn > input.toOn) reject('Statement dates are reversed');
    if (!input.rows.length || input.rows.length > 10_000) reject('Import must contain 1–10,000 rows');
    let balance = input.openingMinor;
    for (const row of input.rows) {
      civilDate(row.valueOn); minor(row.amountMinor);
      if (row.valueOn < input.fromOn || row.valueOn > input.toOn) reject('Statement row is outside its date range');
      balance = minor(balance + row.amountMinor);
      if (row.balanceMinor !== null && row.balanceMinor !== balance) reject('Statement running balance does not reconcile');
    }
    if (balance !== input.closingMinor) reject('Statement opening balance plus movements does not equal closing balance');
    if (input.proofs.some(proof => !proof.passed)) reject('Resolve failed statement proofs before importing');
  }
  function execute(command: MoneyCommand): MoneyReceipt {
    const { resource, operation, target, patch, expectedVersion } = command;
    state.shoppingList ??= [];
    state.investPlans ??= [];
    state.experiments ??= [];
    const receipt: MoneyReceipt = { operationId: command.operationId, status: 'applied', changed: [], actionNo: sequence + 1, conflict: null };
    const collection = collections[resource];
    const rows = collection ? state[collection] as unknown as { id: string; version?: number; [key: string]: unknown }[] : [];
    const row = resource === 'invest_targets' ? state.investTargets as unknown as { id: string; version: number; [key: string]: unknown } | undefined
      : resource === 'invest_import_batches' ? investmentImports.batches.find(batch => batch.preview.id === target.id)?.preview
        : resource === 'money_receipts' ? documents.find(document => document.id === target.id)
          : resource === 'money_interest_rules' ? interestRules.find(rule => rule.id === target.id) : rows.find(value => value.id === target.id);
    const creates = ['create', 'add', 'create_manual', 'transfer', 'create_transfer', 'prepare', 'record_trade'].includes(operation) || resource === 'invest_targets' && operation === 'set' && !row || resource === 'money_experiments' && operation === 'start';
    if (resource !== 'money_settings' && !creates && !row && operation !== 'revoke_all') reject('The record no longer exists');
    const version = resource === 'money_settings' ? state.settings.version : row?.version ?? 0;
    if (expectedVersion !== version || creates && row) return { ...receipt, status: 'conflict', actionNo: null,
      conflict: { message: 'This record changed. Refresh before saving.', currentVersion: version } };
    const mark = (id = target.id, v = version + 1, res: string = resource) => receipt.changed.push({ resource: res, id, version: v });
    if (resource === 'money_interest_rules' && ['create', 'update'].includes(operation)) {
      if (Object.keys(patch).some(key => !['accountId', 'annualRate', 'compounding', 'dayCount', 'startedOn', 'maturityOn', 'principalMinor'].includes(key))) reject('Unknown interest term.');
      const old = interestRules.find(rule => rule.id === target.id), terms = { ...old, ...patch };
      const holder = account(terms.accountId);
      if (!['fd', 'rd'].includes(holder.kind) || interestRules.some(rule => rule.accountId === holder.id && rule.id !== target.id)) reject('Choose a deposit account without conflicting interest terms.');
      const rawRate: unknown = terms.annualRate;
      const annualRate = Number(rawRate), principalMinor = minor(terms.principalMinor);
      const startedOn = civilDate(String(terms.startedOn)), maturityOn = civilDate(String(terms.maturityOn));
      if (rawRate == null || rawRate === '' || typeof rawRate === 'boolean' || !Number.isFinite(annualRate) || annualRate < 0 || annualRate > 1 || principalMinor <= 0 || maturityOn <= startedOn
        || !['simple', 'annual', 'quarterly', 'monthly'].includes(String(terms.compounding)) || !['actual_365', 'actual_366', 'actual_actual'].includes(String(terms.dayCount))) reject('Enter valid documented deposit terms.');
      const next: DemoInterestRule = { id: target.id, version: version + 1, accountId: holder.id, annualRate, principalMinor, startedOn, maturityOn,
        compounding: terms.compounding as DemoInterestRule['compounding'], dayCount: terms.dayCount as DemoInterestRule['dayCount'] };
      if (old) interestRules[interestRules.indexOf(old)] = next; else interestRules.push(next);
      mark();
    } else if (resource === 'money_experiments' && operation === 'start') {
      const policy = state.policies.find(policy => policy.id === patch.policyId && policy.enabled && policy.effect === 'warn');
      if (!policy || state.experiments.some(experiment => experiment.policyId === policy.id && experiment.status === 'running')) reject('Choose an advisory rule without a running experiment.');
      if (!['before_after', 'abab'].includes(String(patch.design)) || !['category_spend', 'purchase_count'].includes(String(patch.metric))) reject('Choose an experiment design and measure.');
      state.experiments.push({ id: target.id, version: 1, policyId: policy.id, design: patch.design as 'before_after' | 'abab',
        metric: patch.metric as 'category_spend' | 'purchase_count', startedOn: moneyToday(state.settings.timeZone), stoppedOn: null, status: 'running', result: null });
      mark(target.id, 1);
    } else if (resource === 'money_experiments' && operation === 'stop') {
      const experiment = state.experiments.find(experiment => experiment.id === target.id)!;
      if (experiment.status !== 'running') reject('This experiment has already stopped.');
      experiment.status = 'stopped'; experiment.stoppedOn = moneyToday(state.settings.timeZone); experiment.version++; mark(experiment.id, experiment.version);
    } else if (resource === 'invest_plans' && operation === 'create') {
      const draft = demoPlanDraft(patch, moneyToday(state.settings.timeZone));
      state.investPlans.push({ id: target.id, version: 1, watermark: state.watermark, ...draft,
        status: 'proposed', createdAt: now() }); mark(target.id, 1);
    } else if (resource === 'invest_plans' && operation === 'accept') {
      const plan = state.investPlans.find(plan => plan.id === target.id)!;
      if (plan.status !== 'proposed' || plan.watermark !== state.watermark) reject('This plan changed or its evidence is stale. Create a new plan.');
      plan.status = 'accepted'; plan.version++; mark(plan.id, plan.version);
    } else if (resource === 'invest_targets' && operation === 'set') {
      if (row && row.id !== target.id) reject('This allocation record changed. Refresh before saving.');
      const targets = patch.targets;
      if (!targets || typeof targets !== 'object' || Array.isArray(targets)) reject('Set allocation weights');
      const weights = Object.entries(targets as Record<string, unknown>);
      if (!weights.length || weights.some(([asset, weight]) => !['equity', 'debt', 'gold', 'cash'].includes(asset) || typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > 1)
        || Math.abs(weights.reduce((sum, [, weight]) => sum + Number(weight), 0) - 1) > 1e-8) reject('Allocation weights must total 100%');
      const bands = patch.bands ?? {};
      if (!bands || typeof bands !== 'object' || Array.isArray(bands) || Object.values(bands).some(band => !Array.isArray(band) || band.length !== 2 || band.some(value => typeof value !== 'number' || !Number.isFinite(value)) || band[0] < 0 || band[1] > 1 || band[0] > band[1])) reject('Invalid allocation bands');
      state.investTargets = { id: row?.id ?? target.id, version: version + 1, targets: structuredClone(targets) as NonNullable<MoneySnapshot['investTargets']>['targets'],
        bands: structuredClone(bands) as NonNullable<MoneySnapshot['investTargets']>['bands'], includeLocked: patch.includeLocked === true };
      mark(state.investTargets.id, state.investTargets.version);
    } else if (resource === 'money_receipts' && ['commit', 'reject'].includes(operation)) {
      const document = documents.find(document => document.id === target.id)!;
      if (!['parsed', 'failed'].includes(document.status)) reject('This receipt is already resolved.');
      if (operation === 'commit') {
        if (document.status !== 'parsed' || document.proofs.some(proof => !proof.passed)) reject('Resolve the receipt arithmetic first.');
        if (patch.entryId) {
          const entry = state.entries.find(entry => entry.id === patch.entryId);
          if (!entry || entry.status !== 'posted' || entry.kind !== 'expense' || entry.amountMinor !== -document.totalMinor || Math.abs(Date.parse(entry.valueOn) - Date.parse(document.issuedOn)) > 3 * 86_400_000
            || documents.some(other => other.id !== document.id && other.entryId === entry.id)) reject('Choose an unmatched posted purchase with this amount and date.');
          document.entryId = entry.id;
        }
        if (patch.observeSupplies === true) for (const line of document.lines) {
          if (!line.supplyItemId) continue;
          const supply = state.supplies.find(supply => supply.id === line.supplyItemId && !supply.archived && supply.unit.toLowerCase() === line.unit?.toLowerCase()) ?? reject('Choose a supply with the same unit.');
          recordObservation(supply, { on: document.issuedOn, source: 'receipt', kind: 'purchase', quantity: line.quantity ?? '1',
            unitPriceMinor: line.unitPriceMinor, entryId: document.entryId ?? undefined });
          // A historical receipt must not be added again on top of a later physical stock count.
          if (document.issuedOn > supply.observedOn) {
            adjustStock(supply, investmentDecimal(line.quantity ?? '1'));
            supply.version++;
            mark(supply.id, supply.version, 'supply_items');
          }
        }
        document.status = 'committed';
      } else document.status = 'rejected';
      document.version++; mark(document.id, document.version);
      receipt.result = structuredClone(document) as unknown as Record<string, unknown>;
    } else if (resource === 'invest_import_batches' && ['commit', 'reject'].includes(operation)) {
      const batch = investmentImports.batches.find(batch => batch.preview.id === target.id)!;
      if (operation === 'reject') {
        if (!['parsed', 'failed'].includes(batch.preview.status)) reject('This import is already resolved.');
        batch.preview.status = 'rejected'; batch.preview.version++;
      } else {
        commitDemoInvestmentImport(batch, state, investments, investmentImports, now(), (holding, trade) => {
          const nested = execute(makeMoneyCommand('invest_trades', 'record_trade', { holdingId: holding.id, cashAccountId: batch.request.cashAccountId,
            tradeOn: trade.on, units: String(trade.units), price: (trade.priceMinor / 100).toFixed(10).replace(/\.?0+$/, ''), side: trade.side.toLowerCase(), feeMinor: trade.feeMinor }));
          if (nested.status !== 'applied') reject(nested.message ?? 'This trade could not be imported.');
          receipt.changed.push(...nested.changed);
        });
      }
      mark(batch.preview.id, batch.preview.version);
    } else if (resource === 'invest_trades' && operation === 'record_trade') {
      if (investments.trades.some(trade => trade.id === target.id)) reject('This trade already exists.');
      const holding = state.holdings.find(value => value.id === patch.holdingId) ?? reject('Choose an investment holding.');
      const cash = account(patch.cashAccountId);
      if (!['bank', 'cash', 'wallet', 'upi_lite'].includes(cash.kind)) reject('Choose a cash or bank account for settlement.');
      const tradeOn = civilDate(String(patch.tradeOn));
      if (tradeOn > moneyToday(state.settings.timeZone)) reject('Record completed trades only.');
      const result = recordDemoInvestmentTrade(investments, holding, patch, target.id, now());
      const entry = addEntry(crypto.randomUUID(), { accountId: cash.id, amountMinor: result.amountMinor, valueOn: result.on,
        merchantText: holding.label, noteText: `${patch.side === 'buy' ? 'Investment purchase' : 'Investment sale'} · reported trade` }, 'transfer');
      entry.postings[1].bucket = 'investment_asset';
      mark(target.id, 1); mark(holding.id, holding.version, 'invest_holdings'); mark(entry.id, entry.version, 'money_entries');
    } else if (resource === 'money_settings') {
      if (operation !== 'update') reject('Settings only support update');
      let settingsPatch = patch;
      const allowed = ['reserveMinor', 'certainty', 'horizonDays', 'countExpectedIncome', 'blurAmounts', 'hideOnToday', 'retentionYears', 'engine', 'intakeEnabled', 'timeZone', 'remindersEnabled', 'reviewDay', 'upiHandoffCapMinor', 'upiDailyCapMinor'];
      for (const name of Object.keys(patch)) if (!allowed.includes(name)) reject(`Unknown settings field: ${name}`);
      if ('reserveMinor' in patch && minor(patch.reserveMinor) < 0) reject('Reserve must not be negative');
      if ('certainty' in patch && ![90, 95, 99].includes(Number(patch.certainty))) reject('Choose 90%, 95% or 99% certainty');
      if ('retentionYears' in patch && (!Number.isInteger(patch.retentionYears) || Number(patch.retentionYears) < 1 || Number(patch.retentionYears) > 10)) reject('Retention must be 1–10 years');
      if ('horizonDays' in patch && (!Number.isInteger(patch.horizonDays) || Number(patch.horizonDays) < 1 || Number(patch.horizonDays) > 400)) reject('Forecast horizon must be 1–400 days');
      if (patch.engine === 'advanced') reject('The advanced engine needs live quality evidence before promotion');
      for (const name of ['countExpectedIncome', 'blurAmounts', 'hideOnToday', 'intakeEnabled', 'remindersEnabled']) if (name in patch && typeof patch[name] !== 'boolean') reject(`${name} must be a boolean`);
      if ('reviewDay' in patch && patch.reviewDay !== null && (!Number.isInteger(patch.reviewDay) || Number(patch.reviewDay) < 1 || Number(patch.reviewDay) > 31)) reject('Choose a monthly review day from 1 to 31.');
      if ('upiHandoffCapMinor' in patch || 'upiDailyCapMinor' in patch) {
        const single = minor(patch.upiHandoffCapMinor ?? state.settings.upiHandoffCapMinor ?? 1_000_000);
        const daily = minor(patch.upiDailyCapMinor ?? state.settings.upiDailyCapMinor ?? 2_500_000);
        if (single < 1 || single > 1_000_000 || daily < single || daily > 10_000_000) reject('Choose a per-payment cap up to ₹10,000 and a daily cap between that amount and ₹1,00,000.');
        settingsPatch = { ...patch, upiHandoffCapMinor: single, upiDailyCapMinor: daily };
      }
      if (patch.timeZone) new Intl.DateTimeFormat('en', { timeZone: String(patch.timeZone) }).format();
      state.settings = { ...state.settings, ...settingsPatch, version: version + 1 }; mark();
    } else if (resource === 'money_accounts' && operation === 'create') {
      const kind = String(patch.kind) as Account['kind'];
      if (!['bank', 'cash', 'upi_lite', 'credit_card', 'wallet', 'investment', 'loan', 'fd', 'rd', 'ppf', 'epf', 'nps', 'sgb', 'gold_physical', 'receivable', 'payable', 'property', 'other_asset', 'bnpl'].includes(kind)) reject('Choose an account kind');
      const opening = minor(patch.openingBalanceMinor ?? patch.balanceMinor ?? 0);
      const debt = ['credit_card', 'loan', 'bnpl', 'payable'].includes(kind), lock = ['investment', 'fd', 'rd', 'ppf', 'epf', 'nps', 'sgb', 'gold_physical', 'property', 'other_asset'].includes(kind);
      const balance = debt ? -Math.abs(opening) : opening;
      const liquidity = ['instant', 'delayed', 'locked'].includes(String(patch.liquidity)) ? patch.liquidity as Account['liquidity'] : lock ? 'locked' : 'instant';
      const accountRow: Account = { id: target.id, version: 1, label: label(patch.label ?? patch.labelText), kind, mask: patch.mask ? cleanMoneyText(patch.mask, 4) : null,
        currency: 'INR', balanceMinor: 0, availableMinor: 0, includeInAvailable: patch.includeInAvailable === true || (patch.includeInAvailable !== false && !lock && kind !== 'loan'), liquidity,
        grade: 'reported', asOf: now(), coverage: 'Your entries', archived: false, statementDay: null, dueDay: null };
      if (patch.currency !== undefined && patch.currency !== 'INR') reject('Only INR is supported');
      state.accounts.push(accountRow);
      if (balance) addEntry(crypto.randomUUID(), { accountId: target.id, amountMinor: balance, valueOn: patch.openingOn ?? state.asOf.slice(0, 10), merchantText: 'Opening balance' }, 'opening');
      mark(target.id, 1);
    } else if (resource === 'money_accounts' && operation === 'observe_balance') {
      const observed = state.accounts.find(value => value.id === target.id)!;
      const observedMinor = minor(patch.ledgerMinor ?? patch.balanceMinor);
      state.evidence.push({ id: crypto.randomUUID(), kind: 'manual', grade: 'reported', asOf: String(patch.asOf ?? now()),
        label: `Reported balance for ${observed.label}`, accountId: observed.id, hash: null });
      // An observation is evidence of a mismatch, never an invented balancing entry.
      if (observedMinor !== observed.balanceMinor) state.notices.push({ id: `balance:${observed.id}:${sequence}`, label: 'Balance needs reconciliation',
        detail: 'Your reported balance differs from the ledger. Import a statement or add the missing entries.', href: `/money/accounts/${observed.id}`, severity: 'warning' });
      observed.version++; mark(observed.id, observed.version);
    } else if (resource === 'money_entries') {
      if (operation === 'create_manual') { addEntry(target.id, patch); mark(target.id, 1); }
      else if (operation === 'create_transfer' || operation === 'transfer') {
        const from = account(patch.fromAccountId), to = account(patch.toAccountId), amount = minor(patch.amountMinor);
        if (from.id === to.id || amount <= 0) reject('Choose two different accounts and a positive amount');
        const created = addEntry(target.id, { ...patch, accountId: from.id, amountMinor: -amount }, 'transfer');
        created.postings[1].accountId = to.id; created.postings[1].bucket = null; mark(target.id, 1);
      } else if (operation === 'reverse' || operation === 'replace') {
        const original = state.entries.find(value => value.id === target.id)!;
        const reversed = reversal(original, patch.reason ?? patch.reasonText); mark(original.id, original.version); mark(reversed.id, 1);
        if (operation === 'replace') { const replacement = addEntry(crypto.randomUUID(), (patch.replacement as Record<string, unknown>) ?? patch); mark(replacement.id, 1); }
      } else if (operation === 'classify' || operation === 'add_note') {
        const original = state.entries.find(value => value.id === target.id)!;
        if (patch.categoryId && !state.categories.some(category => category.id === patch.categoryId)) reject('Choose a category');
        if (operation === 'classify' && 'categoryId' in patch) original.categoryId = patch.categoryId ? String(patch.categoryId) : null;
        if (patch.noteText !== undefined) original.noteText = cleanMoneyText(patch.noteText);
        if (patch.splits !== undefined) {
          if (!Array.isArray(patch.splits) || patch.splits.length > 100) reject('Invalid category splits');
          const splits = patch.splits.map(value => {
            if (!value || typeof value !== 'object') return reject('Invalid category split');
            const split = value as Record<string, unknown>, amountMinor = minor(split.amountMinor);
            if (!state.categories.some(category => category.id === split.categoryId) || amountMinor * original.amountMinor > 0) reject('Split direction must match the category convention');
            return { categoryId: String(split.categoryId), amountMinor: Math.abs(amountMinor) };
          });
          if (splits.length && splits.reduce((sum, split) => minor(sum + split.amountMinor), 0) !== Math.abs(original.amountMinor)) reject('Splits must equal the entry amount');
          original.splits = splits;
        }
        original.version++; mark(original.id, original.version);
      } else reject('Posted money is immutable; reverse or replace it');
    } else if (resource === 'money_import_batches') {
      const batch = state.imports.find(value => value.id === target.id)!;
      if (operation === 'commit') {
        if (batch.status !== 'parsed' && batch.status !== 'needs_review') reject('This import cannot be committed');
        importProofs(batch);
        if (batch.rows.some(value => value.disposition === 'review')) reject('Resolve rows that need review');
        for (const imported of batch.rows) if (imported.disposition === 'create') {
          const created = addEntry(crypto.randomUUID(), { accountId: batch.accountId, amountMinor: imported.amountMinor, valueOn: imported.valueOn, merchantText: imported.narrationText });
          created.importBatchId = batch.id; created.grade = 'confirmed'; imported.linkedEntryId = created.id; mark(created.id, 1, 'money_entries');
        }
        batch.status = 'committed';
      } else if (operation === 'rollback') {
        if (batch.status !== 'committed') reject('Only a committed import can be rolled back');
        for (const imported of state.entries.filter(entry => entry.importBatchId === batch.id && entry.status === 'posted')) reversal(imported, patch.reason ?? 'Import rolled back');
        batch.status = 'rolled_back';
      } else if (operation === 'resolve') {
        if (batch.status !== 'parsed' && batch.status !== 'needs_review') reject('This import is no longer editable');
        const imported = batch.rows.find(value => value.id === patch.rowId) ?? reject('Choose a statement row');
        if (!['create', 'link', 'ignore'].includes(String(patch.disposition))) reject('Choose create, link or ignore');
        if (patch.disposition === 'link') {
          const linked = state.entries.find(entry => entry.id === patch.entryId && entry.accountId === batch.accountId);
          if (!linked || linked.amountMinor !== imported.amountMinor) reject('The linked entry must have the same account and amount');
          imported.linkedEntryId = linked.id;
        }
        imported.disposition = patch.disposition as 'create' | 'link' | 'ignore';
      } else reject('Unsupported import operation');
      batch.version++; mark(batch.id, batch.version);
    } else if (resource === 'money_decisions' && operation === 'record_outcome') {
      const decision = state.decisions.find(value => value.id === target.id)!;
      const outcome = patch.outcome;
      if (decision.status !== 'chosen' || !outcome || typeof outcome !== 'object' || Array.isArray(outcome) ||
        Object.keys(patch).some(key => key !== 'outcome')) reject('Record an outcome for a chosen decision.');
      const value = outcome as Record<string, unknown>;
      if (Object.keys(value).some(key => !['kind', 'on', 'noteText'].includes(key)) ||
        !['went_ahead', 'skipped', 'changed_plan'].includes(String(value.kind))) reject('Choose what happened after this decision.');
      const on = civilDate(String(value.on));
      if (on < decision.asOf.slice(0, 10) || on > moneyToday(state.settings.timeZone)) reject('Use a completed date after the decision.');
      decision.outcome = { kind: value.kind as 'went_ahead' | 'skipped' | 'changed_plan', on,
        ...(value.noteText == null ? {} : { noteText: cleanMoneyText(value.noteText) }) };
      decision.version++; mark(decision.id, decision.version);
    } else if (resource === 'money_decisions' && operation === 'choose') {
      const decision = state.decisions.find(value => value.id === target.id)!;
      if (Date.parse(decision.expiresAt) <= Date.now() || decision.watermark !== state.watermark) reject('This proof is stale. Recalculate before choosing');
      if (decision.status !== 'evaluated') reject('This decision has already been chosen');
      const option = decision.options.find(value => value.key === patch.chosenKey) ?? reject('Choose an option');
      if (!option.feasible || (option.amountMinor > 0 && decision.rules.some(rule => rule.hard && !rule.passed))) reject('A hard policy blocks this choice');
      decision.chosenKey = option.key; decision.status = 'chosen'; decision.version++; mark(decision.id, decision.version);
      if (patch.saveWishlist === true && ['wait', 'skip'].includes(option.key)) {
        const id = crypto.randomUUID();
        const check = new Date(now()); check.setUTCDate(check.getUTCDate() + 3);
        state.wishlist.push({ id, version: 1, title: decision.title, amountMinor: decision.amountMinor, status: 'waiting', addedOn: now().slice(0, 10), checkOn: check.toISOString().slice(0, 10) });
        mark(id, 1, 'money_wishlist');
      }
    } else if (resource === 'money_proposals' && ['approve', 'accept', 'reject'].includes(operation)) {
      const proposal = state.proposals.find(value => value.id === target.id)!;
      if (proposal.status !== 'pending' || Date.parse(proposal.expiresAt) <= Date.now()) reject('This proposal is no longer pending');
      if (operation !== 'reject' && proposal.snapshotHash !== state.watermark) reject('This proposal is stale. Review an updated proposal');
      if (operation !== 'reject') {
        const effect = proposal.patch;
        if (!['money_policies', 'money_envelopes', 'money_wishlist', 'money_reservations', 'supply_items', 'supply_list_items', 'invest_goals'].includes(String(effect.resource)) ||
          !effect.target || typeof effect.target !== 'object' || typeof (effect.target as Record<string, unknown>).id !== 'string' || !effect.patch || typeof effect.patch !== 'object') reject('This proposal has no supported, reviewable change');
        const applied = execute(makeMoneyCommand(effect.resource as MoneyResource, String(effect.operation), effect.patch as Record<string, unknown>, String((effect.target as Record<string, unknown>).id), Number(effect.expectedVersion)));
        if (applied.status !== 'applied') reject(applied.conflict?.message ?? 'The proposed record changed');
        receipt.changed.push(...applied.changed);
      }
      proposal.status = operation === 'reject' ? 'rejected' : 'accepted'; proposal.version++; mark(proposal.id, proposal.version);
    } else if (resource === 'money_grants' && (operation === 'revoke' || operation === 'revoke_all')) {
      for (const grant of state.connections.filter(value => operation === 'revoke_all' || value.id === target.id)) { grant.revokedAt = now(); grant.version++; mark(grant.id, grant.version); }
    } else if (resource === 'money_grants' && operation === 'create') reject('Connect a signed-in account to issue a live chat credential');
    else if (resource === 'supply_items' && operation === 'observe') {
      const supply = state.supplies.find(value => value.id === target.id)!;
      const submitted = patch.levelState;
      const levelState = submitted === 'enough' || submitted === 'low' || submitted === 'out' ? submitted : undefined;
      if ('levelState' in patch && (!levelState || patch.kind !== 'level'))
        reject('Choose Enough, Low or Finished for a level observation');
      const kind = patch.kind ?? 'count';
      if (kind !== 'count' && kind !== 'level' && kind !== 'purchase' && kind !== 'use' && kind !== 'waste') reject('Choose a stock observation');
      const quantity = levelState ? '0' : String(patch.quantity);
      const observed = investmentDecimal(quantity);
      if (kind === 'purchase' && observed === 0n) reject('Enter a valid stock quantity');
      const on = civilDate(String(patch.observedOn ?? state.asOf.slice(0, 10)));
      recordObservation(supply, { on, kind, quantity, levelState, source: 'reported' });
      if (kind === 'count' || kind === 'level') {
        delete supply.levelEstimate;
        supply.levelState = levelState;
        supply.quantity = levelState ? '' : quantity;
        supply.estimatedQuantity = levelState ? levelState === 'out' ? '0' : '' : quantity;
        supply.observedOn = on; supply.grade = 'reported';
        supply.status = levelState ?? (observed === 0n ? 'out' : Number(quantity) <= supply.reorderAt ? 'low' : 'enough');
      } else adjustStock(supply, kind === 'purchase' ? observed : -observed);
      supply.version++; mark(supply.id, supply.version);
    } else if (resource === 'money_obligations' && (creates || operation === 'update')) {
      const values = safePatch(resource, patch);
      const next = { status: 'scheduled', kind: 'bill', autopay: false, accountId: null, seriesId: null, grade: 'reported', ...row, ...values,
        id: target.id, version: version + 1 } as unknown as MoneySnapshot['obligations'][number];
      if (!next.label || !next.dueOn || !Number.isSafeInteger(next.amountMinor) || next.amountMinor <= 0) reject('Enter a name, payment date and positive amount');
      const issue = cardStatementIssue(next, state.accounts.find(account => account.id === next.accountId), state.asOf.slice(0, 10));
      if (issue) reject(issue);
      if (next.statementOn && state.obligations.some(other => other.id !== next.id && other.accountId === next.accountId && other.statementOn === next.statementOn))
        reject('This card already has a payment for that statement date');
      if (creates) state.obligations.push(next);
      else Object.assign(row!, next);
      mark(next.id, next.version);
    } else if (operation === 'create' || operation === 'add') {
      const values = safePatch(resource, patch), common = { id: target.id, version: 1 };
      if (!collection) reject('Unsupported resource');
      const defaults: Partial<Record<MoneyResource, Record<string, unknown>>> = {
        money_series: { status: 'active', kind: 'expense', cadence: 'monthly', accountId: null },
        money_envelopes: { spentMinor: 0, categoryId: null, hard: false },
        money_policies: { enabled: true, effect: 'warn', kind: 'purchase_cap', categoryId: null, limitMinor: null, days: null },
        money_reservations: { status: 'active', decisionId: null },
        money_wishlist: { status: 'waiting', addedOn: state.asOf.slice(0, 10), checkOn: state.asOf.slice(0, 10) },
        supply_items: { area: 'Home', unit: 'items', quantity: '0', estimatedQuantity: '0', observedOn: state.asOf.slice(0, 10), dailyRate: 0, reorderAt: 1, expiresOn: null, status: 'check', grade: 'reported', archived: false },
        supply_list_items: { supplyId: null, status: 'needed', quantity: '1', neededOn: null },
        invest_goals: { allocatedMinor: 0, monthlyMinor: 0, probability: null, priority: 1 },
        invest_holdings: { units: '1', price: '0', costMinor: 0, valueMinor: 0, grade: 'reported', asOf: now() },
        money_categories: { essential: false },
      };
      if (!defaults[resource]) reject('This resource needs its dedicated command');
      if (!values.label && !values.title) reject('Enter a name');
      if (resource === 'supply_items' && values.quantity !== undefined) {
        const quantity = Number(values.quantity), reorder = Number(values.reorderAt ?? 1);
        if (!Number.isFinite(quantity) || quantity < 0) reject('Enter a non-negative quantity');
        values.estimatedQuantity = String(quantity);
        values.status = quantity === 0 ? 'out' : quantity <= reorder ? 'low' : 'enough';
      }
      rows.push({ ...defaults[resource], ...values, ...common }); mark(target.id, 1);
    } else if (operation === 'update') { Object.assign(row!, safePatch(resource, patch), { version: version + 1 }); mark(); }
    else {
      const transitions: Record<string, Record<string, string | boolean>> = {
        money_obligations: { mark_paid: 'paid', skip: 'skipped' }, money_series: { confirm: 'active', pause: 'paused', end: 'ended' },
        money_reservations: { release: 'released' }, money_wishlist: { mark_bought: 'bought', drop: 'dropped', answer_check: 'ready' },
        money_accounts: { archive: true }, supply_items: { archive: true },
        supply_list_items: { mark_bought: 'bought', dismiss: 'dismissed' },
      };
      const next = transitions[resource]?.[operation];
      if (next === undefined) reject('Unsupported Money operation');
      Object.assign(row!, { [typeof next === 'boolean' ? 'archived' : 'status']: next, version: version + 1 }); mark();
    }
    if (resource === 'money_settings' && state.forecast && Object.keys(patch).every(key => ['certainty', 'blurAmounts', 'hideOnToday'].includes(key))) {
      const forecast = state.forecast;
      const amount = forecast.safeToSpend.find(bound => bound.certainty === state.settings.certainty)?.amountMinor;
      state.watermark = `demo:${++sequence}`;
      state.forecast = { ...forecast, watermark: state.watermark };
      if (state.safeToSpend && amount !== undefined) {
        state.safeToSpend = { ...state.safeToSpend, value: amount, basis: [state.watermark] };
        state.todayAllowance = moneyFact(pacedAllowance(amount, forecast.points[0].date, forecast.horizonOn), forecast.asOf, 'estimated');
      }
    }
    else if (['money_decisions', 'money_grants', 'invest_plans', 'money_experiments'].includes(resource)) sequence++;
    else recalculate();
    return receipt;
  }
  const api: MoneyApi = {
    mode: 'demo', async snapshot() { return structuredClone(state); },
    async stockActivity(itemId, goals) {
      const item = state.supplies.find(row => row.id === itemId && !row.archived);
      const today = localWallParts(state.asOf, state.settings.timeZone).day;
      return item ? structuredClone(localActivity(item, observationHistory(item), today, usage[item.id], goals)) : null;
    },
    async recordStock(itemId, expected, operationId, command) {
      const item = state.supplies.find(row => row.id === itemId && !row.archived);
      if (!item || item.version !== expected || !uuid.test(operationId)) return false;
      const today = localWallParts(state.asOf, state.settings.timeZone).day;
      const journal = usage[itemId] ?? { annotations: {} };
      if (!applyLocalStock(item, journal, today, command, observationHistory(item),
        (kind, quantity) => recordObservation(item, { on: today, kind, quantity: String(quantity), source: 'reported' }),
        quantity => adjustStock(item, BigInt(Math.round(quantity * 1e10))))) return false;
      usage[itemId] = journal;
      state.watermark = `demo:${++sequence}`;
      save();
      return true;
    },
    async supplyHistory(itemId) {
      const item = state.supplies.find(row => row.id === itemId && !row.archived);
      return item ? structuredClone(observationHistory(item).slice(0,24)) : [];
    },
    async savedDecisionOptions(kind) {
      return structuredClone(savedOptions.filter(row => !kind || (row.kind === 'route') === (kind === 'transport')));
    },
    async saveDecisionOption(draft, expectedVersion = 0) {
      const existing = savedOptions.find(row => row.id === draft.id);
      if ((existing?.version ?? 0) !== expectedVersion) reject('The saved option changed. Reload it before editing.');
      if (!existing && savedOptions.length >= 40) reject('Archive a saved option before adding another.');
      const amountMinor = minor(draft.amountMinor);
      if (!['nearby', 'delivery', 'cook', 'route'].includes(draft.kind) || amountMinor < 0 || !Number.isInteger(draft.minutes) || draft.minutes < 1 || draft.minutes > 360) reject('Enter a price and time for this saved option.');
      if (draft.kind === 'cook') {
        const ingredients = draft.ingredients ?? [];
        if (amountMinor || !ingredients.length || ingredients.length > 12 || new Set(ingredients.map(row => row.itemId)).size !== ingredients.length || ingredients.some(row =>
          !state.supplies.some(item => item.id === row.itemId && !item.archived) || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,10})?$/.test(row.quantity) || Number(row.quantity) <= 0 ||
          minor(row.replacementMinor) < 0 || row.topUpMinor !== undefined && minor(row.topUpMinor) < 0)) reject('Enter tracked ingredients and nonnegative recipe costs.');
        minor(ingredients.reduce((total, row) => total + row.replacementMinor, 0));
        minor(ingredients.reduce((total, row) => total + (row.topUpMinor ?? 0), 0));
      }
      const saved = { ...structuredClone(draft), id: existing?.id ?? draft.id ?? crypto.randomUUID(),
        label: label(draft.label), amountMinor, version: expectedVersion + 1, asOf: now() };
      savedOptions = [saved, ...savedOptions.filter(row => row.id !== saved.id)];
      state.watermark = `demo:${++sequence}`; save(); return structuredClone(saved);
    },
    async archiveDecisionOption(id, expectedVersion) {
      if (savedOptions.find(row => row.id === id)?.version !== expectedVersion) reject('The saved option changed. Reload it before archiving.');
      savedOptions = savedOptions.filter(row => row.id !== id);
      state.watermark = `demo:${++sequence}`; save();
    },
    async travelOutcome(decisionId): Promise<TravelOutcomeContext | null> {
      const decision = state.decisions.find(row => row.id === decisionId && row.kind === 'transport' && row.status === 'chosen');
      const selected = decision?.options.find(row => row.key === decision.chosenKey && row.feasible);
      if (!selected?.travel) return null;
      const routeId = selected.travel.presetVersion && selected.key.startsWith('saved-') ? selected.key.slice(6) : null;
      return structuredClone({ routeId, routeVersion: routeId ? selected.travel.presetVersion ?? null : null,
        timeZone: travelZones[decisionId] ?? state.settings.timeZone,
        legTypes: routeId ? selected.travel.legKinds ?? [] : [], outcome: travelOutcomes[decisionId] ?? null });
    },
    async saveTravelOutcome(decisionId, draft, expectedVersion = 0) {
      const context = await api.travelOutcome(decisionId);
      const decision = state.decisions.find(row => row.id === decisionId);
      if (!context || !decision || (travelOutcomes[decisionId]?.version ?? 0) !== expectedVersion) reject('Choose a current completed trip before saving.');
      const depart = Date.parse(draft.departedAt), arrive = Date.parse(draft.arrivedAt), elapsed = (arrive - depart) / 60000;
      const hasOffset = (value: string) => /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
      if (!hasOffset(draft.departedAt) || !hasOffset(draft.arrivedAt) || !Number.isFinite(elapsed) || elapsed <= 0 || elapsed > 720 ||
        depart < Date.parse(decision.asOf) || arrive > Date.now()) reject('Enter actual travel times after the decision and within 12 hours.');
      const localDate = localWallParts(draft.departedAt, context.timeZone).day;
      if (decision.neededOn && decision.neededOn !== localDate) reject('Record the selected trip on its travel date.');
      const legs = draft.legs ?? [];
      if (legs.length > 12 || new Set(legs.map(leg => leg.index)).size !== legs.length || legs.reduce((total, leg) => total + leg.minutes, 0) > elapsed || legs.some(leg => {
        const delay = leg.delayMinutes;
        return !Number.isInteger(leg.index) || !context.legTypes[leg.index] || !Number.isInteger(leg.minutes * 10) || leg.minutes < 0 || leg.minutes > 720 ||
          (leg.delayed !== undefined || delay !== undefined) && context.legTypes[leg.index] !== 'ride' ||
          delay !== undefined && (!Number.isInteger(delay * 10) || delay < 0 || delay > leg.minutes || (leg.delayed === false && delay > 0) || (leg.delayed === true && delay === 0));
      })) reject('Enter only measured route legs and delays within the trip duration.');
      const outcome: TravelOutcome = { ...structuredClone(draft), legs: structuredClone(legs), grade: 'reported', version: expectedVersion + 1, id: decisionId, asOf: now() };
      travelOutcomes[decisionId] = outcome;
      state.watermark = `demo:${++sequence}`; save(); return structuredClone(outcome);
    },
    async accrualInputs() { return demoAccrualInputs(state, interestRules, investmentImports); },
    async essentialsSummary() { return demoEssentialsSummary(state); },
    async preferences(enabled) {
      if (enabled !== undefined) { if (typeof enabled !== 'boolean') reject('Preference consent must be explicit.'); preferencesEnabled = enabled; save(); }
      return { enabled: preferencesEnabled, meal: { observations: 0, revealedMinorPerMinute: null }, transport: { observations: 0, revealedMinorPerMinute: null }, statedOrder: structuredClone(statedOrder) };
    },
    async setPreferenceOrder(kind, order) {
      if (!validPreferenceOrder(order) || !['meal', 'transport'].includes(kind)) reject('Order the four factors or clear the order.');
      statedOrder[kind] = [...order];
      state.watermark = `demo:${++sequence}`; save(); return api.preferences();
    },
    async command(command) {
      if (!uuid.test(command.operationId) || !uuid.test(command.target?.id) || command.schemaVersion !== 1 || !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 0) reject('Invalid Money command envelope');
      const allowed = ['operationId', 'schemaVersion', 'resource', 'operation', 'target', 'expectedVersion', 'patch'];
      if (Object.keys(command).some(name => !allowed.includes(name))) reject('Unknown command envelope field');
      const fingerprint = canonical(command), existing = receipts.get(command.operationId);
      if (existing) return existing.fingerprint === fingerprint ? structuredClone(existing.receipt) : {
        operationId: command.operationId, status: 'conflict', changed: [], actionNo: null, conflict: { message: 'This operation ID was already used for a different request' } };
      const before = structuredClone(state), beforeInvestments = structuredClone(investments), beforeImports = structuredClone(investmentImports), beforeDocuments = structuredClone(documents), beforeSupplyObservations = structuredClone(supplyObservations), beforeInterestRules = structuredClone(interestRules), beforeSequence = sequence;
      let receipt: MoneyReceipt;
      try { receipt = execute(command); }
      catch (error) { state = before; investments = beforeInvestments; investmentImports = beforeImports; documents = beforeDocuments; supplyObservations = beforeSupplyObservations; interestRules = beforeInterestRules; sequence = beforeSequence; receipt = { operationId: command.operationId, status: 'rejected', changed: [], actionNo: null, conflict: null, message: error instanceof Error ? error.message : 'Money command rejected' }; }
      receipts.set(command.operationId, { fingerprint, receipt }); save(); return structuredClone(receipt);
    },
    async listEntries(query) { return entriesPage(state.entries, query); },
    async getEntry(id) { return structuredClone(state.entries.find(row => row.id === id) ?? null); },
    async investReport(holdingId, fromOn, toOn) { return readDemoInvestmentReport(investments, state.holdings, holdingId, fromOn, toOn); },
    async previewInvestmentImport(request) { const result = previewDemoInvestmentImport(request, state, investmentImports, now()); save(); return result; },
    async previewReceipt(request) {
      const existing = documents.find(document => document.fileHash === request.fileHash); if (existing) return structuredClone(existing);
      civilDate(request.issuedOn);
      const totalMinor = minor(request.totalMinor), taxMinor = minor(request.taxMinor ?? 0), discountMinor = minor(request.discountMinor ?? 0);
      if (!/^[a-f0-9]{64}$/.test(request.fileHash) || request.issuedOn > moneyToday(state.settings.timeZone) || totalMinor <= 0 || taxMinor < 0 || discountMinor < 0 || request.lines.length < 1 || request.lines.length > 80) reject('Enter a completed receipt with 1–80 lines.');
      let sum = 0, badRow: number | undefined;
      const lines = request.lines.map((line, index) => {
        const amount = minor(line.lineMinor), quantity = investmentDecimal(line.quantity ?? '1');
        if (amount < 0 || quantity <= 0n || !cleanMoneyText(line.nameText, 120)) reject('Enter valid receipt line quantities and amounts.');
        sum = minor(sum + amount);
        const unit = cleanMoneyText(line.unit ?? 'piece', 24);
        if (line.unitPriceMinor !== undefined && (minor(line.unitPriceMinor) < 0 || Math.abs(moneyRound(Number(quantity) / 1e10 * line.unitPriceMinor) - amount) > 100)) badRow ??= index + 1;
        if (line.supplyItemId && !state.supplies.some(supply => supply.id === line.supplyItemId && !supply.archived && supply.unit.toLowerCase() === unit.toLowerCase())) reject('Choose a supply that uses the receipt unit.');
        return { ...line, nameText: cleanMoneyText(line.nameText, 120), unit, quantity: decimalText(quantity), lineMinor: amount };
      });
      const passed = badRow === undefined && Math.abs(minor(sum + taxMinor - discountMinor) - totalMinor) <= 100;
      const document: typeof documents[number] = { id: crypto.randomUUID(), version: 1, fileHash: request.fileHash, issuedOn: request.issuedOn,
        merchantText: label(request.merchantText), totalMinor, taxMinor, discountMinor, currency: 'INR', grade: 'reported', status: passed ? 'parsed' : 'failed', entryId: null,
        proofs: [{ key: 'P12', label: 'Receipt total', passed, detail: 'Receipt lines, tax and discount must agree within ₹1.', row: badRow }], createdAt: now(), lines };
      documents.push(document); save(); return structuredClone(document);
    },
    async startKiteSync() { return reject('Sign in with a configured investment account to connect Kite.'); },
    async kiteSyncStatus() { return null; },
    async kitePublicKey() { return reject('Connect a signed-in account to prepare a live Kite basket.'); },
    async kitePlanDecision(planId) {
      const plan = state.investPlans?.find(plan => plan.id === planId);
      if (!plan || plan.status !== 'accepted' || plan.watermark !== state.watermark) reject('Accept a current plan before reviewing a handoff.');
      let amountMinor = 0;
      for (const leg of plan.legs) {
        if (!('symbol' in leg)) reject('Choose individual delivery orders before preparing a broker basket.');
        if (leg.side === 'BUY') amountMinor = minor(amountMinor + minor(leg.quantity * leg.priceMinor));
      }
      const proof = await api.evaluate({ kind: 'purchase', title: 'Review accepted investment plan', amountMinor });
      const saved = state.decisions.find(decision => decision.id === proof.id)!;
      saved.kind = 'rebalance'; saved.evidenceIds = [plan.id]; save(); return structuredClone(saved);
    },
    async getImport(id, after) {
      const batch = state.imports.find(row => row.id === id); if (!batch) return null;
      const offset = after ? Number(after) : 0;
      if (!Number.isSafeInteger(offset) || offset < 0) reject('Invalid import cursor');
      return { ...structuredClone(batch), rows: structuredClone(batch.rows.slice(offset, offset + 50)), nextCursor: offset + 50 < batch.rows.length ? String(offset + 50) : null,
        summary: { rowCount: batch.rows.length, creditMinor: batch.rows.reduce((sum, row) => minor(sum + Math.max(0, row.amountMinor)), 0),
          debitMinor: batch.rows.reduce((sum, row) => minor(sum + Math.max(0, -row.amountMinor)), 0),
          linkedCount: batch.rows.filter(row => row.disposition === 'link').length, newCount: batch.rows.filter(row => row.disposition === 'create').length,
          ignoredCount: batch.rows.filter(row => row.disposition === 'ignore').length, reviewCount: batch.rows.filter(row => row.disposition === 'review').length } };
    },
    async evaluate(request: EvaluateRequest) {
      const amount = minor(request.amountMinor); if (amount < 0) reject('Purchase amount must not be negative');
      const safe = state.safeToSpend?.value ?? null;
      const supply = state.supplies.find(row => row.id === request.supplyId);
      const today = moneyToday(state.settings.timeZone);
      const eligibleEnvelopes = state.envelopes.filter(row => (!row.categoryId || row.categoryId === request.categoryId) && withinEnvelope(row.period, today, today));
      // Every hard envelope must allow the purchase, including global and weekly budgets.
      const hardEnvelopes = eligibleEnvelopes.filter(row => row.hard);
      const envelope = (hardEnvelopes.length ? hardEnvelopes : eligibleEnvelopes).sort((a, b) => (a.budgetMinor - a.spentMinor) - (b.budgetMinor - b.spentMinor))[0];
      const policies = state.policies.filter(row => row.enabled && (!row.categoryId || row.categoryId === request.categoryId));
      const hardCap = Math.min(...policies.filter(row => row.effect === 'block' && row.kind === 'purchase_cap' && row.limitMinor !== null).map(row => row.limitMinor!));
      const evaluatedAt = now(), id = request.decisionId ?? crypto.randomUUID();
      const old = state.decisions.find(row => row.id === id);
      if (old?.status === 'chosen') reject('A chosen proof is immutable. Start a new decision.');
      const savedIds = request.savedOptionIds ?? [];
      if (savedIds.length + (request.options?.length ?? 0) > 6 || new Set(savedIds).size !== savedIds.length ||
        new Set(request.options?.map(option => option.key)).size !== (request.options?.length ?? 0) || request.options?.some(option => option.key.startsWith('saved-'))) reject('Use up to six distinct options.');
      const selected = savedIds.map(optionId => {
        const option = savedOptions.find(row => row.id === optionId);
        if (!option || request.kind === 'purchase' || (option.kind === 'route') !== (request.kind === 'transport')) reject('One of the saved options is no longer available.');
        const resolved = resolveDemoDecisionOption(option, state.supplies, today, request.departureMinute);
        return option.kind === 'route' ? { ...resolved, routeSamples: routeSamples(option, evaluatedAt) } : resolved;
      });
      const context: MoneyEvaluationContext = {
        input: { amountMinor: amount, safeToSpendMinor: safe === null ? null : Math.min(safe, hardCap),
          envelopeRemainingMinor: envelope ? envelope.budgetMinor - envelope.spentMinor : undefined,
          envelopeHard: envelope?.hard, blocked: amount > hardCap, replacement: request.replacement,
          questionsAvailable: request.usableCount === undefined,
          waitingDays: policies.filter(row => row.kind === 'cooldown' && row.days).reduce((days, row) => Math.max(days, row.days!), 0) },
        title: label(request.title), asOf: evaluatedAt, watermark: state.watermark, savedOptions: selected,
        preference: request.kind !== 'purchase' && statedOrder[request.kind].length
          ? { ...preferencePrior(4, statedOrder[request.kind]), statedOrder: statedOrder[request.kind] } : null,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), grade: 'estimated',
        facts: [{ label: 'Available now', fact: state.availableNow }, { label: 'Protected reserve', fact: moneyFact(state.settings.reserveMinor, evaluatedAt, 'reported') },
          ...(safe === null ? [] : [{ label: 'Current spending limit', fact: moneyFact(safe, evaluatedAt, 'estimated') }])] as MoneyEvaluationContext['facts'],
        stock: supply && (supply.levelState || Number.isSafeInteger(Number(supply.quantity))) ? { quantity: supply.levelState ? null : Number(supply.quantity),
          ageDays: Math.max(0, Math.floor((Date.parse(moneyToday(state.settings.timeZone)) - Date.parse(supply.observedOn)) / 86400000)),
          dailyRate: supply.dailyRate, minimum: Math.floor(supply.reorderAt) + 1, grade: supply.grade,
          shape: 5, rate: 5 / Math.max(.001, supply.dailyRate) } : null,
      };
      const generated = buildMoneyProof(request, context);
      const proof: ProofCard = { ...generated, id, version: (old?.version ?? 0) + 1, code: `D-${state.decisions.length + (old ? 0 : 1)}`,
        kind: request.kind, currency: 'INR', status: 'evaluated', engine: 'simple', policyVersion: 'money-native-1', verdict: generated.verdict as ProofCard['verdict'],
        assumptions: ['Synthetic demo evaluation; no payment or return guarantee.', ...generated.assumptions] };
      if (old) state.decisions[state.decisions.indexOf(old)] = proof; else state.decisions.push(proof);
      if (request.kind === 'transport') travelZones[id] = state.settings.timeZone;
      save(); return structuredClone(proof);
    },
    async previewImport(request) {
      importProofs(request);
      const existing = state.imports.find(row => row.accountId === request.accountId && row.fileHash === request.fileHash);
      if (existing) return structuredClone(existing);
      const batch: ImportBatch = { ...structuredClone(request), id: crypto.randomUUID(), version: 1, createdAt: now(), status: request.rows.some(row => row.disposition === 'review') ? 'needs_review' : 'parsed' };
      state.imports.push(batch); save(); return structuredClone(batch);
    },
    async exportAll() { return JSON.stringify({ schemaVersion: 1, exportedAt: now(), ...state, preferencesEnabled, statedOrder, interestRules, investmentReport: investments, investmentImports, receipts: documents, savedOptions, travelOutcomes }, null, 2); },
    async grantAudit() { return []; },
  };
  return api;
}

export { makeMoneyCommand };
