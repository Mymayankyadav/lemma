import {reader, type ReaderPage, type ReaderPageRequest} from '../../../data/reader';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {READER_LAYERS, sectionPath, type ReadingSection} from '../shared/readingModel';
import {loadCrashPlanQuoteSources} from './planData';
import type {CheckParagraph} from './planNavigation';
import {planReadingLayer} from './planner';
import {makeCheckParagraphLinks} from './quickCheckModel';

export function withCurrentBookReading(snapshot: LiveReadingBook, current: Pick<LiveReadingBook, 'position' | 'progress'>): LiveReadingBook {
  return {...snapshot, position: current.position, progress: current.progress};
}

async function findRow<Row extends {id: string}>(id: string, read: (request: ReaderPageRequest) => Promise<ReaderPage<Row>>) {
  let offset: number | null = 0;
  while (offset !== null) {
    const page: ReaderPage<Row> = await read({offset, limit: 500});
    const row = page.rows.find(row => row.id === id);
    if (row) return row;
    if (page.nextOffset !== null && page.nextOffset <= offset) throw new Error('The paragraph could not be loaded.');
    offset = page.nextOffset;
  }
  return null;
}

async function readCheckedSection(book: LiveReadingBook, section: ReadingSection) {
  const source = await loadCrashPlanQuoteSources(book.id, section.id);
  const content = await liveReader.section(book, section);
  const current = await loadCrashPlanQuoteSources(book.id, section.id);
  if (READER_LAYERS.some(layer => source[layer] !== current[layer])) throw new Error('The text changed while opening the paragraph.');
  return {section, content, source};
}

/** Resolve the check against fresh content and keep the exact snapshot that supplied the target. */
export async function resolvePlanParagraph(book: LiveReadingBook, {planId, blockId, checkId, questionId}: CheckParagraph) {
  const [plan, check] = await Promise.all([
    findRow(planId, request => reader.listPlans(book.id, request)),
    findRow(checkId, request => reader.listChecks(book.id, request)),
  ]);
  const block = plan?.blocks.find(block => block.id === blockId);
  const question = check?.questions.find(question => question.id === questionId);
  if (!block || !question || check?.plan_id !== planId || check?.block_id !== blockId) return null;

  const sectionIds = block.section_ids.map(id => id.toLowerCase());
  const sections = book.sections.filter(section => sectionIds.includes(section.id));
  const documents: Awaited<ReturnType<typeof readCheckedSection>>[] = [];
  for (let start = 0; start < sections.length; start += 8) {
    documents.push(...await Promise.all(sections.slice(start, start + 8).map(section => readCheckedSection(book, section))));
  }
  const sources = documents.flatMap(({section, content, source}) => READER_LAYERS.flatMap(layer => {
    const blocks = content[layer]?.blocks;
    return blocks ? [{sectionId: section.id, layer, blocks, source: source[layer]}] : [];
  }));
  const first = documents.find(document => document.section.id === sectionIds[0]);
  const preferred = first ? planReadingLayer({...first.section, availableLayers: READER_LAYERS.filter(layer => !!first.content[layer])})?.layer : undefined;
  const link = makeCheckParagraphLinks(book.id, sources, preferred)(question);
  if (!link) return null;
  const [pathname, search] = link.split('?');
  const snapshot = documents.find(document => sectionPath(book.id, {sectionId: document.section.id}) === pathname);
  if (!snapshot) return null;

  const query = new URLSearchParams(search);
  if (!query.get('anchor')) return null;
  query.set('planId', planId);
  query.set('blockId', blockId);
  return {sectionId: snapshot.section.id, content: snapshot.content, query};
}
