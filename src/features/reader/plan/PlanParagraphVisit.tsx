import {useMemo, type ReactNode} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {Link} from 'react-router';
import {authGeneration} from '../../../data/authBoundary';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import type {SectionContent} from '../shared/readingContent';
import {indexSections} from '../shared/readingModel';
import {resolvePlanParagraph, withCurrentBookReading} from './paragraphVisit';
import {planParagraphFromQuery} from './planNavigation';

type ResolvedVisit = NonNullable<Awaited<ReturnType<typeof resolvePlanParagraph>>> & {
  book: LiveReadingBook;
  index: ReturnType<typeof indexSections>;
};

function ParagraphStatus({message, backTo, alert, onRetry}: {
  message: string; backTo: string; alert?: boolean; onRetry?: () => void;
}) {
  return <div className="reader-empty">
    <h1>Reader</h1>
    <p role={alert ? 'alert' : 'status'}>{message}</p>
    {onRetry && <button type="button" className="reader-control" onClick={onRetry}>Try again</button>}
    <Link to={backTo}>Back to crash plan</Link>
  </div>;
}

export function PlanParagraphVisit({book: currentBook, query, bookKey, children}: {
  book: LiveReadingBook; query: URLSearchParams; bookKey: readonly unknown[]; children: (visit: ResolvedVisit) => ReactNode;
}) {
  const queryClient = useQueryClient();
  const bookId = currentBook.id;
  const reference = planParagraphFromQuery(query);
  const paragraph = useQuery({
    queryKey: [...bookKey, 'quick-check-paragraph', reference], enabled: !!reference,
    staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false,
    queryFn: async ({signal}) => {
      const book = await queryClient.fetchQuery({queryKey: bookKey, queryFn: () => liveReader.book(bookId), staleTime: 0});
      if (!book) return null;
      const generation = authGeneration();
      const previousSections = queryClient.getQueriesData<SectionContent>({queryKey: [...bookKey, 'section']});
      const target = await resolvePlanParagraph(book, reference!);
      if (!target) return null;

      // A layer switch returns to the ordinary Reader cache. Keep its document as fresh as this resolved visit.
      const sectionKey = [...bookKey, 'section', target.sectionId, book.structureVersion];
      const previous = previousSections.find(([key]) => key.at(-2) === target.sectionId && key.at(-1) === book.structureVersion)?.[1];
      const isCurrent = () => !signal.aborted && generation === authGeneration() &&
        queryClient.getQueryData<LiveReadingBook | null>(bookKey)?.structureVersion === book.structureVersion;
      if (isCurrent() && queryClient.getQueryData(sectionKey) === previous) {
        await queryClient.cancelQueries({queryKey: sectionKey, exact: true});
        if (isCurrent()) queryClient.setQueryData<SectionContent>(sectionKey, cached => cached === previous ? target.content : undefined);
      }
      return isCurrent() ? {...target, book} : null;
    },
  });
  const data = paragraph.data;
  const index = useMemo(() => indexSections(data?.book.sections ?? []), [data?.book.sections]);
  const back = new URLSearchParams({plan: '1'});
  const planId = query.get('planId');
  if (planId) back.set('planId', planId);
  const backTo = `/read/${encodeURIComponent(bookId)}?${back}`;
  if (reference && (paragraph.isFetching || paragraph.isPending)) {
    return <ParagraphStatus message="Opening paragraph…" backTo={backTo}/>;
  }
  if (!reference || paragraph.isError || !data) return <ParagraphStatus alert
    message={paragraph.isError ? 'Couldn’t open the paragraph.' : 'This paragraph is no longer available in the current text.'}
    backTo={backTo} onRetry={reference ? () => {void paragraph.refetch();} : undefined}/>;
  return children({...data, book: withCurrentBookReading(data.book, currentBook), index});
}
