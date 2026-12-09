import type {EntryQuery, MoneySnapshot} from '../../data/money/contract';
import {moneyViewDate, parseRupees} from './format';

export type EntrySearchFilters = Pick<EntryQuery, 'fromOn' | 'toOn' | 'accountId' | 'categoryId' | 'text' | 'merchantName' | 'kind' | 'grade'> & {
  minMinor?: number;
  maxMinor?: number;
  payeeText?: string;
};

type ActivityIntent = {
  kind: 'activity';
  flow: 'expense' | 'income';
  period: {fromOn: string; toOn: string};
  filter?: {kind: 'category' | 'payee' | 'category-or-payee'; text: string};
};
type MoneyIntent = ActivityIntent | {kind: 'balance' | 'safe-to-spend' | 'bills' | 'last-payment' | 'afford'};
export type MoneyEntryParser = (query: string, today: string) => MoneyIntent | null;
type MoneyParserModule = {parseMoneyIntent: MoneyEntryParser};

// Load OS-L44's pure parser with the page when it is present. The separate PR can merge first or second.
const parserModules = import.meta.glob<MoneyParserModule>('../search/moneyIntent.ts', {eager: true});
const bundledParser = Object.values(parserModules)[0]?.parseMoneyIntent;
const fold = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const overAmount = /^over\s+(?:₹\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s+(.+)$/i;

function activityFilters(intent: ActivityIntent, snapshot: MoneySnapshot, flow?: ActivityIntent['flow']): EntrySearchFilters | null {
  const {fromOn, toOn} = intent.period;
  const filters: EntrySearchFilters = {fromOn, toOn, ...(flow ? {kind: flow} : {})};
  const filter = intent.filter;
  if (!filter) return filters;
  if (filter.kind !== 'payee') {
    const name = fold(filter.text);
    const categories = snapshot.categories.filter(row => !flow || !row.kind || row.kind === flow);
    const exact = categories.find(row => fold(row.label) === name);
    const leading = categories.filter(row => fold(row.label).startsWith(`${name} `));
    const category = exact ?? (leading.length === 1 ? leading[0] : undefined);
    if (category) return {...filters, categoryId: category.id};
    if (filter.kind === 'category') return null;
  }
  return {...filters, payeeText: fold(filter.text)};
}

export function entrySearchFilters(raw: string, snapshot: MoneySnapshot, parser: MoneyEntryParser | null = bundledParser ?? null): EntrySearchFilters {
  const query = raw.trim().slice(0, 120);
  if (!query) return {};
  const fallback = {text: query};
  if (!parser) return fallback;
  const today = moneyViewDate(snapshot);
  const intent = parser(query, today);
  if (intent) return intent.kind === 'activity' ? activityFilters(intent, snapshot, intent.flow) ?? fallback : fallback;

  const threshold = overAmount.exec(query);
  if (threshold) {
    const amount = parseRupees(threshold[1]);
    const activity = parser(`spent ${threshold[2]}`, today);
    if (amount === null || !Number.isSafeInteger(amount + 1) || activity?.kind !== 'activity' || activity.filter) return fallback;
    const {fromOn, toOn} = activity.period;
    return {fromOn, toOn, minMinor: amount + 1};
  }

  // Let the shared parser separate a shorthand category or payee from its date phrase.
  const shorthand = parser(`spent on ${query}`, today);
  if (shorthand?.kind === 'activity' && shorthand.filter && fold(shorthand.filter.text) !== fold(query.replace(/[\s?!.]+$/, ''))) {
    return activityFilters(shorthand, snapshot) ?? fallback;
  }
  return fallback;
}
