export const connectionTopics = [
  { id: 'general', label: 'General questions' }, { id: 'purchase', label: 'Purchases' },
  { id: 'meal', label: 'Meals' }, { id: 'transport', label: 'Travel' },
  { id: 'investment', label: 'Investing' }, { id: 'review', label: 'Spending reviews' },
] as const;
type Topic = typeof connectionTopics[number]['id'];
type Permission = { id: string; label: string; detail: string; write?: boolean; topics?: readonly Topic[] };
export const connectionPermissions: readonly Permission[] = [
  { id: 'money.context.basic', label: 'Money summary', detail: 'Safe-to-spend estimates, reserve, budgets, upcoming bills, and summaries of recurring payments and wishlist items where the topic allows.' },
  { id: 'money.context.balances', label: 'Account balances', detail: 'Available balances with account types and masked digits. For investing and spending reviews.', topics: ['investment', 'review'] },
  { id: 'money.query.entries', label: 'Spending and income', detail: 'Posted entries and totals, including dates, amounts and eligible merchant names. Also statement import dates and status for spending reviews and general questions.', topics: ['purchase', 'review', 'general'] },
  { id: 'money.context.investments', label: 'Investments', detail: 'Holdings by type and value, goals, and acquisition lots. For investing and spending reviews.', topics: ['investment', 'review'] },
  { id: 'money.context.supplies', label: 'Supplies', detail: 'Stock estimates and use-by dates. For meals and relevant purchases.', topics: ['meal', 'purchase'] },
  { id: 'money.evaluate', label: 'Save decisions', detail: 'Compare options and save decisions in Lemma. Also select Money summary.', write: true, topics: ['purchase', 'meal', 'transport', 'investment', 'general'] },
  { id: 'money.record', label: 'Record reported activity', detail: 'Add reported spending and, where allowed, stock observations, wishlist items or outcomes. Stock observations also require Supplies.', write: true },
  { id: 'money.propose', label: 'Send changes for approval', detail: 'Add proposals to your Lemma Inbox for you to review.', write: true },
];

const permissionsById = new Map(connectionPermissions.map(permission => [permission.id, permission]));

export function connectionScopeLabel(scope: string): string {
  return permissionsById.get(scope)?.label ?? 'Additional permission';
}

export function connectionAccessLabel(scopes: readonly string[]): string {
  if (scopes.includes('money.record')) return 'Can record changes';
  if (scopes.includes('money.evaluate')) return 'Can save decisions';
  if (scopes.includes('money.propose')) return 'Can request approval';
  return scopes.length > 0 && scopes.every(scope => permissionsById.get(scope)?.write === undefined && permissionsById.has(scope))
    ? 'Read-only' : 'Custom access';
}

export function connectionSettings(fields: FormData, label: string) {
  const days = Number(fields.get('days'));
  const purposes = connectionTopics.filter(topic => fields.get(topic.id) === 'on').map(topic => topic.id);
  const selected = connectionPermissions.filter(permission => fields.get(permission.id) === 'on');
  const scopes = selected.map(permission => permission.id);
  if (!label.trim() || label.length > 120) return { error: 'Choose a chat app and enter its name if needed.' };
  if (!Number.isInteger(days) || days < 1 || days > 30) return { error: 'Choose an access duration from 1 to 30 days.' };
  if (!scopes.length || !purposes.length) return { error: 'Choose at least one permission and one topic.' };
  if (scopes.includes('money.evaluate') && !scopes.includes('money.context.basic')) return { error: 'Select Money summary to save decisions.' };
  const unmatched = selected.find(permission => permission.topics && !purposes.some(topic => permission.topics?.includes(topic)));
  if (unmatched) return { error: `Choose a matching topic for ${unmatched.label.toLowerCase()}.` };
  return { patch: { label: label.trim(), days, scopes, purposes } };
}
