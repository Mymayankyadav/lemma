import { moneySearchItems } from '../../app/v7/moneySearch';
import { matchTitle, type SearchItem } from '../../app/v7/searchModel';
import type { Entry, MoneySnapshot, Obligation } from '../../data/money/contract';
import { merchantLookupName } from '../../data/money/value';
import { localWallParts } from '../time-log/local-time';
import { hiddenAmount, maskMoney, moneyDate, moneyText, parseRupees } from '../money/format';
import { formatCivilDay } from './dates';
import { parseMoneyIntent, type MoneyIntent } from './moneyIntent';
import type { MoneySearchAccess, SearchRow } from './types';

/** A live snapshot lists at most this many entries, and as many bills. */
export const SNAPSHOT_ROW_LIMIT = 50;
const fold = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

function moneyRow(id: string, title: string, to: string, options: {
  subtitle?: string; intent?: boolean; state?: Record<string, unknown>; trailing?: string; updatedAt?: string; score?: number;
} = {}): SearchRow {
  return {
    id: `money:${id}`, group: 'Money', title, subtitle: options.subtitle, intent: options.intent,
    score: options.score ?? (options.intent ? 1 : .65), updatedAt: options.updatedAt, remember: false,
    action: { type: 'navigate', to, ...(options.state ? { state: options.state } : {}) }, trailing: options.trailing ?? 'Open',
  };
}

function expenseOrIncome(snapshot: MoneySnapshot, flow: Entry['kind']) {
  return snapshot.entries.filter(entry => entry.status === 'posted' && entry.kind === flow &&
    (flow === 'expense' ? entry.amountMinor < 0 : entry.amountMinor > 0));
}

function newest(entries: Entry[]) {
  return entries.sort((a, b) => b.valueOn.localeCompare(a.valueOn) || b.createdAt.localeCompare(a.createdAt));
}

function amountLabel(amount: number | null | undefined, hidden: boolean): string {
  if (amount == null || !Number.isSafeInteger(amount)) return 'Unavailable';
  return hidden ? hiddenAmount : moneyText(amount, { detail: amount % 100 !== 0 });
}

function safeLabel(value: string, hidden: boolean) { return hidden ? maskMoney(value) : value; }

function entryRow(row: Entry, hidden: boolean, supportedAmount = Math.abs(row.amountMinor)): SearchRow {
  return moneyRow(`entry:${row.id}`, safeLabel(row.merchantText || 'Money entry', hidden), `/money/spend/e/${row.id}`, {
    subtitle: `${amountLabel(supportedAmount, hidden)} · ${moneyDate(row.valueOn, true)}`,
    updatedAt: row.createdAt,
  });
}

function askMoney(query: string, hidden: boolean, intent?: Extract<MoneyIntent, { kind: 'afford' }>): SearchRow {
  const text = intent ? `Can I afford ₹${intent.amountMinor / 100} ${intent.item}` : query;
  return moneyRow('ask', intent ? `Check whether you can afford ${safeLabel(intent.item, hidden)}`
    : hidden ? 'Ask Money chat' : `Ask Money chat about “${query}”`, '/money/ask', {
    intent: true, ...(intent ? { subtitle: amountLabel(intent.amountMinor, hidden) } : {}),
    state: { text, ...(intent ? { decisionKind: 'purchase' } : {}), backTo: '/money' },
    trailing: intent ? 'Check' : 'Ask',
  });
}

