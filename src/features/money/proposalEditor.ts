import { getMoneyApi } from '../../data/money';
import type { Category, MoneyCommand, MoneyProposal, MoneyResource, MoneySnapshot } from '../../data/money/contract';
import { getMoneyOwnerSession } from '../../data/money/session';
import { makeMoneyCommand, minor } from '../../data/money/value';
import { parseRupees } from './format';
import { keepsClassificationDetails } from './reviewClassification';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const resources = new Set<MoneyResource>(['money_entries', 'money_policies', 'money_envelopes', 'invest_goals',
  'money_reservations', 'money_wishlist', 'supply_items', 'supply_list_items', 'money_series', 'invest_targets', 'invest_plans']);
const liveKinds = new Set(['categorise', 'rule', 'envelope', 'goal', 'targets', 'plan', 'supply_item', 'series_confirm', 'reconcile_explain', 'merge_counterparty']);

export function proposalEditorSeed(proposal: MoneyProposal) {
  const source = proposal.patch;
  if (liveKinds.has(proposal.kind) && !source.resource) {
    const values = { ...object(proposal.kind === 'series_confirm' ? source.edits : source) };
    delete values.expectedVersion;
    delete values.reconciliationId;
    return { values, replacement: true as const };
  }
  const resource = source.resource as MoneyResource;
  if (!resources.has(resource)) return null;
  const operation = typeof source.operation === 'string' ? source.operation : proposal.kind === 'targets' ? 'set' :
    proposal.kind === 'series_confirm' ? 'confirm' : 'create';
  // Editing never opens execution, brokerage, grants, or any external handoff.
  if (!['create', 'create_manual', 'add', 'update', 'set', 'confirm'].includes(operation)) return null;
  const values = { ...object(source.patch ?? (proposal.kind === 'series_confirm' ? source.edits : source)) };
  if (proposal.kind === 'targets') delete values.expectedVersion;
  if (proposal.kind === 'envelope') {
    if ('name' in values) { values.label = values.name; delete values.name; }
    if ('limitMinor' in values) { values.budgetMinor = values.limitMinor; delete values.limitMinor; }
    if ('hardness' in values) { values.hard = values.hardness === 'hard'; delete values.hardness; }
  }
  if (proposal.kind === 'goal' && 'name' in values) { values.label = values.name; delete values.name; }
  if (proposal.kind === 'supply_item' && 'nameText' in values) { values.label = values.nameText; delete values.nameText; }
  const target = object(source.target);
  return { resource, operation, values, replacement: false as const, id: typeof target.id === 'string' ? target.id :
    proposal.kind === 'series_confirm' && typeof source.seriesId === 'string' ? source.seriesId : undefined,
  version: typeof source.expectedVersion === 'number' ? source.expectedVersion : 0 };
}

export const proposalFieldLabel = (key: string) => ({ amountMinor: 'Amount (₹)', limitMinor: 'Limit (₹)', budgetMinor: 'Budget (₹)',
  targetMinor: 'Target (₹)', allocatedMinor: 'Allocated (₹)', monthlyMinor: 'Monthly amount (₹)', accountId: 'Account', categoryId: 'Category',
  dueOn: 'Due date', nextOn: 'Next date', checkOn: 'Check date', targetOn: 'Target date', valueOn: 'Date', noteText: 'Note', merchantText: 'Merchant',
}[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()));

