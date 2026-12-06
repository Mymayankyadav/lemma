import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router';
import {BookOpen, Bookmark, ChevronLeft, ChevronRight, List, Search, SquarePen, X} from 'lucide-react';
import {
  bookReadPercent, chapterFor, LAYER_TITLE, READER_LAYERS, sectionCount, sectionPath, siblingSections,
  type ReaderBook, type ReadingLayer, type ReadingPosition, type ReadingAnchor, type ReadingSection,
  type ProgressChange, type SectionIndex, type ReadingTarget,
} from '../shared/readingModel';
import type {SectionContent, WrittenLayer} from '../shared/readingContent';
import AskPanel from '../ask/AskPanel';
import PassageActions, {type PassageEdit} from '../ask/PassageActions';
import PassageEditor, {type EditPassage} from '../ask/PassageEditor';
import ReadAlongPanel from '../ask/ReadAlongPanel';
import {passageKey, sectionPassage, type AskIntent, type Passage} from '../ask/model';
import {savePassageMark, usePassageHighlights} from '../ask/passageMarks';
import {usePassageAsk} from '../ask/usePassageAsk';
import type {ReadAlong} from '../ask/useReadAlong';
import {ReadingBlocks, ReadingHeading} from './ReadingBlocks';
import ReaderContents from './ReaderContents';
import ReaderDialog from './ReaderDialog';
import {useReaderLayout} from './ReaderFrame';
import {useReadingSession} from './useReadingSession';
import '../ask/ask.css';

const PdfOriginal = lazy(() => import('./PdfOriginal'));
const dateFormat = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', year: 'numeric'});

type Sheet = 'contents' | 'search' | 'bookmark' | 'ask' | 'original' | 'share';
type Props = {
  book: ReaderBook;
  owner: string;
  projectSlug?: string;
  sharing: ReadAlong;
  index: SectionIndex;
  section: ReadingSection;
  layer: ReadingLayer;
  content?: SectionContent;
  restore: ReadingAnchor | null;
  target?: string;
  page?: number;
  openPdf: boolean;
  error: boolean;
  retry: () => void;
  focus?: 'layer' | 'heading';
  loadPdf: () => Promise<string | null>;
  savePosition: (position: ReadingPosition) => Promise<void>;
  saveProgress: (change: ProgressChange) => Promise<void>;
};

function CitationList({book, written}: {book: ReaderBook; written: WrittenLayer}) {
  if (!written.citations.length) return null;
  return <nav className="reader-citations" aria-label="Original citations">
    {written.citations.map((citation, index) => <Link key={index}
      to={sectionPath(book.id, citation, 'original')} state={{readerFocus: 'heading'}}>
      {citation.label}
    </Link>)}
  </nav>;
}

function Attribution({written}: {written: WrittenLayer}) {
  if (!written.claude) return null;
  const date = written.writtenAt ? new Date(written.writtenAt) : undefined;
  return <p className="reader-attribution">Written by Claude{date && Number.isFinite(date.valueOf())
    ? <> · <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time></> : null}</p>;
}

function labelForPage(page: number | undefined, pageCount: number | null) {
  if (page === undefined) return undefined;
  return 'p. ' + page + (pageCount ? ' of ' + pageCount : '');
}

