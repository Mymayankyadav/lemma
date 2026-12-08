import type { MoneyCommand, MoneyProposal, MoneyResource } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const resources = new Set<MoneyResource>(['money_entries', 'money_policies', 'money_envelopes', 'invest_goals',
  'money_reservations', 'money_wishlist', 'supply_items', 'supply_list_items', 'money_series', 'invest_targets', 'invest_plans']);
const kinds: Record<string, MoneyResource> = { rule: 'money_policies', envelope: 'money_envelopes', goal: 'invest_goals',
  targets: 'invest_targets', plan: 'invest_plans', supply_item: 'supply_items', series_confirm: 'money_series' };

export function proposalEditorSeed(proposal: MoneyProposal) {
  const source = proposal.patch;
  const resource = (source.resource ?? kinds[proposal.kind]) as MoneyResource;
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
  return { resource, operation, values, id: typeof target.id === 'string' ? target.id :
    proposal.kind === 'series_confirm' && typeof source.seriesId === 'string' ? source.seriesId : undefined,
  version: typeof source.expectedVersion === 'number' ? source.expectedVersion : 0 };
}

export const proposalFieldLabel = (key: string) => ({ amountMinor: 'Amount (₹)', limitMinor: 'Limit (₹)', budgetMinor: 'Budget (₹)',
  targetMinor: 'Target (₹)', allocatedMinor: 'Allocated (₹)', monthlyMinor: 'Monthly amount (₹)', accountId: 'Account', categoryId: 'Category',
  dueOn: 'Due date', nextOn: 'Next date', checkOn: 'Check date', targetOn: 'Target date', valueOn: 'Date', noteText: 'Note', merchantText: 'Merchant',
}[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()));

export function editedProposalCommands(proposal: MoneyProposal, values: Record<string, unknown>): MoneyCommand[] | null {
  const seed = proposalEditorSeed(proposal);
  if (!seed || Object.keys(values).some(key => !(key in seed.values))) return null;
  // This is an explicit owner edit, not chat executing its proposal. Save through
  // the ordinary audited resource command, then resolve the superseded proposal.
  // Stable operation IDs in the pending journal recover either interrupted step.
  return [makeMoneyCommand(seed.resource, seed.operation, { ...seed.values, ...values }, seed.id, seed.version),
    makeMoneyCommand('money_proposals', 'reject', {}, proposal.id, proposal.version)];
}
