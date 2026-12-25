import {liveClient} from '../../../data/live/client';
import {lifeAccountGuard, runLifeCommand} from '../../../data/life/lifeCommands';
import type {LifeActionReceipt} from '../../../data/life/rowActions';
import {visibleDemoWebResults} from '../../../data/life/webResults';

export type CollectionValue = string | number | boolean | null;
export type CollectionColumn = {name: string; type: string; key?: string};
export type CollectionRow = {position: number; title: string | null; url: string | null; note: string;
  data?: Record<string, CollectionValue>; number_text?: Record<string, string>;
  reference_id?: string; read_at?: string | null; prepared_at?: string | null};
export type Collection = {id: string; title: string; columns?: CollectionColumn[]; rows: CollectionRow[]; version?: number};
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

function withDemoReferenceIds(collection: Collection): Collection {
  return {...collection, rows: collection.rows.map(row => row.reference_id ? row : {...row, reference_id: `demo:${row.position}`})};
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

export async function listCollections(demo: boolean, offset: number, v8 = false, search = '', id?: string): Promise<Collection[]> {
  const term = v8 ? search.trim().slice(0, 240) : '';
  if (demo) return demoCollections().filter(row => (!id || row.id === id) && row.title.toLocaleLowerCase().includes(term.toLocaleLowerCase()))
    .slice(offset, offset + COLLECTION_PAGE_SIZE + 1)
    .map(row => v8 ? withDemoReferenceIds({...row, version: row.version ?? 1}) : row);
  const collections = liveClient().from('life_collections');
  let query = v8 ? collections.select('id,title,columns,version,rows:life_collection_rows(position,title,url,note,data,number_text,reference_id,read_at,prepared_at)') :
    collections.select('id,title,columns,rows:life_collection_rows(position,title,url,note,data,number_text)');
  if (id) query = query.eq('id', id);
  if (term) query = query.ilike('title', '%' + term.replace(/[\\%_]/g, '\\$&') + '%');
  const {data, error} = await query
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

export type CollectionChange = {type: 'remove'; position: number} | {type: 'move'; position: number; toPosition: number} |
  {type: 'add'; sourceId: string};
export type ReferenceStatus = 'read' | 'prepared';

export async function setCollectionReferenceStatus(demo: boolean, collection: string, reference: string,
  status: ReferenceStatus, value: boolean) {
  if (demo) {
    const collections = demoCollections();
    const saved = collections.find(item => item.id === collection);
    const rows = saved && withDemoReferenceIds(saved).rows;
    if (!rows?.some(row => row.reference_id === reference)) throw new Error('This collection reference has changed.');
    const key = status === 'read' ? 'read_at' : 'prepared_at';
    localStorage.setItem(STORAGE, JSON.stringify(collections.map(item => item.id === collection ? {...item,
      rows: rows.map(row => row.reference_id === reference ? {...row, [key]: value ? row[key] ?? new Date().toISOString() : null} : row),
    } : item)));
    return;
  }
  const verify = lifeAccountGuard();
  verify();
  const {data, error} = await liveClient().rpc('life_collection_reference_status', {
    p_collection: collection, p_reference: reference, p_status: status, p_value: value,
  });
  verify();
  if (error || data !== true) throw new Error('Reference status could not be saved.');
}

/** The set page uses the existing owner-scoped, reversible reference action. */
export function setPageReady(demo:boolean, collection:string, row:CollectionRow, ready:boolean) {
  if (!row.url || !row.reference_id) throw new Error('This page is no longer in the set.');
  return setCollectionReferenceStatus(demo,collection,row.reference_id,'prepared',ready);
}

function demoCollectionRows(collection: Collection, change: CollectionChange): CollectionRow[] {
  const rows = collection.rows;
  if (change.type === 'add') {
    const source = visibleDemoWebResults().find(row => row.id === change.sourceId);
    if (!source) throw new Error('This web result is no longer available.');
    if (rows.length >= 500) throw new Error('This collection already has 500 references.');
    const max = Math.max(0, ...rows.map(row => row.position));
    const position = max < 500 ? max + 1 : Array.from({length: 500}, (_, index) => index + 1)
      .find(slot => !rows.some(row => row.position === slot))!;
    const data = Object.fromEntries((collection.columns ?? legacyColumns).map(column => {
      const key = column.key ?? column.name;
      return [key, column.type === 'url' ? source.external_url : ['text', 'string'].includes(column.type)
        ? key.toLowerCase() === 'title' ? source.title : key.toLowerCase() === 'note' ? source.summary : null : null];
    }));
    return [...rows, {position, reference_id: crypto.randomUUID(), title: source.title, url: source.external_url, note: source.summary, data}]
      .sort((a, b) => a.position - b.position);
  }
  const from = rows.findIndex(row => row.position === change.position);
  if (from < 0) throw new Error('This collection reference has changed.');
  if (change.type === 'remove') return rows.filter(row => row.position !== change.position);
  const to = rows.findIndex(row => row.position === change.toPosition);
  if (to < 0 || to === from) throw new Error('Choose a different position in this collection.');
  const reordered = rows.slice();
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);
  return reordered.map((row, index) => row.position === rows[index].position ? row : {...row, position: rows[index].position});
}

function demoCollectionChange(collection: Collection, change: CollectionChange): LifeActionReceipt {
  const collections = demoCollections();
  const current = collections.find(item => item.id === collection.id);
  const currentVersion = current?.version ?? 1;
  if (!current || currentVersion !== (collection.version ?? 1)) throw new Error('This collection has changed.');
  const version = currentVersion + 1;
  const previous = withDemoReferenceIds(current);
  const rows = demoCollectionRows(previous, change);
  localStorage.setItem(STORAGE, JSON.stringify(collections.map(item => item.id === current.id ? {...current, rows, version} : item)));
  let undone = false;
  return {undo: async () => {
    if (undone) return;
    const values = demoCollections();
    const latest = values.find(item => item.id === current.id);
    if (latest?.version !== version) throw new Error('This collection has changed.');
    const progress = new Map(latest.rows.map(row => [row.reference_id, row]));
    const restored = previous.rows.map(row => {
      const updated = progress.get(row.reference_id);
      return updated ? {...row, read_at: updated.read_at, prepared_at: updated.prepared_at} : row;
    });
    localStorage.setItem(STORAGE, JSON.stringify(values.map(item =>
      item.id === current.id ? {...latest, rows: restored, version: version + 1} : item)));
    undone = true;
  }};
}

export async function applyCollectionChange(demo: boolean, collection: Collection, change: CollectionChange): Promise<LifeActionReceipt> {
  if (demo) return demoCollectionChange(collection, change);
  if (!Number.isSafeInteger(collection.version)) throw new Error('Reload this collection before changing it.');
  const verify = lifeAccountGuard();
  const {type, ...values} = change;
  const {data, error} = await runLifeCommand('life_collection_change',
    {id: collection.id, version: collection.version, change: type, ...values}, verify);
  if (error?.code === '40001' || data?.status === 'conflict') throw new Error('This collection has changed.');
  if (error || data?.status !== 'applied' || typeof data.operationId !== 'string') throw new Error('Collection could not be updated.');
  return {undo: async () => {
    verify();
    const result = await liveClient().rpc('life_undo_saved_change', {p_operation_id: data.operationId});
    verify();
    if (result.error || result.data !== true) throw new Error('This collection change could not be undone.');
  }};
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
