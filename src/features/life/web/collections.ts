import {liveClient} from '../../../data/live/client';

export type CollectionValue = string | number | boolean | null;
export type CollectionColumn = {name: string; type: string; key?: string};
export type CollectionRow = {position: number; title: string | null; url: string | null; note: string;
  data?: Record<string, CollectionValue>; number_text?: Record<string, string>};
export type Collection = {id: string; title: string; columns?: CollectionColumn[]; rows: CollectionRow[]};
export type CapturePayload = {type: 'text'; text: string} | {type: 'url'; url: string} | {type: 'file'; name: string; bytes: number};
export type LifeInboxItem =
  | {id: string; kind: 'collection'; title: string; payload: {columns?: CollectionColumn[]; rows: Record<string, CollectionValue>[]}}
  | {id: string; kind: 'capture'; title: string; payload: CapturePayload};
export const LIFE_INBOX_PAGE_SIZE = 30;
export const COLLECTION_PAGE_SIZE = 20;

const STORAGE = 'lemma.example.life-collections.v1';
const legacyColumns: readonly CollectionColumn[] = [
  {name: 'Title', type: 'text', key: 'title'},
  {name: 'URL', type: 'url', key: 'url'},
  {name: 'Note', type: 'text', key: 'note'},
];
const demoProposal = {
  id: 'demo-reading-collection',
  kind: 'collection',
  title: 'Analysis reading list',
  payload: {
    columns: [legacyColumns[0], {name: 'Author', type: 'text', key: 'author'}, legacyColumns[1],
      {name: 'Pages', type: 'number', key: 'pages'}, legacyColumns[2]],
    rows: [{title: 'Sequences and limits', author: 'Course staff', url: 'https://example.com/limits', pages: 12,
      note: 'Revisit examples'}],
  },
} satisfies LifeInboxItem;

function demoCollections(): Collection[] {
  return JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as Collection[];
}

export async function listLifeInbox(demo: boolean, kinds: ('collection' | 'capture')[], offset: number): Promise<LifeInboxItem[]> {
  if (demo) {
    return offset === 0 && kinds.includes('collection') && !demoCollections().some(row => row.id === demoProposal.id) ? [demoProposal] : [];
  }
  const {data, error} = await liveClient().from('inbox_items_v').select('id,kind,item')
    .eq('domain', 'life').eq('status', 'pending').in('kind', kinds)
    .order('created_at', {ascending: false}).order('id').range(offset, offset + LIFE_INBOX_PAGE_SIZE);
  if (error) throw new Error('Life Inbox items could not be loaded');
  return (data ?? []).map(row => row.item as LifeInboxItem);
}

export async function listCollections(demo: boolean, offset: number): Promise<Collection[]> {
  if (demo) return demoCollections().slice(offset, offset + COLLECTION_PAGE_SIZE + 1);
  const {data, error} = await liveClient().from('life_collections')
    .select('id,title,columns,rows:life_collection_rows(position,title,url,note,data,number_text)')
    .order('created_at', {ascending: false}).order('id')
    .order('position', {referencedTable: 'rows'}).range(offset, offset + COLLECTION_PAGE_SIZE);
  if (error) throw new Error('Collections could not be loaded');
  return data as Collection[];
}

export async function saveCollection(demo: boolean, item: Extract<LifeInboxItem, {kind: 'collection'}>) {
  if (demo) {
    const collections = demoCollections();
    if (!collections.some(row => row.id === item.id)) {
      const columns = item.payload.columns;
      const rows = item.payload.rows.map((row, index) => ({
        position: index + 1,
        title: typeof row.title === 'string' ? row.title : null,
        url: typeof row.url === 'string' ? row.url : null,
        note: typeof row.note === 'string' ? row.note : '',
        data: columns && Object.fromEntries(columns.flatMap(column => {
          const key = column.key ?? column.name;
          return Object.hasOwn(row, key) ? [[key, row[key]]] : [];
        })),
      }));
      localStorage.setItem(STORAGE, JSON.stringify([{id: item.id, title: item.title, columns, rows}, ...collections]));
    }
    return;
  }
  const {data, error} = await liveClient().rpc('life_save_collection', {p_proposal: item.id});
  if (error || !data) throw new Error('Collection could not be saved');
}

export function httpUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Treat an unparseable URL as plain data.
  }
  return undefined;
}

export function collectionCell(row: CollectionRow, column: CollectionColumn): {value: CollectionValue; text: string} {
  const key = column.key ?? column.name;
  let value: CollectionValue = null;
  if (row.data) {
    if (Object.hasOwn(row.data, key)) value = row.data[key] ?? null;
  } else if (key === 'title' || key === 'url' || key === 'note') {
    value = row[key] ?? null;
  }
  const decimal = typeof value === 'number' && row.number_text && Object.hasOwn(row.number_text, key)
    ? row.number_text[key] : undefined;
  const text = typeof decimal === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(decimal)
    ? decimal : String(value ?? '');
  return {value, text};
}

function csvCell(text: string, quoteText: boolean) {
  const safe = /^(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(text) ? "'" + text : text;
  return quoteText || /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

export function collectionCsv(rows: readonly CollectionRow[], columns: readonly CollectionColumn[] = legacyColumns): string {
  const header = columns.map(column => csvCell(column.name, false)).join(',');
  const lines = rows.map(row => columns.map(column => {
    const {value, text} = collectionCell(row, column);
    // An unquoted empty field represents null in declared columns.
    if (value === null && columns !== legacyColumns) return '';
    return typeof value === 'number' || typeof value === 'boolean' ? text : csvCell(text, true);
  }).join(','));
  return [header, ...lines].join('\r\n') + '\r\n';
}

export function downloadLifeFile(name: string, blob: Blob) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
