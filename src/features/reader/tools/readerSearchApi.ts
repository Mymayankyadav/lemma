import {createClient} from '@supabase/supabase-js';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {LemmaError} from '../../../data/api';
import {authGeneration, authOwner, authSignedOut} from '../../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../../data/env';
import {liveClient} from '../../../data/live/client';
import {reader} from '../../../data/reader';
import {MAX_PAGE_CHARS} from '../../../pdf/text-source';
import {MAX_SOURCE_FILE_BYTES, textKind} from '../../../pdf/validate';
import {parseReaderDocument, type ReaderBlock} from '../../../reader/doc';
import {indexedSectionBlocks, indexOriginal, nativePageTarget} from '../shared/documentModel';
import {liveReader} from '../shared/liveReader';
import {indexSections, type ReadingLayer} from '../shared/readingModel';
import {originalDocumentSearchHits, originalPageMatcher, readingFindHits} from './originalSearch';
import {searchPdfDocument, searchPdfLabels} from './pdfSearch';
import {isPdfDeclarationLabelQuery, isReaderLabelQuery, localSearchLabels, SEARCH_PAGE_SIZE, type ReaderSearchHit, type SearchKind} from './search';

type SearchRow = {
  hit_id: string;
  book_id: string;
  book_title: string;
  section_id: string;
  section_title: string;
  layer: ReadingLayer;
  kind: SearchKind;
  anchor: string | null;
  page: number | null;
  snippet: string;
  excerpt: string | null;
  quote: string | null;
  rank: number;
};

export function readerSearchOwner() {
  if (authSignedOut()) return null;
  return authOwner() ?? readDeviceSession()?.ownerId ?? null;
}

function verifySearchAccount(owner: string, signal: AbortSignal) {
  const generation = authGeneration();
  const device = readDeviceSession();
  return () => {
    signal.throwIfAborted();
    const current = authGeneration(), session = readDeviceSession();
    const restored = generation === 0 && current === 1 && authOwner() === owner;
    if (readerSearchOwner() !== owner || (current !== generation && !restored) ||
        (device && (session?.sessionId !== device.sessionId || session?.ownerId !== device.ownerId))) {
      throw new LemmaError('auth', 'The signed-in account changed.');
    }
  };
}

async function readerSearchClient(owner: string, signal: AbortSignal) {
  const verify = verifySearchAccount(owner, signal);
  verify();
  const {data: {session}, error: sessionError} = await liveClient().auth.getSession();
  verify();
  const saved = readDeviceSession();
  if (sessionError || !session || session.user.id !== owner ||
      (saved && deviceSessionId(session.access_token, owner) !== saved.sessionId)) {
    throw new LemmaError('auth', 'Sign in to search your books.');
  }
  if (!supabaseUrl || !supabasePublishableKey) throw new LemmaError('server', 'Lemma Supabase configuration is missing.');
  const token = session.access_token;
  // Keep retries on the same verified bearer, including during an account switch.
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: {fetch: (input, init) => {
      verify();
      return fetch(input, {...init, signal});
    }},
  });
  return {db, verify};
}

function continuesParagraph(previous: string | undefined, next: string | undefined) {
  return !!previous && !!next && !previous.includes('\n\n') && !next.includes('\n\n') &&
    (previous.length === MAX_PAGE_CHARS || previous.length === MAX_PAGE_CHARS - 1 && (next.codePointAt(0) ?? 0) > 0xffff);
}