export default function ReadingView(props: Props) {
  const {book, owner, projectSlug, sharing, index, section, layer, content, restore, target, error, retry, loadPdf, savePosition, saveProgress} = props;
  const navigate = useNavigate();
  const layout = useReaderLayout();
  const wide = layout === 'wide';
  const [openSheet, setSheet] = useState<Sheet | null>(() => !wide && book.pdf && props.openPdf ? 'original' : null);
  const sheet = wide && (openSheet === 'original' || openSheet === 'contents') ? null : openSheet;
  const [page, setPage] = useState(props.page ?? restore?.page ?? section.pageFrom ?? (book.pdf ? 1 : undefined));
  const [saveError, setSaveError] = useState(false);
  const [passageStatus, setPassageStatus] = useState('');
  const [editor, setEditor] = useState<EditPassage | null>(null);
  const highlightWrite = useRef<{key: string; operationId: string; busy: boolean} | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const layerRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const asideTitle = useRef<HTMLHeadingElement>(null);
  const asking = sheet === 'ask';
  const ask = usePassageAsk(owner, book.id, book.title, section.id, asking, sharing.attached);
  const {previous, next} = siblingSections(index, section);
  const {number, total} = sectionCount(index, section);
  const chapter = chapterFor(index, section);
  const pageLabel = labelForPage(page, book.pageCount);
  const percent = bookReadPercent(index, book.progress);
  const written = layer === 'original' ? undefined : content?.[layer];
  const heading = content?.original.blocks[0]?.type === 'heading' ? content.original.blocks[0] : undefined;
  const hasOriginalText = !!content?.original.blocks.some(block => block.type !== 'heading');
  const canRead = layer === 'original' ? hasOriginalText || book.pdf : !!written;
  const sectionRead = book.progress.some(row => row.sectionId === section.id && row.layer === layer && row.state === 'done');
  const inlinePdf = book.pdf && layer === 'original' && !wide && !hasOriginalText;
  const session = useReadingSession({
    sectionId: section.id, layer, restore, target, page, ready: !!content && !error,
    trackTime: canRead,
    savePosition, saveProgress, reportError: () => setSaveError(true),
  });
  const refreshHighlights = usePassageHighlights(owner, book.id, section.id, session.root);

  useLayoutEffect(() => {
    if (props.focus === 'layer') layerRef.current?.focus({preventScroll: true});
    else if (props.focus === 'heading' && !target) headingRef.current?.focus({preventScroll: true});
  }, [props.focus, target]);
  useLayoutEffect(() => {
    if (wide && asking) asideTitle.current?.focus({preventScroll: true});
  }, [wide, asking]);
  useEffect(() => {
    if (!passageStatus) return;
    const timeout = window.setTimeout(() => setPassageStatus(''), 4500);
    return () => window.clearTimeout(timeout);
  }, [passageStatus]);

  function closeAsk() {
    setSheet(null);
    askRef.current?.focus({preventScroll: true});
  }

  function visit(target: ReadingTarget, nextLayer = layer, focus: Props['focus'] = 'heading') {
    session.flush();
    void navigate(sectionPath(book.id, target, nextLayer), {state: {readerFocus: focus}});
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const focused = event.target instanceof Element ? event.target : null;
      if (wide && asking && !editor && event.key === 'Escape') {
        event.preventDefault();
        closeAsk();
        return;
      }
      if (sheet || editor) return;
      if (focused?.closest('input,textarea,select,[contenteditable],dialog,.reader-figure,.reader-pdf,[data-math-scroll]')) return;
      if (window.getSelection()?.isCollapsed === false) return;
      const key = event.key.toLowerCase();
      if (key === 'arrowleft' || key === 'arrowright') {
        const scrollArea = focused?.closest('.reader-table,.reader-code');
        if (scrollArea && scrollArea.scrollWidth > scrollArea.clientWidth) return;
      }
      if (key === '/') {
        event.preventDefault();
        setSheet('search');
      } else if (key === 'l') {
        event.preventDefault();
        session.flush();
        const nextLayer = READER_LAYERS[(READER_LAYERS.indexOf(layer) + 1) % READER_LAYERS.length];
        void navigate(sectionPath(book.id, {sectionId: section.id, page}, nextLayer), {state: {readerFocus: 'layer'}});
      } else if (key === 'arrowleft' && previous) {
        event.preventDefault();
        session.flush();
        void navigate(sectionPath(book.id, {sectionId: previous.id}, layer), {state: {readerFocus: 'heading'}});
      } else if (key === 'arrowright' && next) {
        event.preventDefault();
        if (content) session.finish();
        void navigate(sectionPath(book.id, {sectionId: next.id}, layer), {state: {readerFocus: 'heading'}});
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [asking, book.id, content, editor, layer, navigate, next, page, previous, section.id, session, sheet, wide]);

  function changePage(number: number) {
    setPage(number);
    session.changed();
  }

  const original = book.pdf
    ? <Suspense fallback={<p className="reader-support" role="status">Opening original PDF…</p>}>
      <PdfOriginal loadUrl={loadPdf} page={page ?? 1} onPage={changePage}/>
    </Suspense>
    : content ? <ReadingBlocks book={book.id} content={content.original} references={content.references} primary={false}/> : null;
  const minutes = section.minutes[layer];
  const metadata = [
    section.label && (section.label.startsWith('§') || !/^\d/.test(section.label) ? section.label : '§' + section.label),
    minutes !== undefined && Math.max(1, Math.round(minutes)) + ' min',
    number > 0 && total > 1 && number + ' of ' + total + (chapter ? ' in chapter' : ' in book'),
  ].filter(Boolean).join(' · ');
  const headerDetail = [
    chapter ? (chapter.label ? 'Ch. ' + chapter.label : chapter.title) : (section.label ?? null),
    pageLabel,
    percent > 0 && percent + '% read',
  ].filter(Boolean).join(' · ');

  const contents = <ReaderContents book={book} index={index} section={section} layer={layer} onVisit={() => setSheet(null)}/>;
  function openAsk() {
    if (!ask.pinned) ask.pin(sectionPassage(section, layer, page));
    setSheet('ask');
  }
  function askPassage(passage: Passage, question: string, intent: AskIntent) {
    ask.pin(passage);
    setSheet('ask');
    void ask.send(passage, question, intent);
  }
  async function editPassage(passage: Passage, kind: PassageEdit) {
    setPassageStatus('');
    if (kind !== 'highlight') { setEditor({kind, passage}); return; }
    if (highlightWrite.current?.busy) return;
    const key = passageKey(passage);
    const operationId = highlightWrite.current?.key === key ? highlightWrite.current.operationId : crypto.randomUUID();
    highlightWrite.current = {key, operationId, busy: true};
    try {
      await savePassageMark(book.id, passage, operationId);
      setPassageStatus('Passage highlighted.');
      void refreshHighlights();
    } catch { setPassageStatus('Could not save the highlight. Select the passage and try again.'); }
    finally { highlightWrite.current.busy = false; }
  }
  function share() {
    setSheet('share');
    if (sharing.canStart && !sharing.busy && !sharing.needsEnable) {
      session.flush();
      void sharing.start();
    }
  }
  const openOriginal = () => {
    if (book.pdf && wide) {
      if (asking) closeAsk();
      else document.getElementById('reader-original-title')?.focus({preventScroll: true});
    }
    else if (book.pdf) setSheet('original');
    else visit({sectionId: section.id}, 'original');
  };
  const conversation = <AskPanel owner={owner} book={book.id} pdf={book.pdf} section={section} index={index}
    ask={ask} attached={sharing.attached} edit={setEditor}/>;
  const selectionActions = <>
    <PassageActions root={session.root} section={section.id} onAsk={askPassage} onEdit={(passage, kind) => {void editPassage(passage, kind);}}/>
    <div className={passageStatus ? 'reader-passage-notice' : 'sr-only'} role="status">{passageStatus}</div>
  </>;

  const travel = <nav className="reader-travel" aria-label="Section navigation">
        {previous ? <Link to={sectionPath(book.id, {sectionId: previous.id}, layer)} state={{readerFocus: 'heading'}}
          aria-label={'Previous section, ' + previous.title} aria-keyshortcuts="ArrowLeft"><ChevronLeft size={16} aria-hidden="true"/>{previous.label ?? 'Previous'}</Link> : <span/>}
        {wide && <span className="reader-keys" aria-hidden="true"><kbd>←</kbd><kbd>→</kbd> section <kbd>/</kbd> search <kbd>L</kbd> layer</span>}
        {next ? <Link to={sectionPath(book.id, {sectionId: next.id}, layer)} state={{readerFocus: 'heading'}}
          aria-label={'Next section, ' + next.title} aria-keyshortcuts="ArrowRight" onClick={() => {if (content) session.finish();}}>
          {next.label ?? 'Next'}<ChevronRight size={16} aria-hidden="true"/>
        </Link> : content && !error && canRead ? <button type="button" className="reader-text-button"
          aria-disabled={sectionRead || undefined} onClick={() => {if (!sectionRead) session.finish();}}>
          <span aria-live="polite">{sectionRead ? 'Section read' : 'Finish section'}</span>
        </button> : <span/>}
  </nav>;

  return <div ref={session.root} className="reader-view" data-layout={layout} onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('a[href^="#/read/"]')) session.flush();
  }}>
    <header className="reader-top">
      <div className="reader-identity">
        <Link className="reader-icon" to={book.returnTo} aria-label="Back"><ChevronLeft size={20} aria-hidden="true"/></Link>
        <div><p className="reader-book-title" title={book.title}>{book.title}</p>
          {headerDetail && <p className="reader-meta">{headerDetail}</p>}
        </div>
      </div>
      <div className="reader-layers" role="group" aria-label="Reading layer">
        {READER_LAYERS.map(choice => <button key={choice} ref={layer === choice ? layerRef : undefined}
          type="button" aria-pressed={layer === choice} aria-keyshortcuts={layer === choice ? "L" : undefined} onClick={() => {
            if (choice !== layer) visit({sectionId: section.id, page}, choice, 'layer');
          }}>{LAYER_TITLE[choice]}</button>)}
      </div>
      <div className="reader-actions">
        <button type="button" className="reader-icon reader-share-toggle" aria-label="Read with Claude" title="Read with Claude"
          aria-haspopup="dialog" data-connected={sharing.attached || undefined} onClick={share}>
          <BookOpen size={18} aria-hidden="true"/>
        </button>
        {wide && <button type="button" ref={askRef} className="reader-icon" aria-label="Ask the book" title="Ask the book"
          aria-expanded={asking} onClick={asking ? closeAsk : openAsk}><SquarePen size={18} aria-hidden="true"/></button>}
        <button type="button" className="reader-icon reader-search-toggle" aria-label="Search book" aria-keyshortcuts="/"
          aria-haspopup="dialog" onClick={() => setSheet('search')}>
          <Search size={18} aria-hidden="true"/>{wide && <><span>Search book</span><kbd aria-hidden="true">/</kbd></>}
        </button>
        <button type="button" className="reader-icon reader-bookmark" aria-label="Bookmark" aria-haspopup="dialog" onClick={() => setSheet('bookmark')}>
          <Bookmark size={18} aria-hidden="true"/>
        </button>
        {!wide && <button type="button" className="reader-icon" aria-label="Contents" aria-haspopup="dialog" onClick={() => setSheet('contents')}>
          <List size={20} aria-hidden="true"/>
        </button>}
      </div>
    </header>

    <div className="reader-panes">
      {wide && <aside className="reader-contents-pane" aria-labelledby="reader-contents-title">
        <h2 id="reader-contents-title">Contents</h2>{contents}
      </aside>}
      <div ref={session.scroller} className="reader-section-scroll" tabIndex={0} role="region" aria-labelledby="reader-section-title">
        <article className="reader-section" data-reader-passage={layer} data-reader-page={book.pdf ? page : undefined}>
          <header className="reader-section-heading">
            {metadata && <p data-reader-passage-ignore>{metadata}</p>}
            <h1 id="reader-section-title" tabIndex={-1} ref={headingRef} data-reader-anchor={layer === 'original' ? heading?.id : undefined}>
              {heading && content && !book.pdf ? <ReadingHeading book={book.id} content={content.original} references={content.references}/> : section.title}
            </h1>
          </header>
          {saveError && <p className="reader-support" role="status" data-reader-passage-ignore>Reading progress could not sync yet.</p>}
          {error ? <div className="reader-message">
            <p role="status">This section could not be opened.</p>
            <button type="button" className="reader-control" onClick={retry}>Try again</button>
          </div> : !content ? <p className="reader-support" role="status">Opening section…</p> : layer === 'original' ? <>
            {book.pdf && !wide && !inlinePdf && <button type="button" className="reader-control reader-open-original" onClick={openOriginal} aria-haspopup="dialog">Original page</button>}
            {inlinePdf ? (sheet === 'original' ? null : original) : !hasOriginalText && <p className="reader-support">
              {book.pdf ? 'The original page is in the side panel.' : 'This section has no original text.'}
            </p>}
            <ReadingBlocks book={book.id} content={content.original} references={content.references} omitHeading/>
          </> : written ? <>
            <div className="reader-written-meta"><Attribution written={written}/>
              <button type="button" className="reader-text-button" onClick={openOriginal}>Show original</button>
            </div>
            {written.stale && <p className="reader-support">The original changed after this layer was written.</p>}
            <ReadingBlocks book={book.id} content={written} references={content.references} layer={layer}/>
            <CitationList book={book} written={written}/>
          </> : <div className="reader-message">
            <p>{LAYER_TITLE[layer]} hasn’t been written for this section yet.</p>
            <button type="button" className="reader-control" onClick={openAsk} aria-haspopup={wide ? undefined : 'dialog'}>Ask Claude</button>
          </div>}
          {!wide && travel}
        </article>
      </div>
      {wide && (asking ? <aside className="reader-ask-aside" aria-labelledby="reader-ask-title">
        <header><h2 ref={asideTitle} id="reader-ask-title" tabIndex={-1}>Ask Claude</h2>
          <button type="button" className="reader-icon" onClick={closeAsk} aria-label="Close ask claude"><X size={19} aria-hidden="true"/></button>
        </header>
        {conversation}
      </aside> : <aside className="reader-original-pane" aria-labelledby="reader-original-title">
        <h2 id="reader-original-title" tabIndex={-1}>{book.pdf ? 'Original page' : 'Original'}</h2>
        <div className="reader-original-body" data-reader-passage={book.pdf ? undefined : 'original'}>{original}</div>
      </aside>)}
      {wide && travel}
    </div>

    {!wide && <footer className="reader-askbar">
      <button type="button" ref={askRef} className="reader-ask-prompt" onClick={openAsk} aria-haspopup="dialog">
        <span aria-hidden="true"/>Ask Claude about this section…
      </button>
      <button type="button" className="reader-icon reader-ask-icon" onClick={openAsk} aria-label="Ask Claude" aria-haspopup="dialog">
        <SquarePen size={17} aria-hidden="true"/>
      </button>
    </footer>}

    {sheet && !(wide && asking) && <ReaderDialog key={sheet} title={{contents: 'Contents', search: 'Search book', bookmark: 'Bookmark',
      ask: 'Ask Claude', original: 'Original page', share: 'Read with Claude'}[sheet]}
      onClose={() => setSheet(null)}>
      {sheet === 'contents' ? contents : sheet === 'original' ? <>{original}{selectionActions}</> : sheet === 'ask' ? conversation :
        sheet === 'share' ? <ReadAlongPanel sharing={sharing} index={index} section={section}/> :
          <p className="reader-support">{{search: 'Book search is coming soon.', bookmark: 'Reader bookmarks are coming soon.'}[sheet]}</p>}
    </ReaderDialog>}
    {editor && <ReaderDialog title={editor.kind === 'note' ? 'Note on this passage' : 'Make a card'} onClose={() => setEditor(null)}>
      <PassageEditor edit={editor} owner={owner} book={book.id} projectSlug={projectSlug}
        onSave={message => { setEditor(null); setPassageStatus(message); }}/>
    </ReaderDialog>}
    {sheet !== 'original' && selectionActions}
  </div>;
}
