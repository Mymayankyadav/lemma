import type {EntryQuery, MoneySnapshot} from '../../data/money/contract';

export type EntrySearchFilters = Pick<EntryQuery, 'fromOn' | 'toOn' | 'accountId' | 'categoryId' | 'text' | 'merchantName' | 'kind' | 'grade'> & {
  minMinor?: number;
  maxMinor?: number;
};

export type MoneyEntryParser = (query: string, snapshot: MoneySnapshot) => EntrySearchFilters | null;
type MoneyParserModule = {parseMoneyEntryFilters?: MoneyEntryParser};

// The parser ships separately in OS-L44. An empty glob preserves the current Entries text matching.
const parserModules = import.meta.glob<MoneyParserModule>('../search/**/{money,moneyIntent,moneyParser,moneyEntries}.ts', {eager: true});
const bundledParser = Object.values(parserModules).find(module => typeof module.parseMoneyEntryFilters === 'function')?.parseMoneyEntryFilters;

export function entrySearchFilters(raw: string, snapshot: MoneySnapshot, parser: MoneyEntryParser | null = bundledParser ?? null): EntrySearchFilters {
  const query = raw.trim().slice(0, 120);
  if (!query) return {};
  return parser?.(query, snapshot) ?? {text: query};
}
