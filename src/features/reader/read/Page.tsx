import {useCallback, useEffect, useMemo, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {Link, Navigate, useLocation, useParams} from 'react-router';
import {authOwner} from '../../../data/authBoundary';
import {readDeviceSession} from '../../../data/deviceSession';
import {lastReadingPosition, updateBookProgress} from '../shared/access';
import type {SectionContent} from '../shared/readingContent';
import {indexSections, resolveReadingVisit, siblingSections, type ReadingPosition, type ProgressChange, type ReaderBook} from '../shared/readingModel';
import {getMode} from '../../../data/mode';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {PROGRESS_FLUSH_MS} from '../shared/readingPosition';
import ReaderFrame from './ReaderFrame';
import ReadingView from './ReadingView';
import {CrashPlanReading, PlanPage, useCrashPlanNavigation} from '../plan/PlanPage';
import {PlanParagraphVisit} from '../plan/PlanParagraphVisit';
import {canFinishCrashPlanSection, rememberCrashPlanReading, resumeCrashPlanReading, saveCrashPlanReading} from '../plan/planData';

function Empty({message, onRetry}: {message: string; onRetry?: () => void}) {
  return <div className="reader-empty">
    <h1>Reader</h1>
    <p role="status">{message}</p>
    {onRetry && <button type="button" className="reader-control" onClick={onRetry}>Try again</button>}
    <Link to="/projects">Back to Paths</Link>
  </div>;
}

export default function Page() {
  const {book: bookId = '', section: sectionId} = useParams();
  const location = useLocation();
  const planRedirect = useCrashPlanNavigation(bookId);
  const onPlan = new URLSearchParams(location.search).get('plan') === '1';
  return planRedirect
    ? <ReaderFrame><Navigate to={planRedirect} state={location.state} replace/></ReaderFrame>
    : <ReadingPage key={onPlan ? `plan:${location.pathname}` : location.key} bookId={bookId} sectionId={sectionId}/>;
}

function ReadingPage({bookId, sectionId}: {bookId: string; sectionId?: string}) {
  const location = useLocation();
  const demo = getMode() === 'demo';
  const queryClient = useQueryClient();
  const owner = authOwner() ?? readDeviceSession()?.ownerId ?? null;
  const bookKey = useMemo(() => ['reader-book', owner, bookId], [owner, bookId]);
  const bookQuery = useQuery({queryKey: bookKey, queryFn: () => liveReader.book(bookId), enabled: !demo,
    staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false});
  const [hasOpened, setHasOpened] = useState(false);
  useEffect(() => {
    if (bookQuery.isFetchedAfterMount && !bookQuery.isFetching && !bookQuery.isError) setHasOpened(true);
  }, [bookQuery.isFetchedAfterMount, bookQuery.isFetching, bookQuery.isError]);
  const book = bookQuery.data;
  const openedBook = book?.id;
  const openedOwner = book?.ownerId;
  const index = useMemo(() => indexSections(book?.sections ?? []), [book?.sections]);
  const query = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const readingQuery = new URLSearchParams(query);
  readingQuery.delete('plan');
  const returnTo = location.pathname + (readingQuery.toString() ? '?' + readingQuery : '');
  useEffect(() => {
    if (demo || !openedBook || !openedOwner || !hasOpened) return;
    let active = true, resuming = false;
    const resumePosition = async () => {
      if (resuming) return;
      resuming = true;
      try {
        const saved = await liveReader.resumePosition(openedBook, openedOwner);
        if (active && saved) queryClient.setQueryData<ReaderBook | null>(bookKey, old => lastReadingPosition(old, saved));
      } catch { /* Keep the pending observation for the next reconnect or tick. */ }
      finally {resuming = false;}
    };
    void resumePosition();
    const interval = window.setInterval(() => {void resumePosition();}, PROGRESS_FLUSH_MS);
    window.addEventListener('online', resumePosition);
    void liveReader.resumeProgress(openedBook, progress => {
      queryClient.setQueryData<ReaderBook | null>(bookKey, old => updateBookProgress(old, progress));
    }, openedOwner).then(() => resumeCrashPlanReading(openedBook, openedOwner)).then(() => {
      void queryClient.invalidateQueries({queryKey: ['reader-crash-plan', bookKey[1], openedBook]});
    }).catch(() => {});
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('online', resumePosition);
    };
  }, [demo, openedBook, openedOwner, hasOpened, bookKey, queryClient]);
  // A saved position should choose the initial bare-route visit only. Autosaving must not move the reader.
  return <ReaderFrame>{demo ? <Empty message="Open your signed-in library to read a book."/> :
    !hasOpened && bookQuery.isError ? <Empty message="This book could not be opened." onRetry={() => {void bookQuery.refetch();}}/> :
    !hasOpened ? <Empty message="Opening book…"/> :
    !book ? <Empty message="Book unavailable."/> :
    query.get('plan') !== '1' && (query.has('checkId') || query.has('questionId')) ?
      <PlanParagraphVisit key={location.key} book={book} query={query} bookKey={bookKey}>
        {({book, index, sectionId, query, content}) => <Visit entry={location.key} book={book} index={index} sectionId={sectionId}
          query={query} pinnedContent={content} bookKey={bookKey} queryClient={queryClient}/>}
      </PlanParagraphVisit> :
    !book.sections.length ? <Empty message="This book has no reading sections yet."/> :
    query.get('plan') === '1' ? <PlanPage key={book.id} book={book} owner={owner} returnTo={returnTo}
      returnSectionId={resolveReadingVisit(index, book.position, sectionId, readingQuery).section?.id}/> :
    <Visit key={location.key} entry={location.key} book={book} index={index} sectionId={sectionId} query={query}
      focus={(location.state as {readerFocus?: 'layer' | 'heading'} | null)?.readerFocus}
      bookKey={bookKey} queryClient={queryClient}/>}
  </ReaderFrame>;
}

