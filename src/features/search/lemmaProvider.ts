import { searchEverything, type SearchDocument, type SearchKind } from '../../data/search/searchEverything';
import type { SearchProvider, SearchRow } from './types';

const names: Record<SearchKind, string> = {
  card: 'Card', concept: 'Concept', note: 'Note', source: 'Source', book: 'Book', book_section: 'Book section', task: 'Task',
  calendar_block: 'Calendar block', deadline: 'Deadline', project: 'Path', memory: 'Memory', collection: 'Collection',
  collection_row: 'Saved in a collection', capture: 'Capture', activity: 'Web activity', mail: 'Mail', proposal: 'Proposal',
  pinned_answer: 'Pinned answer', research_report: 'Research report',
};
const linkKinds: readonly SearchKind[] = ['collection_row', 'capture', 'activity', 'memory', 'source'];

function externalUrl(text: string): string | null {
  if (!/^https?:\/\/[^/\\\s]/i.test(text) || /[\u0000-\u001f\u007f\\]/.test(text)) return null;
  try { const url = new URL(text); return url.username || url.password ? null : url.href; }
  catch { return null; }
}

export function lemmaResult(doc: SearchDocument): SearchRow | null {
  const source = names[doc.kind];
  if (!source || !doc.title.trim() || !doc.url) return null;
  const id = `lemma:${doc.kind}:${doc.ref_id}`;
  const common = { id, title: doc.title, score: doc.score, updatedAt: doc.updated_at, trailing: 'Open' };
  const snippet = doc.snippet?.replace(/[«»]/g, '').replace(/\s+/g, ' ').trim();
  if (doc.host) {
    const url = externalUrl(doc.url);
    const origin = doc.kind === 'collection_row' && snippet ? `Saved in ${snippet}` : source;
    return url ? { ...common, group: 'Saved links', subtitle: `${origin} · ${new URL(url).host}`,
      action: { type: 'browser', url }, remember: true } : null;
  }
  if (!/^\/(?![\/\\])/.test(doc.url) || /[\u0000-\u001f\u007f\\]/.test(doc.url)) return null;
  return { ...common, group: 'Lemma', subtitle: snippet ? `${source} · ${snippet}` : source,
    action: { type: 'navigate', to: doc.url }, remember: doc.kind !== 'source' && doc.kind !== 'mail' };
}

const studyKinds:readonly SearchKind[]=['card','concept','note','source','book','book_section','project','proposal'];
const lifeKinds:readonly SearchKind[]=['task','calendar_block','deadline','memory','collection','collection_row','capture','activity','mail','pinned_answer','research_report'];
export function scopedLemmaKinds(scope:import('./types').SearchScope):readonly SearchKind[]|undefined {
  return scope==='study'?studyKinds:scope==='life'?lifeKinds:undefined;
}
export const lemmaProvider: SearchProvider = {
  id: 'lemma', budgetMs: 250,
  async search(context, signal) {
    if (context.privateMoney || !['all','lemma','study','life'].includes(context.scope) || context.query.length < 2) return [];
    // For an entered address, seek matches for the host without including the address's path or query string.
    const query = context.url ? new URL(context.url).hostname : context.query;
    const documents = await searchEverything(query, { kinds: scopedLemmaKinds(context.scope) ?? (context.kind === 'url' ? linkKinds : undefined), signal });
    return documents.flatMap(doc => { const row = lemmaResult(doc); return row ? [row] : []; });
  },
};