function activityRows(intent: Extract<MoneyIntent, { kind: 'activity' }>, snapshot: MoneySnapshot, hidden: boolean): SearchRow[] {
  const { filter, flow, period } = intent;
  const category = filter?.kind !== 'payee' && filter && snapshot.categories.find(row =>
    (!row.kind || row.kind === flow) && fold(row.label) === fold(filter.text));
  if (filter?.kind === 'category' && !category) return [];
  const entries = newest(expenseOrIncome(snapshot, flow).filter(row => row.valueOn >= period.fromOn && row.valueOn <= period.toOn));
  const matched = entries.flatMap(row => {
    if (category) {
      const amount = row.splits.length ? row.splits.filter(split => split.categoryId === category.id)
        .reduce((sum, split) => sum + Math.abs(split.amountMinor), 0)
        : row.categoryId === category.id ? Math.abs(row.amountMinor) : 0;
      return amount ? [{ row, amount }] : [];
    }
    return !filter || fold(row.merchantText).includes(fold(filter.text)) ? [{ row, amount: Math.abs(row.amountMinor) }] : [];
  });
  const amount = matched.reduce((sum, row) => sum + row.amount, 0);
  const partial = snapshot.mode === 'live' && snapshot.entries.length >= SNAPSHOT_ROW_LIMIT && !snapshot.entries.some(row => row.valueOn < period.fromOn);
  const noun = flow === 'expense' ? 'spent' : 'received';
  const label = category ? ` on ${category.label}` : filter ? ` ${flow === 'expense' ? 'at' : 'from'} ${filter.text}` : '';
  const count = `${matched.length} ${matched.length === 1 ? 'entry' : 'entries'}`;
  const mostRecent = matched[0]?.row;
  const merchantId = filter && !category && mostRecent && merchantLookupName(mostRecent.merchantText) ? mostRecent.id : undefined;
  const destination = merchantId ? `/money/spend?merchant=${encodeURIComponent(merchantId)}` : '/money/spend';
  const state = { moneyEntryOn: period.toOn };
  const subtitle = `${period.label} · ${count}${partial ? ' in the available snapshot' : ''}`;
  const title = partial && !matched.length ? 'No matching entries in the available snapshot'
    : `${partial && !hidden ? 'At least ' : ''}${amountLabel(amount, hidden)} ${noun}${safeLabel(label, hidden)}`;
  return [moneyRow('answer', title, destination, { subtitle, intent: true, trailing: 'Open in Money', state }),
    ...matched.map(({ row, amount: contribution }) => entryRow(row, hidden, contribution))];
}

function moneyAnswer(intent: MoneyIntent, snapshot: MoneySnapshot, today: string, hidden: boolean, query: string,
  complete?: readonly Obligation[]): SearchRow[] {
  switch (intent.kind) {
    case 'activity': return activityRows(intent, snapshot, hidden);
    case 'afford': return [askMoney(query, hidden, intent)];
    case 'balance': {
      const account = intent.account && snapshot.accounts.find(row => !row.archived && fold(row.label) === fold(intent.account!));
      if (intent.account && !account) return [];
      const balance = account ? (account.grade === 'missing' ? null : account.balanceMinor)
        : snapshot.availableNow.grade === 'missing' ? null : snapshot.availableNow.value;
      return [moneyRow('answer', `${account ? safeLabel(account.label, hidden) : 'Available balance'} · ${amountLabel(balance, hidden)}`,
        account ? `/money/accounts/${account.id}` : '/money/accounts', { intent: true, trailing: 'Open in Money' })];
    }
    case 'safe-to-spend': {
      const amount = snapshot.safeToSpend?.grade === 'missing' ? null : snapshot.safeToSpend?.value;
      return [moneyRow('answer', `Safe to spend · ${amountLabel(amount, hidden)}`, '/money/forecast', { intent: true, trailing: 'Open in Money' })];
    }
    case 'bills': {
      const bills = (complete ?? snapshot.obligations).filter(bill => bill.status === 'scheduled' && bill.kind !== 'income' && bill.dueOn >= today)
        .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
      const first = bills[0];
      const partial = !complete && snapshot.mode === 'live' && snapshot.obligations.length >= SNAPSHOT_ROW_LIMIT;
      return [moneyRow('answer', first ? `${safeLabel(first.label, hidden)} · ${amountLabel(first.amountMinor, hidden)}`
        : `No upcoming bills${partial ? ' in the available snapshot' : ''}`,
        '/money/bills', { intent: true, subtitle: first ? `Next due ${formatCivilDay(first.dueOn)}` : undefined, trailing: 'Open in Money' }),
      ...bills.slice(1).map(bill => moneyRow(`bill:${bill.id}`, safeLabel(bill.label, hidden), '/money/bills', {
        subtitle: `${amountLabel(bill.amountMinor, hidden)} · ${moneyDate(bill.dueOn, true)}`,
      }))];
    }
    case 'last-payment': {
      const last = newest(expenseOrIncome(snapshot, 'expense').filter(row => row.valueOn <= today && fold(row.merchantText).includes(fold(intent.payee))))[0];
      return [last ? moneyRow('answer', `Last payment to ${safeLabel(last.merchantText, hidden)} · ${amountLabel(-last.amountMinor, hidden)}`,
        `/money/spend/e/${last.id}`, { intent: true, subtitle: formatCivilDay(last.valueOn), trailing: 'Open in Money' })
        : moneyRow('answer', 'No matching payment in the available snapshot', '/money/spend', { intent: true, trailing: 'Open in Money' })];
    }
  }
}

