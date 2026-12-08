import type { MoneyCommand, MoneyProposal, MoneyResource } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const resources = new Set<MoneyResource>(['money_entries', 'money_policies', 'money_envelopes', 'invest_goals',
  'money_reservations', 'money_wishlist', 'supply_items', 'supply_list_items', 'money_series', 'invest_targets', 'invest_plans']);
const liveKinds = new Set(['rule', 'envelope', 'goal', 'targets', 'plan', 'supply_item', 'series_confirm', 'reconcile_explain', 'merge_counterparty']);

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
    const payload = proposal.kind === 'series_confirm' ? { ...proposal.patch, edits: values } : { ...proposal.patch, ...values };
    const create = makeMoneyCommand('money_proposals', 'create', { kind: proposal.kind, title: proposal.title, reason: proposal.reason, payload });
    return [resolve, create, makeMoneyCommand('money_proposals', 'approve', {}, create.target.id, 1)];
  }
  // The synthetic demo's older proposal wire shape is not a live API contract.
  return mode === 'demo' ? [resolve, makeMoneyCommand(seed.resource, seed.operation, { ...seed.values, ...values }, seed.id, seed.version)] : null;
}
