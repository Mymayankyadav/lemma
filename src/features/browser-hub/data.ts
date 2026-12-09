import {liveClient} from '../../data/live/client';
import {formatDateTime} from '../../lib/format';
import {loadMemories, MEMORY_PAGE_SIZE} from '../life/memory/memories';
import {listWebActivity} from '../life/web/activity';
import {collectionCell, COLLECTION_PAGE_SIZE, httpUrl, listCollections, type CollectionColumn, type CollectionRow} from '../life/web/collections';

export type SyncedSection = 'recent' | 'collections' | 'memories' | 'drive';

export type BrowserItem = {
  id: string;
  title: string;
  subtitle?: string;
  detail?: string;
  url?: string;
  entries?: BrowserItem[];
};

type BrowserPage = {items: BrowserItem[]; nextOffset?: number};

const driveStates = {
  waiting_for_chat: 'Waiting for chat', active: 'Active', paused: 'Paused', handed_over: 'Handed over', ended: 'Ended',
} as const;

function displayCollectionRows(rows: CollectionRow[], columns: CollectionColumn[] = []): BrowserItem[] {
  return rows.flatMap(row => {
    const id = String(row.position);
    const title = row.title ?? `Row ${row.position}`;
    const legacyUrl = httpUrl(row.url);
    const links = columns.flatMap((column, index) => {
      if (column.type !== 'url') return [];
      const {value} = collectionCell(row, column);
      const url = typeof value === 'string' ? httpUrl(value) : undefined;
      if (!url) return [];
      const label = column.key === 'url' || column.name.toLowerCase() === 'url' ? row.title : column.name;
      return [{id: `${id}:${index}`, title: label || new URL(url).hostname, detail: row.note, url}];
    });
    return links.length ? links : [{id, title, detail: row.note, url: legacyUrl}];
  });
}

export async function loadBrowserPage(section: SyncedSection, offset: number, signal: AbortSignal, term = ''): Promise<BrowserPage> {
  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  switch (section) {
    case 'recent': {
      const rows = await listWebActivity(30, {signal, titlePattern: term ? pattern : undefined});
      return {items: rows.map(row => ({
        id: row.id, title: row.title, detail: row.summary, url: httpUrl(row.external_url),
        subtitle: [row.source_label, formatDateTime(row.occurred_at)].filter(Boolean).join(' · '),
      }))};
    }
    case 'collections': {
      const rows = await listCollections(false, offset, Boolean(term), term);
      return {
        items: rows.slice(0, COLLECTION_PAGE_SIZE).map(row => ({
          id: row.id, title: row.title, entries: displayCollectionRows(row.rows, row.columns),
        })),
        nextOffset: rows.length > COLLECTION_PAGE_SIZE ? offset + COLLECTION_PAGE_SIZE : undefined,
      };
    }
    case 'memories': {
      const rows = await loadMemories(false, offset, Boolean(term), term ? pattern : undefined);
      return {
        items: rows.slice(0, MEMORY_PAGE_SIZE).map(row => ({
          id: row.id, title: row.title, subtitle: row.source_label, detail: row.body,
        })),
        nextOffset: rows.length > MEMORY_PAGE_SIZE ? offset + MEMORY_PAGE_SIZE : undefined,
      };
    }
    case 'drive': {
      let request = liveClient().from('life_browser_sessions').select('id,task,state,started_at').eq('mode', 'drive');
      if (term) request = request.ilike('task', pattern);
      const {data, error} = await request.order('started_at', {ascending: false}).order('id').limit(30).abortSignal(signal);
      if (error) throw new Error('Drive tasks could not be loaded.');
      return {items: (data ?? []).map(row => ({
        id: row.id, title: row.task, subtitle: formatDateTime(row.started_at),
        detail: driveStates[row.state as keyof typeof driveStates],
      }))};
    }
  }
}
