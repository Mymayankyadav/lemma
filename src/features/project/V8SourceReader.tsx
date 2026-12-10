import {BookOpen, ChevronLeft, ChevronRight, ScanText} from 'lucide-react';
import {lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import type {Source} from '../../data/types';
import {Tex} from '../../ui/Tex';
import {Skeleton} from '../../ui/v8';

const PdfOriginal = lazy(() => import('../reader/read/PdfOriginal'));

export function V8SourceReader({source, page, count, total, pdfUrl, editing = false, navigatingDisabled, onPage, onScanPageCount, onManage, record, children}: {
  source: Source;
  page: number;
  count: number;
  total: number | null;
  pdfUrl?: string | null;
  editing?: boolean;
  navigatingDisabled: boolean;
  onPage: (page: number) => void;
  onScanPageCount: (count: number) => void;
  onManage?: () => void;
  record: ReactNode;
  children: ReactNode;
}) {
  const [scan, setScan] = useState(false);
  useEffect(() => {if (editing) setScan(true);}, [editing]);
  const [jump, setJump] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const jumpTrigger = useRef<HTMLButtonElement>(null);
  const loadPdf = useCallback(async () => pdfUrl ?? null, [pdfUrl]);
  const canJump = total !== null || count > 1;
  const pageLabel = total ? `Page ${page} of ${total}` : `Page ${page}`;

  function move(next: number) {
    onPage(next);
    scroll.current?.scrollTo({top: 0, behavior: 'instant'});
  }

  function closeJump() {
    setJump(false);
    requestAnimationFrame(() => jumpTrigger.current?.focus({preventScroll: true}));
  }

  function jumpTo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = Number(new FormData(event.currentTarget).get('page'));
    if (!Number.isSafeInteger(next) || next < 1 || next > count || navigatingDisabled) return;
    move(next);
    closeJump();
  }

  return <section aria-label={`Page transcription for ${source.title}`} className="v8-source-reader">
    <div ref={scroll} className="v8-source-reader-scroll">
      <div className="v8-source-reader-heading">
        <h3><Tex source={source.title}/></h3>
        {pdfUrl && <button type="button" className="v8-control v8-action-button" aria-expanded={scan} onClick={() => setScan(value => !value)}>
          <ScanText size={17} aria-hidden="true"/>{scan ? 'Hide scan' : 'Show scan'}
        </button>}
      </div>
      <div className="v8-source-page-layout" data-scan={scan && !!pdfUrl || undefined}>
        {scan && pdfUrl && <section className="v8-source-scan source-card" aria-label="Original scan">
          <Suspense fallback={<Skeleton rows={2} label="Loading scan"/>}>
            <PdfOriginal loadUrl={loadPdf} page={page} exactPage onPageCount={onScanPageCount} label={`Original scan, page ${page}`}/>
          </Suspense>
        </section>}
        <div className="v8-source-transcript source-card">{children}</div>
      </div>
      <section className="v8-source-group" aria-label="Page record">
        <h3>Page record</h3>
        <dl className="v8-source-record source-card">{record}</dl>
      </section>
      {onManage && <button type="button" className="v8-control v8-action-button" onClick={onManage}>
        <BookOpen size={17} aria-hidden="true"/>Manage this source
      </button>}
    </div>
    <nav aria-label="Source pages" className="v8-source-page-bar">
      {jump && <form onSubmit={jumpTo} aria-label="Jump to a source page">
        <label>Page <input type="number" className="v7-field" name="page" min={1} max={count} defaultValue={page} required autoFocus/></label>
        <button type="submit" className="v8-control v8-action-button v8-primary">Go</button>
        <button type="button" className="v8-control v8-action-button" onClick={closeJump}>Cancel</button>
      </form>}
      <div className="v8-source-page-nav">
        <button type="button" className="v8-control v8-action-button" aria-label="Previous PDF page" disabled={page <= 1 || navigatingDisabled}
          onClick={() => {setJump(false); move(page - 1);}}><ChevronLeft size={20} aria-hidden="true"/></button>
        <button type="button" ref={jumpTrigger} className="v8-control v8-action-button"
          aria-label={canJump ? `${pageLabel}, jump to page` : pageLabel}
          aria-expanded={jump} disabled={!canJump || navigatingDisabled}
          onClick={() => jump ? closeJump() : setJump(true)}>{total ? `${page} / ${total}` : pageLabel}</button>
        <button type="button" className="v8-control v8-action-button" aria-label="Next PDF page" disabled={page >= count || navigatingDisabled}
          onClick={() => {setJump(false); move(page + 1);}}><ChevronRight size={20} aria-hidden="true"/></button>
      </div>
    </nav>
  </section>;
}