async function refineVirtualPageHits(
  db: Awaited<ReturnType<typeof readerSearchClient>>['db'], hits: ReaderSearchHit[], owner: string, signal: AbortSignal, verify: () => void,
) {
  const byBook = new Map<string, {hit: ReaderSearchHit; page: number; quote: string}[]>();
  for (const hit of hits) {
    const {page, quote} = hit;
    if (hit.kind !== 'page' || hit.layer !== 'original' || hit.anchor || !page || !quote) continue;
    const pages = byBook.get(hit.bookId) ?? [];
    pages.push({hit, page, quote});
    byBook.set(hit.bookId, pages);
  }
  for (const [id, pages] of byBook) {
    verify();
    try {
      const book = await liveReader.book(id);
      verify();
      if (!book || book.ownerId !== owner || book.pdf || (book.source.storage_path && !book.nativeOriginal)) continue;
      const outline = book.source.outline ?? [];
      const starts = new Set(outline.map(item => item.page));
      const filename = book.source.filename ?? '';
      const native = book.nativeOriginal;
      // Native attachments store Markdown pages except when they retain an
      // earlier raw TeX index. Inspect the saved heading starts in that case.
      const namedKind = native ? native.format === 'latex' ? null : 'md' : textKind({name: filename, type: ''});
      const recentStarts = namedKind ? [] : [...starts].reverse();
      const requested = new Set<number>();
      if (!namedKind) requested.add(outline[0]?.page ?? 1);
      for (const {page} of pages) {
        requested.add(page);
        if (page > 1 && !starts.has(page)) requested.add(page - 1);
        if (!starts.has(page + 1)) requested.add(page + 1);
        if (!namedKind) requested.add(recentStarts.find(start => start <= page) ?? 1);
      }
      const {data, error} = await db.from('source_pages').select('page,body')
        .eq('user_id', owner).eq('source_id', id).in('page', [...requested]).abortSignal(signal);
      verify();
      if (error) continue;
      const rows: {page: number; body: string}[] = data ?? [];
      const bodies = new Map(rows.map(({page, body}) => [page, body]));
      const tex = namedKind === 'tex' || !namedKind && rows.some(({page, body}) => native || outline.length
        ? starts.has(page) && /^\s*\\(?:chapter|section)\b/.test(body)
        : /^\s*\\(?:documentclass|chapter|section|subsection|begin\s*\{(?:document|theorem|proof|equation|align)\})/m.test(body));
      const pageFilename = (!native && filename) || (tex ? 'source.tex' : 'source.md');
      const {ordered} = indexSections(book.sections);
      const indexed = native && indexOriginal(native, book.sections);
      const outlineTarget = indexed && nativePageTarget(indexed, outline);
      const originals = new Map<string, ReaderBlock[]>();
      // The RPC can route to a broader heading. The page supplies the passage
      // evidence, and the full Original supplies its stable block ID.
      pageHit: for (const {hit, page, quote} of pages) {
        const scope = outlineTarget?.(page)?.sectionId ?? hit.sectionId;
        const start = ordered.findIndex(({section}) => section.id === scope);
        const body = bodies.get(page);
        if (start < 0 || !body) continue;
        const document = await parseReaderDocument(new File([body], pageFilename,
          {type: tex ? 'application/x-tex' : 'text/markdown'}));
        verify();
        const cutBefore = !starts.has(page) && continuesParagraph(bodies.get(page - 1), body);
        const cutAfter = !starts.has(page + 1) && continuesParagraph(body, bodies.get(page + 1));
        const match = originalPageMatcher(document, quote, cutBefore, cutAfter);
        if (!match) continue;
        let target: Pick<ReaderSearchHit, 'sectionId' | 'sectionTitle' | 'anchor'> | undefined;
        for (const {section, depth} of ordered.slice(start)) {
          if (section.id !== scope && depth <= ordered[start].depth) break;
          let blocks = indexed ? indexedSectionBlocks(indexed, section) ?? [] : originals.get(section.id);
          if (!blocks) {
            blocks = (await liveReader.section(book, section)).original.blocks;
            verify();
            originals.set(section.id, blocks);
          }
          for (const anchor of match(blocks)) {
            if (target) continue pageHit;
            target = {sectionId: section.id, sectionTitle: section.title, anchor};
          }
        }
        if (target) Object.assign(hit, target);
      }
    } catch {verify();}
  }
}

export async function readerSearchPage(
  owner: string, query: string, book: string | null, offset: number, signal: AbortSignal,
) {
  const {db, verify} = await readerSearchClient(owner, signal);
  const {data, error} = await db.rpc('reader_search', {
    p_query: query, p_book: book, p_offset: offset, p_limit: SEARCH_PAGE_SIZE + 1,
  }).abortSignal(signal);
  verify();
  if (error) throw new LemmaError('server', error.message);
  const rows: SearchRow[] = data ?? [];
  const hits: ReaderSearchHit[] = rows.slice(0, SEARCH_PAGE_SIZE).map(row => ({
    id: row.hit_id, bookId: row.book_id, bookTitle: row.book_title, sectionId: row.section_id,
    sectionTitle: row.section_title, layer: row.layer, kind: row.kind, anchor: row.anchor ?? undefined,
    page: row.page ?? undefined, snippet: row.snippet, excerpt: row.excerpt ?? undefined,
    quote: row.quote ?? undefined, rank: row.rank,
  }));
  await refineVirtualPageHits(db, hits, owner, signal, verify);
  verify();
  return {hits, nextOffset: rows.length > SEARCH_PAGE_SIZE ? offset + SEARCH_PAGE_SIZE : null};
}

/** Expand indexed section/layer rows into real matches before navigating there. */
export async function expandReaderFindHits(owner: string, query: string, hits: ReaderSearchHit[], signal: AbortSignal) {
  const verify = verifySearchAccount(owner, signal);
  verify();
  if (isReaderLabelQuery(query)) return {hits, partial: false};
  const books = new Map<string, Awaited<ReturnType<typeof liveReader.book>>>();
  const sections = new Map<string, Awaited<ReturnType<typeof liveReader.section>>>();
  const visited = new Set<string>();
  const expanded: ReaderSearchHit[] = [];
  let partial = false;
  for (const hit of hits) {
    verify();
    if (hit.kind === 'label' || hit.kind === 'answer' || hit.occurrence !== undefined) {expanded.push(hit); continue;}
    const key = JSON.stringify([hit.bookId, hit.sectionId, hit.layer]);
    if (visited.has(key)) continue;
    try {
      if (!books.has(hit.bookId)) books.set(hit.bookId, await liveReader.book(hit.bookId));
      verify();
      const book = books.get(hit.bookId);
      if (!book || book.ownerId !== owner) continue;
      const section = book.sections.find(row => row.id === hit.sectionId);
      if (!section) continue;
      const sectionKey = JSON.stringify([book.id, section.id]);
      if (!sections.has(sectionKey)) sections.set(sectionKey, await liveReader.section(book, section));
      verify();
      const blocks = sections.get(sectionKey)?.[hit.layer]?.blocks;
      if (blocks) {
        const matches = readingFindHits(book, section.id, hit.layer, blocks, query);
        if (matches.length) visited.add(key);
        // The index also matches separated words and hidden Markdown such as
        // link destinations. Keep its verified quote/excerpt when the rendered
        // text has no literal occurrence to expand.
        expanded.push(...(matches.length ? matches
          .map(match => ({...match, ...(book.pdf && hit.excerpt ? {excerpt: hit.excerpt} : {})})) : [hit]));
      }
    } catch {verify(); partial = true;}
  }
  return {hits: expanded, partial};
}

