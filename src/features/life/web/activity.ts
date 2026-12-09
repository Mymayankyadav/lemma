import {liveClient} from '../../../data/live/client';

export type WebActivity = {
  id: string;
  title: string;
  summary: string;
  external_url: string | null;
  source_label: string | null;
  source_kind: string | null;
  occurred_at: string;
};

export async function listWebActivity(limit: number, options: {
  legacy?: boolean;
  providersOnly?: boolean;
  signal?: AbortSignal;
  titlePattern?: string;
} = {}): Promise<WebActivity[]> {
  const table = options.legacy ? 'life_activity_index_v' : 'life_activity_triage_v';
  let query = liveClient().from(table)
    .select('id,title,summary,external_url,source_label,source_kind,occurred_at').eq('kind', 'web');
  if (options.legacy) query = query.eq('dismissed', false);
  if (options.providersOnly) {
    query = query.not('external_url', 'is', null).in('source_kind', ['youtube', 'arxiv', 'github']);
  }
  if (options.titlePattern) query = query.ilike('title', options.titlePattern);
  const page = query.order('occurred_at', {ascending: false}).order('id').limit(limit);
  const {data, error} = await (options.signal ? page.abortSignal(options.signal) : page);
  if (error) throw new Error('Web results could not be loaded.');
  return data ?? [];
}