export function editedProposalCommands(proposal: MoneyProposal, values: Record<string, unknown>, mode: 'demo' | 'live' = 'live'): MoneyCommand[] | null {
  const seed = proposalEditorSeed(proposal);
  if (!seed || Object.keys(values).some(key => !(key in seed.values))) return null;
  // Claim the original with its server-side version check before any effect.
  // A competing approval must stop the whole edit. Live edits then use the
  // ordinary proposal transaction; a failed approval leaves the edited proposal
  // pending, with its complete evidence available for a fresh review.
  const resolve = makeMoneyCommand('money_proposals', 'reject', {}, proposal.id, proposal.version);
  if (seed.replacement) {
    if (mode !== 'live') return null;
    const payload: Record<string, unknown> = proposal.kind === 'series_confirm' ? { ...proposal.patch, edits: values } : { ...proposal.patch, ...values };
    if (proposal.kind === 'categorise') {
      const original = new Set(categorisationItems(proposal).map(item => Number(item.entryNo)));
      if (!Array.isArray(payload.items) || !payload.items.length || new Set(payload.items.map(item => object(item).entryNo)).size !== payload.items.length ||
        payload.items.some(value => !original.has(Number(object(value).entryNo)) || !Array.isArray(object(value).splits))) return null;
    }
    const citations = object(proposal).citations;
    const create = makeMoneyCommand('money_proposals', 'create', { kind: proposal.kind, title: proposal.title, reason: proposal.reason, payload,
      ...(Array.isArray(citations) ? { citations } : {}) });
    return [resolve, create, makeMoneyCommand('money_proposals', 'approve', {}, create.target.id, 1)];
  }
  // The synthetic demo's older proposal wire shape is not a live API contract.
  return mode === 'demo' ? [resolve, makeMoneyCommand(seed.resource, seed.operation, { ...seed.values, ...values }, seed.id, seed.version)] : null;
}

type LedgerSplit = { categoryId: string; amountBaseMinor: number; noteText?: string; tags: string[] };
export type CategorisationPart = Omit<LedgerSplit, 'amountBaseMinor'> & { id: number; amount: string };
export type CategorisationEntry = { entryNo: number; title: string; splitTotal: number; parts: CategorisationPart[]; included: boolean };
type SourceEntry = { entryNo: number; title: string; splits: unknown };

function categorisationItems(proposal: MoneyProposal) {
  return Array.isArray(proposal.patch.items) ? proposal.patch.items.map(object) : [];
}

function ledgerSplit(value: unknown): LedgerSplit {
  const row = object(value);
  if (typeof row.categoryId !== 'string' || (row.tags != null && (!Array.isArray(row.tags) || row.tags.some(tag => typeof tag !== 'string'))) ||
    (row.noteText != null && typeof row.noteText !== 'string')) throw new Error('An entry has an unreadable classification.');
  return { categoryId: row.categoryId, amountBaseMinor: minor(row.amountBaseMinor ?? row.amountMinor),
    ...(typeof row.noteText === 'string' ? { noteText: row.noteText } : {}), tags: (row.tags as string[] | undefined) ?? [] };
}

export function categorisationDraft(proposal: MoneyProposal, categories: Category[], entries: readonly SourceEntry[]): CategorisationEntry[] {
  return categorisationItems(proposal).map(item => {
    const entryNo = Number(item.entryNo);
    const entry = entries.find(row => row.entryNo === entryNo);
    if (!entry || !Array.isArray(entry.splits) || !entry.splits.length) throw new Error('An entry in this proposal is unavailable.');
    const recorded = entry.splits.map(ledgerSplit);
    const proposed = Array.isArray(item.splits) ? item.splits.map(ledgerSplit) : [];
    const suggestedCategory = categories.find(category => object(category).key === item.categoryKey && typeof item.categoryKey === 'string');
    const splitTotal = minor(Number(recorded.reduce((sum, part) => sum + BigInt(part.amountBaseMinor), 0n)));
    if (!splitTotal) throw new Error('This entry has no amount to categorise.');
    // Keep separately recorded parts when the proposal would collapse them.
    const parts = Array.from({ length: Math.max(recorded.length, proposed.length) }, (_, index) => {
      const current = recorded[index];
      const suggestion = proposed[index];
      const amountMinor = (proposed.length >= recorded.length ? suggestion : current).amountBaseMinor;
      const tags = [...new Set([...(current?.tags ?? []), ...(suggestion?.tags ?? [])])];
      const noteText = [...new Set([current?.noteText, suggestion?.noteText].filter(Boolean))].join(' · ');
      if (tags.length > 10 || noteText.length > 2_000) throw new Error('The proposed split has more notes or tags than can be saved together.');
      return { id: index, categoryId: suggestion?.categoryId ?? suggestedCategory?.id ?? current.categoryId,
        amount: String(amountMinor * Math.sign(splitTotal) / 100), ...(noteText ? { noteText } : {}), tags };
    });
    return { entryNo, title: entry.title, splitTotal, parts, included: true };
  });
}