export async function readerFindPage(owner: string, query: string, book: string | null, offset: number, signal: AbortSignal) {
  const page = await readerSearchPage(owner, query, book, offset, signal);
  return {...page, ...await expandReaderFindHits(owner, query, page.hits, signal)};
}

let originalWork: Promise<unknown> = Promise.resolve();

/** File-backed originals can differ from the saved section body used by SQL. */
export function searchOriginalBooks(
  owner: string, currentBook: string, query: string, library: boolean, signal: AbortSignal,
  addHits: (hits: ReaderSearchHit[]) => void, occurrences = false,
) {
  // The parser has no cancellation input. Finish/discard an aborted parse before
  // starting another one, so typing never builds several large document trees.
  const work = originalWork.catch(() => {}).then(async () => {
    const {db, verify} = await readerSearchClient(owner, signal);
    let partial = false;
    async function scan(id: string) {
      verify();
      try {
        const book = await liveReader.book(id);
        verify();
        const first = book && indexSections(book.sections).contents[0]?.section;
        if (!book || !first) return;
        if ((book.pdf || !book.source.storage_path) && isReaderLabelQuery(query)) {
          // No-file imports may expose only slug aliases for numbered Markdown
          // headings. Check every parsed section for its printed declaration.
          const sections = !book.pdf && !book.nativeOriginal ? book.sections : [first];
          for (const section of sections) {
            verify();
            try {
              const content = await liveReader.section(book, section);
              verify();
              addHits(localSearchLabels(book, section.id, content, query).filter(hit => hit.layer === 'original'));
            } catch {verify(); partial = true;}
          }
        }
        if (book.pdf && isPdfDeclarationLabelQuery(query)) {
          try {
            for (let offset = 0; ; offset += 250) {
              const {data, error} = await db.from('source_pages').select('page,body')
                .eq('user_id', owner).eq('source_id', book.id).order('page').range(offset, offset + 249).abortSignal(signal);
              verify();
              if (error) throw new LemmaError('server', error.message);
              const pages: {page: number; body: string}[] = data ?? [];
              const hits = searchPdfLabels(book, query, pages);
              verify();
              if (hits.length) addHits(hits);
              if (pages.length < 250) break;
            }
          } catch {verify(); partial = true;}
        }
        if (book.nativeOriginal) {
          const hits = originalDocumentSearchHits(book, book.nativeOriginal, query, occurrences);
          verify();
          if (hits.length) addHits(hits);
          return;
        }
        if (!book.source.storage_path) return;
        const {data, error} = await db.storage.from('sources').createSignedUrl(book.source.storage_path, 300);
        verify();
        if (error || !data?.signedUrl) throw new LemmaError('server', 'The original book could not be opened.');
        const response = await fetch(data.signedUrl, {signal});
        verify();
        if (!response.ok || Number(response.headers.get('content-length')) > MAX_SOURCE_FILE_BYTES) {
          throw new LemmaError('server', 'The original book could not be searched.');
        }
        const blob = await response.blob();
        verify();
        if (blob.size > MAX_SOURCE_FILE_BYTES) throw new LemmaError('invalid', 'The original book is too large.');
        if (book.pdf) {
          const {getDocument, GlobalWorkerOptions} = await import('pdfjs-dist/legacy/build/pdf.mjs');
          verify();
          const data = new Uint8Array(await blob.arrayBuffer());
          verify();
          GlobalWorkerOptions.workerSrc = workerUrl;
          const hits = await searchPdfDocument(book, query, getDocument({data, useSystemFonts: true}), signal, verify, occurrences);
          verify();
          if (hits.length) addHits(hits);
          return;
        }
        const document = await parseReaderDocument(new File([blob], book.source.filename, {type: blob.type}));
        verify();
        const hits = originalDocumentSearchHits(book, document, query, occurrences);
        verify();
        if (hits.length) addHits(hits);
      } catch {
        verify();
        partial = true;
      }
    }
    await scan(currentBook);
    let offset: number | null = library ? 0 : null;
    while (offset !== null) {
      verify();
      const page = await reader.listBooks({offset, limit: 8});
      verify();
      for (const row of page.rows) if (row.source_id !== currentBook) await scan(row.source_id);
      offset = page.nextOffset;
    }
    return partial;
  });
  originalWork = work;
  return work;
}
