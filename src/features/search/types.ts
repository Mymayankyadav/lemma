import type { MoneySnapshot } from '../../data/money/contract';
import type { CommandPreview } from './commands/types';

export type SearchScope = 'all' | 'web' | 'lemma' | 'money' | 'browser' | 'tabs' | 'ask';
export type SearchIntentKind = 'empty' | 'url' | 'math' | 'money' | 'command' | 'text';
export type SearchGroupName = 'Go to' | 'Commands' | 'Answers' | 'Money' | 'Lemma' | 'Saved links'
  | 'Browser' | 'Web' | 'Ask' | 'Recents' | 'Pinned';

export interface SearchProviderContext {
  query: string;
  scope: SearchScope;
  kind: SearchIntentKind;
  privateMoney: boolean;
  url?: string;
}

export type SearchAction =
  | { type: 'navigate'; to: string; state?: Record<string, unknown> }
  | { type: 'browser'; url: string; tabId?: string }
  | { type: 'web'; query: string }
  | { type: 'ask'; query: string }
  | { type: 'copy'; text: string }
  | { type: 'command'; preview: CommandPreview };

export interface SearchRow {
  id: string;
  group: SearchGroupName;
  title: string;
  subtitle?: string;
  score: number;
  updatedAt?: string;
  intent?: boolean;
  trailing?: string;
  action: SearchAction;
  remember?: boolean;
}

export interface SearchProvider {
  id: string;
  budgetMs: number;
  providesSavedLinks?: boolean;
  /** No network work: explicit device scopes may use this provider while Money loads offline. */
  localOnly?: boolean;
  search: (context: SearchProviderContext, signal: AbortSignal) => readonly SearchRow[] | Promise<readonly SearchRow[]>;
}

export interface MoneySearchAccess {
  enabled: boolean;
  locked: boolean;
  hidden?: boolean;
  snapshot?: MoneySnapshot;
  invest?: boolean;
  supplies?: boolean;
  chat?: boolean;
}

export interface SearchOptions {
  scope: SearchScope;
  session: string;
  money?: MoneySearchAccess;
  providers?: readonly SearchProvider[];
  webFirst?: boolean;
  deferExternal?: boolean;
  privateMoneyHint?: boolean;
  now?: Date;
}
