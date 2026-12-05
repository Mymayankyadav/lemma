import {liveClient} from '../../../data/live/client';

export type CollectionRow = {position: number; title: string; url: string | null; note: string};
export type Collection = {id: string; title: string; rows: CollectionRow[]};
export type CapturePayload = {type: 'text'; text: string} | {type: 'url'; url: string} | {type: 'file'; name: string; bytes: number};
export type LifeInboxItem =
  | {id: string; kind: 'collection'; title: string; payload: {rows: CollectionRow[]}}
  | {id: string; kind: 'capture'; title: string; payload: CapturePayload};
export const LIFE_INBOX_PAGE_SIZE = 30;
export const COLLECTION_PAGE_SIZE = 20;

const STORAGE = 'lemma.example.life-collections.v1';
const demoProposal = {
  id: 'demo-reading-collection',
  kind: 'collection',
  title: 'Analysis reading list',
  payload: {rows: [{position: 1, title: 'Sequences and limits', url: 'https://example.com/limits', note: 'Revisit examples'}]},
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
    .select('id,title,rows:life_collection_rows(position,title,url,note)')
    .order('created_at', {ascending: false}).order('id')
    .order('position', {referencedTable: 'rows'}).range(offset, offset + COLLECTION_PAGE_SIZE);
  if (error) throw new Error('Collections could not be loaded');
  return data as Collection[];
}

export async function saveCollection(demo: boolean, item: Extract<LifeInboxItem, {kind: 'collection'}>) {
  if (demo) {
    const collections = demoCollections();
    if (!collections.some(row => row.id === item.id)) {
      localStorage.setItem(STORAGE, JSON.stringify([{id: item.id, title: item.title, rows: item.payload.rows}, ...collections]));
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

function csvCell(value: string) {
  const safe = /^(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function collectionCsv(rows: readonly CollectionRow[]): string {
  return ['Title,URL,Note', ...rows.map(row => [row.title, row.url ?? '', row.note].map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export function downloadLifeFile(name: string, blob: Blob) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