interface MoneyMatches { rows: SearchRow[]; privateMatch: boolean }

/** Match and answer from the already acquired snapshot, targeting 20 ms on device. */
export function moneyProvider(query: string, access: MoneySearchAccess | undefined, privateMoney: boolean): MoneyMatches {
  if (!access?.enabled || !query || (access.locked && !access.snapshot)) return { rows: [], privateMatch: false };
  if (/^\+\d[\d,.]*$/.test(query.trim())) query = query.trim().slice(1);
  const snapshot = access.snapshot;
  const hidden = access.hidden ?? snapshot?.settings.blurAmounts ?? true;
  const options = { invest: !!access.invest, supplies: !!access.supplies, chat: !!access.chat };
  // Match the local source text before masking. Hiding a label must never change
  // whether its query is private; only the returned display rows are masked.
  const searchableSnapshot = snapshot?.settings.blurAmounts
    ? { ...snapshot, settings: { ...snapshot.settings, blurAmounts: false } } : snapshot;
  const items = moneySearchItems(searchableSnapshot, query, options);
  if (snapshot) {
    const add = (id: string, title: string, to: string, parent: string): SearchItem =>
      ({id: `money:${id}`, group: 'Money', title, to, parent});
    items.push(...snapshot.envelopes.map(row => add(`budget:${row.id}`, row.label, '/money/budgets', 'Budget')),
      ...(access.bills ?? snapshot.obligations).filter(row => row.status === 'scheduled' && row.kind !== 'income')
        .map(row => add(`bill:${row.id}`, row.label, '/money/bills', `${amountLabel(row.amountMinor, false)} · Bill`)),
      ...snapshot.wishlist.filter(row => row.status !== 'dropped').map(row => add(`wishlist:${row.id}`, row.title, '/money/wishlist', `${amountLabel(row.amountMinor, false)} · Wishlist`)),
      ...(snapshot.payees ?? []).map(row => add(`payee:${row.id}`, row.label, '/money/spend', 'Saved payee')));
  }
  const matches = query.length < 2 ? [] : items.flatMap(item => {
    const match = matchTitle(item, query);
    return match ? [match] : [];
  });
  const numericQuery = query.trim().replace(/^−/, '-');
  const queriedAmount = /^[+-]?\d[\d,.]*$/.test(numericQuery) ? parseRupees(numericQuery) : null;
  const matchesAmount = queriedAmount !== null && snapshot?.entries.some(entry =>
    entry.kind !== 'opening' && Math.abs(entry.amountMinor) === Math.abs(queriedAmount));
  const privateMatch = matches.some(item => item.id.split(':').length > 2) || !!matchesAmount;
  // Cached matches can still protect a query while locked, without displaying
  // any ledger rows or evaluating Money answers.
  if (access.locked) return { rows: [], privateMatch };
  const localRows = matches.map(item => moneyRow(item.id.slice('money:'.length), safeLabel(item.title, hidden), item.to, {
    subtitle: item.parent ? safeLabel(item.parent, hidden) : undefined, score: fold(item.title) === fold(query) ? .86 : .65,
  }));
  if (!snapshot || !privateMoney) return { rows: localRows, privateMatch };
  const today = localWallParts(snapshot.asOf, snapshot.settings.timeZone).day;
  const intent = parseMoneyIntent(query, today);
  const answers = intent ? moneyAnswer(intent, snapshot, today, hidden, query, access.bills) : [];
  if (answers.length) return { rows: [...answers, ...localRows], privateMatch };
  return { rows: localRows.length ? localRows : [askMoney(query, hidden)], privateMatch };
}