type VisitProps = {
  book: LiveReadingBook;
  entry: string;
  index: ReturnType<typeof indexSections>;
  sectionId: string | undefined;
  query: URLSearchParams;
  focus?: 'layer' | 'heading';
  bookKey: readonly unknown[];
  queryClient: ReturnType<typeof useQueryClient>;
  pinnedContent?: SectionContent;
};

function Visit({book, entry, index, sectionId, query, focus, bookKey, queryClient, pinnedContent}: VisitProps) {
  // The navigation entry owns the initial position, even as autosaving updates the book cache.
  const [visit] = useState(() => resolveReadingVisit(index, book.position, sectionId, query,
    !pinnedContent && window.history.state?.readerVisitedTarget === entry));
  const [finishedInReader, setFinishedInReader] = useState(false);
  const section = visit.section;
  const planId = query.get('planId'), blockId = query.get('blockId');
  const loadPdf = useCallback(() => liveReader.pdfUrl(book.id, book.ownerId), [book.id, book.ownerId]);
  const content = useQuery({
    queryKey: [...bookKey, 'section', section?.id, book.structureVersion],
    queryFn: () => liveReader.section(book, section!),
    enabled: !!section && !pinnedContent,
    refetchOnWindowFocus: false,
  });
  const sectionContent = pinnedContent ?? content.data;
  const canRead = sectionContent && (visit.layer === 'original'
    ? book.pdf || sectionContent.original.blocks.some(block => block.type !== 'heading')
    : !!sectionContent[visit.layer]);
  const alreadyRead = book.progress.some(row => row.sectionId === section?.id && row.layer === visit.layer && row.state === 'done');
  // The Reader's ordinary Finish section is disabled for a completed last section. A new plan can review it again.
  const checkFinish = !!(!finishedInReader && canRead && alreadyRead && planId && section && !siblingSections(index, section).next);
  const finishEligibility = useQuery({
    queryKey: [...bookKey, 'finish-plan-section', planId, blockId, section?.id],
    queryFn: () => canFinishCrashPlanSection(book.id, planId!, blockId, section!.id, book.ownerId),
    enabled: checkFinish, staleTime: 0,
  });
  async function savePosition(position: ReadingPosition) {
    queryClient.setQueryData<ReaderBook | null>(bookKey, old => lastReadingPosition(old, position));
    if (!pinnedContent && (query.has('anchor') || query.has('page')) && (window.history.state?.key ?? 'default') === entry &&
      window.history.state?.readerVisitedTarget !== entry) {
      // HashRouter keeps its key and state through reload. A followed deep link
      // can now resume from the position read after its initial jump.
      window.history.replaceState({...window.history.state, readerVisitedTarget: entry}, '');
    }
    const saved = await liveReader.savePosition(book.id, position, book.ownerId);
    if (saved) queryClient.setQueryData<ReaderBook | null>(bookKey, old => lastReadingPosition(old, saved));
  }
  async function saveProgress(change: ProgressChange) {
    const intent = rememberCrashPlanReading(book.id, planId, blockId, change, book.ownerId);
    const progress = await liveReader.saveProgress(book.id, change, book.ownerId);
    queryClient.setQueryData<ReaderBook | null>(bookKey, old => updateBookProgress(old, progress));
    try {
      await saveCrashPlanReading(book.id, planId, change, intent);
    } finally {
      if (planId && (change.finished || change.seconds > 0)) {
        void queryClient.invalidateQueries({queryKey: ['reader-crash-plan', bookKey[1], book.id]});
      }
    }
  }
  function saveReaderProgress(change: ProgressChange) {
    if (!change.finished) return saveProgress(change);
    setFinishedInReader(true);
    return saveProgress(change).catch(error => {
      setFinishedInReader(false);
      throw error;
    });
  }
  if (!section) return <Empty message="This section is no longer in the book."/>;
  const finishSection = checkFinish && finishEligibility.isSuccess && finishEligibility.data
    ? () => saveProgress({sectionId: section.id, layer: visit.layer, seconds: 0, finished: true}) : undefined;
  const retryFinishEligibility = checkFinish && finishEligibility.isError ? () => {void finishEligibility.refetch();} : undefined;
  return <CrashPlanReading bookId={book.id} sectionId={section.id} layer={visit.layer} onFinishSection={finishSection}
    onRetryEligibility={retryFinishEligibility}>
    <ReadingView book={book} index={index} section={section} layer={visit.layer} content={sectionContent}
      restore={visit.restore} target={visit.anchor} page={visit.page} openPdf={visit.openPdf} focus={focus}
      loadPdf={loadPdf} error={content.isError && !sectionContent}
      retry={() => {void content.refetch();}} savePosition={savePosition} saveProgress={saveReaderProgress}/>
  </CrashPlanReading>;
}