export function categorisationPayload(entries: readonly CategorisationEntry[], categories: Category[]) {
  const items = entries.filter(entry => entry.included).map(entry => {
    if (!entry.parts.length || entry.parts.length > 50) throw new Error('Use between 1 and 50 parts per entry.');
    const splits = entry.parts.map(({ categoryId, amount, noteText, tags }) => {
      const amountMinor = parseRupees(amount);
      if (amountMinor === null || !categories.some(category => category.id === categoryId)) throw new Error('Choose a category and an amount for each part.');
      return { categoryId, amountBaseMinor: amountMinor * Math.sign(entry.splitTotal), ...(noteText ? { noteText } : {}), tags };
    });
    if (splits.reduce((sum, part) => sum + BigInt(part.amountBaseMinor), 0n) !== BigInt(entry.splitTotal))
      throw new Error(`The parts for entry ${entry.entryNo} must add up to the entry total.`);
    return { entryNo: entry.entryNo, splits };
  });
  if (!items.length) throw new Error('Choose at least one entry.');
  if (new TextEncoder().encode(JSON.stringify({ items })).length > 11_000) throw new Error('Choose fewer entries for this edit.');
  return { items };
}

async function readCategorisationSources(proposal: MoneyProposal, snapshot: MoneySnapshot) {
  const entryNos = categorisationItems(proposal).map(item => Number(item.entryNo));
  if (!entryNos.length || entryNos.length > 50 || new Set(entryNos).size !== entryNos.length || entryNos.some(value => !Number.isSafeInteger(value) || value < 1))
    throw new Error('This proposal does not have a valid list of entries.');
  const session = await getMoneyOwnerSession();
  const found = await session.client.from('money_entries').select('id,entry_no,version,status,kind,merchant_text')
    .eq('user_id', session.owner).in('entry_no', entryNos);
  session.assertCurrent();
  if (found.error || found.data?.length !== entryNos.length) throw new Error('Could not load the entries in this proposal.');
  const classifications = await session.client.from('money_classifications').select('id,entry_id,version,splits')
    .eq('user_id', session.owner).in('entry_id', found.data.map(row => row.id));
  session.assertCurrent();
  const complete = classifications.data;
  if (classifications.error || !complete || complete.length !== entryNos.length) throw new Error('Could not load the complete classifications.');
  const entries = found.data.map(row => {
    const classification = complete.find(record => record.entry_id === row.id);
    const known = snapshot.entries.find(entry => entry.id === row.id);
    if (!classification || row.status !== 'posted' || ['refund', 'reversal'].includes(row.kind) || (known &&
      (known.version !== row.version || known.classificationId !== classification.id || known.classificationVersion !== classification.version)))
      throw new Error('An entry changed. Refresh before editing this proposal.');
    return { entryNo: Number(row.entry_no), title: known?.merchantText || row.merchant_text || `Entry ${row.entry_no}`, splits: classification.splits };
  });
  const fresh = await getMoneyApi().snapshot();
  session.assertCurrent();
  if (fresh.watermark !== proposal.snapshotHash || snapshot.watermark !== proposal.snapshotHash ||
    !fresh.proposals.some(row => row.id === proposal.id && row.version === proposal.version && row.status === 'pending'))
    throw new Error('Money figures changed. Refresh before editing this proposal.');
  return { entries, sourceHash: fresh.watermark };
}

export async function readCategorisationProposal(proposal: MoneyProposal, snapshot: MoneySnapshot) {
  const { entries, sourceHash } = await readCategorisationSources(proposal, snapshot);
  return { entries: categorisationDraft(proposal, snapshot.categories, entries), sourceHash };
}

export async function canApproveOriginalCategorisation(proposal: MoneyProposal, snapshot: MoneySnapshot) {
  const { entries } = await readCategorisationSources(proposal, snapshot);
  return categorisationItems(proposal).every(item => {
    const splits = entries.find(entry => entry.entryNo === Number(item.entryNo))?.splits;
    return Array.isArray(splits) && keepsClassificationDetails(splits.map(ledgerSplit),
      Array.isArray(item.splits) ? item.splits.map(ledgerSplit) : undefined);
  });
}
