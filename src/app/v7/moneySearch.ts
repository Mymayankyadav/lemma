import type { MoneySnapshot } from '../../data/money/contract';
import { merchantLookupName } from '../../data/money/value';
import { maskMoney, moneyText, parseRupees } from '../../features/money/format';
import { v12On } from '../../ui/v12/flag';
import type { SearchItem } from './searchModel';

export function moneySearchItems(snapshot: MoneySnapshot | undefined, query: string, options: { invest: boolean; supplies: boolean; chat: boolean }): SearchItem[] {
  const result = (id: string, title: string, to: string, aliases?: string[], parent?: string): SearchItem => ({
    id: `money:${id}`, group: 'Money', title, to, aliases, parent,
  });
  const actions = [
    result('home', 'Money', '/money', ['spending', 'finances']),
    result('log', 'Log money', '/money/log', ['Log a spend', 'received', 'transfer']),
    result('entries', 'Spend entries', '/money/spend', ['ledger', 'Spending']),
    ...(v12On() ? [result('budgets', 'Budgets', '/money/budgets'), result('bills', 'Bills', '/money/bills'), result('ask', 'Ask Lemma before you buy', '/money/ask'), ...(options.supplies ? [result('stock', 'Stock', '/money/supplies')] : [])] : []),
    result('accounts', 'Accounts', '/money/accounts', ['balances']),
    result('forecast', 'Cash forecast', '/money/forecast', ['safe to spend', 'reserve']),
    result('journal', 'Decision journal', '/money/decisions', ['wishlist', 'trials']),
    ...(options.invest ? [result('portfolio', 'Investment portfolio', '/money/invest')] : []),
    ...(options.supplies ? [result('shopping', 'Shopping list', '/money/supplies/list', ['supplies'])] : []),
    result('import', 'Import a statement', '/money/import'),
    result('settings', 'Money settings', '/money/settings'),
    ...(options.chat ? [result('connect', 'Connect a chat', '/money/connections')] : []),
  ];
  if (!snapshot) return actions;
  const display = snapshot.settings.blurAmounts ? maskMoney : (text: string) => text;
  const amount = parseRupees(query.trim().replace(/^−/, '-'));
  const date = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: snapshot.settings.timeZone }).formatToParts(new Date(snapshot.asOf));
  const month = `${date.find(part => part.type === 'year')?.value}-${date.find(part => part.type === 'month')?.value}`;
  // A 50-entry live snapshot can omit other entries from the same month.
  const hasCompleteMonth = snapshot.mode === 'demo' || snapshot.entries.length < 50;
  const merchants = new Map<string, { id: string; name: string; spentMinor: number }>();
  for (const row of snapshot.entries) {
    const name = row.merchantText.trim();
    if (!name || row.kind !== 'expense' || row.status !== 'posted' || !row.valueOn.startsWith(month) || row.amountMinor >= 0) continue;
    const key = name.toLowerCase();
    const merchant = merchants.get(key);
    if (merchant) merchant.spentMinor -= row.amountMinor;
    else merchants.set(key, { id: row.id, name, spentMinor: -row.amountMinor });
  }

  return [
    ...actions,
    ...snapshot.accounts.filter(row => !row.archived).map(row => result(`account:${row.id}`, display(row.label), `/money/accounts/${row.id}`)),
    ...[...merchants.values()].map(row => result(`merchant:${row.id}`, display(row.name),
      merchantLookupName(row.name) ? `/money/spend?merchant=${row.id}` : `/money/spend/e/${row.id}`, undefined,
      !snapshot.settings.blurAmounts && hasCompleteMonth && Number.isSafeInteger(row.spentMinor)
        ? `${moneyText(row.spentMinor, { detail: row.spentMinor % 100 !== 0 })} this month` : 'Merchant')),
    ...snapshot.entries.filter(row => row.kind !== 'opening').slice(0, 50).map(row => {
      const aliases = row.noteText ? [display(row.noteText)] : [];
      if (amount !== null && Math.abs(amount) === Math.abs(row.amountMinor)) aliases.push(query.trim());
      return result(`entry:${row.id}`, display(row.merchantText || 'Money entry'), `/money/spend/e/${row.id}`, aliases);
    }),
    ...snapshot.decisions.map(row => result(`decision:${row.id}`, display(row.title), `/money/d/${row.id}`, [row.code])),
    ...snapshot.policies.map(row => result(`rule:${row.id}`, display(row.label), '/money/rules', undefined, 'Money rule')),
    ...(snapshot.categoryRules ?? []).map(row => result(`category-rule:${row.id}`,
      display(row.merchant || snapshot.categories.find(category => category.id === row.category)?.label || 'Category rule'), '/money/rules', undefined, 'Category rule')),
    ...(options.supplies ? snapshot.supplies.filter(row => !row.archived).map(row => result(`supply:${row.id}`, display(row.label), `/money/supplies/${row.id}`)) : []),
    ...(options.invest ? snapshot.holdings.map(row => result(`holding:${row.id}`, display(row.label), `/money/invest/h/${row.id}`)) : []),
  ];
}
