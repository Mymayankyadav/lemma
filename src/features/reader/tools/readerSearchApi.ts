import {createClient} from '@supabase/supabase-js';
import {LemmaError} from '../../../data/api';
import {authGeneration, authOwner, authSignedOut} from '../../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../../data/env';
import {liveClient} from '../../../data/live/client';
import {reader} from '../../../data/reader';
import {liveReader} from '../shared/liveReader';
import {indexSections, type ReadingLayer} from '../shared/readingModel';
import {localSearchLabels, SEARCH_PAGE_SIZE, type ReaderSearchHit, type SearchKind} from './search';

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

export async function readerSearchPage(
  owner: string, query: string, book: string | null, offset: number, signal: AbortSignal,
) {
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
      return fetch(input, init);
    }},
  });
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
  return {hits, nextOffset: rows.length > SEARCH_PAGE_SIZE ? offset + SEARCH_PAGE_SIZE : null};
}

/** Numbered targets in the source file can be absent from saved section text. */
export async function searchLibraryLabels(
  owner: string, currentBook: string, query: string, signal: AbortSignal, addHits: (hits: ReaderSearchHit[]) => void,
) {
  const verify = verifySearchAccount(owner, signal);
  let offset: number | null = 0;
  let partial = false;
  while (offset !== null) {
    verify();
    const page = await reader.listBooks({offset, limit: 8});
    for (const row of page.rows) {
      if (row.source_id === currentBook) continue;
      verify();
      try {
        const book = await liveReader.book(row.source_id);
        verify();
        const first = book && indexSections(book.sections).contents[0]?.section;
        if (!book || !first) continue;
        const content = await liveReader.section(book, first);
        verify();
        const hits = localSearchLabels(book, first.id, content, query).filter(hit => hit.layer === 'original');
        if (hits.length) addHits(hits);
      } catch {
        verify();
        partial = true;
      }
    }
    offset = page.nextOffset;
  }
  return partial;
}
