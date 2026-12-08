import { getMode } from '../mode';

export const searchKinds = [
  'card', 'concept', 'note', 'source', 'book', 'book_section', 'task', 'calendar_block',
  'deadline', 'project', 'memory', 'collection', 'collection_row', 'capture', 'activity',
  'mail', 'proposal', 'pinned_answer', 'research_report',
] as const;

export type SearchKind = typeof searchKinds[number];

export interface SearchDocument {
  kind: SearchKind;
  ref_id: string;
  title: string;
  snippet: string;
  url: string | null;
  host: string | null;
  updated_at: string;
  score: number;
}

interface SearchOptions {
  kinds?: readonly SearchKind[];
  limit?: number;
  signal?: AbortSignal;
}

const offlineSearch = async (): Promise<SearchDocument[]> => [];
const QUERY_CHARACTERS = 512;

export async function searchEverything(query: string, options: SearchOptions = {}): Promise<SearchDocument[]> {
  if (getMode() === 'demo' || options.signal?.aborted
    || (typeof navigator !== 'undefined' && navigator.onLine === false)) return offlineSearch();
  const bounded = query.trim().slice(0, QUERY_CHARACTERS * 2);
  const q = Array.from(bounded).slice(0, QUERY_CHARACTERS).join('');
  if (!q) return offlineSearch();
  const { liveClient } = await import('../live/client');
  if (options.signal?.aborted) return offlineSearch();
  const request = liveClient().rpc('search_everything', {
    q,
    kinds: options.kinds ? [...options.kinds] : null,
    lim: options.limit ?? 40,
  });
  const { data, error } = await (options.signal ? request.abortSignal(options.signal) : request);
  if (error) throw error;
  return data ?? [];
}
