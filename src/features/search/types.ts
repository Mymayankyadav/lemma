import type { MoneySnapshot, Obligation } from '../../data/money/contract';
import type { CommandPreview } from './commands/types';

export type SearchScope = 'all' | 'web' | 'study' | 'life' | 'lemma' | 'money' | 'browser' | 'tabs' | 'ask';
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
  /** No network work. Safe to run before the first Money snapshot settles. */
  localOnly?: boolean;
  search: (context: SearchProviderContext, signal: AbortSignal) => readonly SearchRow[] | Promise<readonly SearchRow[]>;
}

export interface MoneySearchAccess {
  enabled: boolean;
  locked: boolean;
  hidden?: boolean;
  snapshot?: MoneySnapshot;
  /** Every current bill, when the snapshot's own list is full and may leave some out. */
  bills?: readonly Obligation[];
  invest?: boolean;
  supplies?: boolean;
  chat?: boolean;
}

export interface SearchOptions {
  scope: SearchScope;
  session: string;
  money?: MoneySearchAccess;
  providers?: readonly SearchProvider[];
  /** The action bar adds the owner's cached paths to the owner-scoped index results until the owner submits the query. */
  onDevicePaths?: readonly Pick<import('../../data/types').ProjectSummary, 'id'|'slug'|'title'|'subject'|'system'|'deletion'|'status'>[];
  webFirst?: boolean;
  deferExternal?: boolean;
  privateMoneyHint?: boolean;
  now?: Date;
}
