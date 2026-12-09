import {useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {skipToken, useQueries, useQuery, useQueryClient} from '@tanstack/react-query';
import {Link, useNavigate} from 'react-router';
import {Bookmark, Download, Highlighter, NotebookPen, Trash2} from 'lucide-react';
import {Dock} from '../../../ui/v7/Dock';
import {useWideSurface} from '../../../ui/v7/ChoiceSurface';
import {SheetHost} from '../../../ui/v7/Sheet';
import {Banner, Chip, ListRow, Skeleton, useSnackbar} from '../../../ui/v8';
import {LemmaError} from '../../../data/api';
import {subscribeDeviceSession} from '../../../data/deviceSession';
import type {ReaderColour, ReaderMark, ReaderMarkKind, ReaderQuoteAnchor} from '../../../data/reader';
import ReaderDialog from '../read/ReaderDialog';
import type {SectionContent} from '../shared/readingContent';
import type {ReaderBook, ReadingLayer, ReadingSection, SectionIndex} from '../shared/readingModel';
import {downloadMarks, filterMarks, markColours, markKinds, markLabel, markPath, marksMarkdown, sameMarkAnchor, type MarkStatus} from './markModel';
import {deleteReaderMark, listBookMarks, marksOwner, proposeHighlightCard, saveReaderMark, type MarkCommand} from './markStore';
import {resolveMarkLocation, resolveMarkSurfaces, type PdfMarkEvidence} from './markResolution';
import {pdfMarkEvidenceKey} from './pdfMarkEvidence';
import {usePdfMarkEvidence} from './usePdfMarkEvidence';
import {currentMarkLocation, markSurfaceSelector, readMarkSurfaces, revealMarkRange, selectedMark, type MarkSurface, type SelectedMark} from './markSurfaces';
import './readerMarks.css';

const noMarks: ReaderMark[] = [];
const highlightNames = [...markColours.map(colour => 'reader-mark-' + colour), 'reader-mark-note'];

function markPdfPane(range: Range) {
  const start = range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  return element?.closest('[data-reader-mark-pdf]');
}

type Options = {
  book: ReaderBook;
  ownerId?: string;
  sourceVersion?: number;
  index: SectionIndex;
  section?: ReadingSection;
  layer: ReadingLayer;
  page?: number;
  root: RefObject<HTMLElement | null>;
  targetMark?: string;
  content?: SectionContent;
  loadSection: (sectionId: string) => Promise<SectionContent>;
  loadPdf?: () => Promise<string | null>;
  flashTarget?: boolean;
};

type MarkLocation = {layer: ReadingLayer; anchor: ReaderQuoteAnchor};
type MarkDraft = MarkLocation & {kind: ReaderMarkKind; colour?: ReaderColour; note?: string};
type Notice = {message: string; error?: boolean};

function touchesMarkSurface(record: MutationRecord) {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(markSurfaceSelector)) return true;
  return [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element &&
    (node.matches(markSurfaceSelector) || node.querySelector(markSurfaceSelector)));
}

export function useMarkSurfaces(root: Options['root'], page: number | undefined, paintSaved: boolean, documentKey: string, enabled = true) {
  const [surfaces, setSurfaces] = useState<MarkSurface[]>([]);
  const [selection, setSelection] = useState<SelectedMark | null>(null);
  const queryClient = useQueryClient();
  const evidenceKey = useMemo(() => pdfMarkEvidenceKey(documentKey), [documentKey]);
  const {data: evidence} = useQuery<PdfMarkEvidence>({queryKey: evidenceKey, queryFn: skipToken});
  useLayoutEffect(() => {
    setSurfaces([]);
    setSelection(null);
    if (!enabled) return;
    if (!root.current) return;
    const element = root.current;
    let current: MarkSurface[] = [];
    let frame = 0;
    function selectionInside() {
      const selected = window.getSelection();
      const start = selected?.anchorNode;
      const parent = start instanceof Element ? start : start?.parentElement;
      return selected && !selected.isCollapsed && start && element.contains(start) && parent?.closest(markSurfaceSelector);
    }
    function read() {
      current = readMarkSurfaces(element, page);
      setSurfaces(current);
      for (const surface of current) {
        if (!surface.page || !surface.pageCount || !surface.documentId) continue;
        const cached = queryClient.getQueryData<PdfMarkEvidence>(evidenceKey);
        const previous = cached?.documentId === surface.documentId && cached.pageCount === surface.pageCount ? cached : undefined;
        if (previous?.pages.get(surface.page) === surface.text) continue;
        const pages = new Map(previous?.pages);
        pages.set(surface.page, surface.text);
        // Retain only text across visits, scoped by account/book/revision and
        // invalidated by the PDF fingerprint when the source file changes.
        queryClient.setQueryData(evidenceKey, {pageCount: surface.pageCount, documentId: surface.documentId, pages});
      }
    }
    function onSelection() {
      if (!selectionInside()) {setSelection(null); return;}
      if (!current.length) read();
      setSelection(selectedMark(current, window.getSelection()));
    }
    function index() {
      frame = 0;
      if (paintSaved || selectionInside()) read();
      onSelection();
    }
    setSurfaces([]);
    index();
    const observer = new MutationObserver(records => {
      if (!records.some(touchesMarkSurface)) return;
      current = [];
      setSurfaces([]);
      if (!frame && (paintSaved || selectionInside())) frame = window.requestAnimationFrame(index);
    });
    observer.observe(element, {childList: true, characterData: true, subtree: true});
    document.addEventListener('selectionchange', onSelection);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [root, page, paintSaved, queryClient, evidenceKey, enabled]);
  return {surfaces: enabled ? surfaces : [], selection: enabled ? selection : null, evidence: enabled ? evidence : undefined};
}

export function usePaintMarks(marks: ReaderMark[], positions: ReturnType<typeof resolveMarkSurfaces>, target: string | undefined, flashTarget = false) {
  const revealed = useRef<{target: string; page?: number; node: Node; offset: number} | undefined>(undefined);
  useLayoutEffect(() => {
    let flashTimer: number | undefined;
    const registry = globalThis.CSS?.highlights;
    if (registry && typeof Highlight === 'function') {
      const byColour = new Map<string, Range[]>();
      for (const mark of marks) {
        const name = mark.kind === 'note' ? 'reader-mark-note' : mark.kind === 'highlight' && 'reader-mark-' + (mark.colour ?? 'yellow');
        const ranges = positions.get(mark.id)?.ranges;
        if (!name || !ranges?.length) continue;
        if (!byColour.has(name)) byColour.set(name, []);
        byColour.get(name)!.push(...ranges);
      }
      for (const [name, ranges] of byColour) registry.set(name, new Highlight(...ranges));
    }
    const position = target ? positions.get(target) : undefined;
    const range = position?.ranges.find(item => markPdfPane(item)?.closest('dialog[open]')) ?? position?.ranges[0];
    const before = revealed.current;
    if (!target) revealed.current = undefined;
    if (target && range && (before?.target !== target || before?.page !== position?.page ||
        before?.node !== range.startContainer || before?.offset !== range.startOffset)) {
      revealed.current = {target, page: position?.page, node: range.startContainer, offset: range.startOffset};
      revealMarkRange(range);
      if (flashTarget && registry && typeof Highlight === 'function') {
        const flash = new Highlight(range);
        flash.priority = 1;
        registry.set('reader-mark-target', flash);
        flashTimer = window.setTimeout(() => registry.delete('reader-mark-target'), 1400);
      }
    }
    return () => {
      for (const name of highlightNames) registry?.delete(name);
      if (flashTimer !== undefined) {
        window.clearTimeout(flashTimer);
        registry?.delete('reader-mark-target');
      }
    };
  }, [marks, positions, target, flashTarget]);
}

export function useReaderMarks(options: Options) {
  const {book, section, layer, page, root, targetMark, content} = options;
  const currentOwner = useSyncExternalStore(subscribeDeviceSession, marksOwner, () => null);
  const openedOwner = options.ownerId ?? currentOwner;
  const owner = openedOwner === currentOwner ? openedOwner : null;
  const queryClient = useQueryClient();
  const key = ['reader-marks', owner, book.id] as const;
  const query = useQuery({queryKey: key, queryFn: ({signal}) => listBookMarks(owner!, book.id, signal), enabled: !!owner});
  const rows = owner ? query.data ?? noMarks : noMarks;
  const documentKey = JSON.stringify([openedOwner, book.id, book.structureVersion, options.sourceVersion]);
  const {surfaces, selection, evidence} = useMarkSurfaces(root, page,
    rows.some(mark => !!mark.anchor.exact && (mark.section_id === section?.id || book.pdf && mark.layer === 'original')),
    documentKey, !!owner);
  const nativeQuery = usePdfMarkEvidence({owner, book, index: options.index, marks: rows, documentKey, evidence, loadPdf: options.loadPdf});
  const resolved = useMemo(() => resolveMarkSurfaces(rows, section?.id ?? '', surfaces, content, book.pdf, {section, evidence}),
    [rows, section, surfaces, content, book.pdf, evidence]);
  usePaintMarks(rows, resolved, targetMark, options.flashTarget);

  const busy = useRef(false);
  const pending = useRef(new Map<string, string>());
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const navigate = useNavigate();

  function location(): MarkLocation {
    if (selection?.anchor) return {layer: selection.surface.layer, anchor: selection.anchor};
    const current = surfaces.length || !root.current ? surfaces : readMarkSurfaces(root.current, page);
    return {layer, anchor: currentMarkLocation(current, layer, page, book.pdf)};
  }

  function statusFor(mark: ReaderMark, markContent?: SectionContent): MarkStatus {
    if (!options.index.byId.has(mark.section_id)) return 'missing';
    const visible = resolved.get(mark.id)?.status;
    if (visible === 'found') return visible;
    const inferred = resolveMarkLocation(mark, mark.section_id === section?.id ? content : markContent, book.pdf,
      options.index.byId.get(mark.section_id), evidence).status;
    return inferred === 'unverified' ? visible ?? inferred : inferred;
  }

  function pageFor(mark: ReaderMark, markContent?: SectionContent) {
    return resolveMarkLocation(mark, mark.section_id === section?.id ? content : markContent, book.pdf,
      options.index.byId.get(mark.section_id), evidence).page ??
      resolved.get(mark.id)?.page ?? mark.anchor.page;
  }

  async function apply<T>(retryKey: string, execute: (id: string, confirmedOwner: string) => Promise<T>, failed: string) {
    if (busy.current || !owner || owner !== marksOwner()) return undefined;
    busy.current = true;
    setWorking(true);
    setNotice(null);
    const attempt = JSON.stringify([owner, retryKey]);
    try {
      const id = pending.current.get(attempt) ?? crypto.randomUUID();
      pending.current.set(attempt, id);
      const result = await execute(id, owner);
      pending.current.delete(attempt);
      return result;
    } catch (error) {
      if (error instanceof LemmaError && error.code !== 'server' && error.code !== 'offline') pending.current.delete(attempt);
      if (error instanceof LemmaError && error.code === 'conflict') {
        void queryClient.invalidateQueries({queryKey: key});
        setNotice({message: 'This mark changed. Review the refreshed marks and try again.', error: true});
      } else setNotice({message: failed, error: true});
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  async function create(draft: MarkDraft) {
    if (!section) return false;
    const patch = {kind: draft.kind, section_id: section.id, layer: draft.layer, anchor: draft.anchor,
      colour: draft.colour ?? null, note: draft.note ?? null};
    const existing = patch.kind === 'bookmark' && rows.some(row => row.kind === 'bookmark' && row.section_id === patch.section_id &&
      row.layer === patch.layer && sameMarkAnchor(row.anchor, patch.anchor));
    if (existing) {
      setNotice({message: 'Bookmark already saved.'});
      return true;
    }
    const changed = await apply(JSON.stringify(patch), (id, confirmed) => saveReaderMark(confirmed, {
      resource: 'reader_marks', operation: 'create', operationId: id, expectedVersion: 0, target: {source_id: book.id, id}, patch,
    }), 'Could not save the ' + draft.kind + '. Try again.');
    if (!changed || marksOwner() !== owner) return false;
    queryClient.setQueryData<ReaderMark[]>(key, old => [...(old ?? []).filter(mark => mark.id !== changed.id),
      {source_id: book.id, ...changed, ...patch}]);
    void queryClient.invalidateQueries({queryKey: key});
    window.getSelection()?.removeAllRanges();
    setNotice({message: markKinds[draft.kind] + ' saved.'});
    return true;
  }

  function restoreCachedMark(mark: ReaderMark) {
    queryClient.setQueryData<ReaderMark[]>(key, old => old?.some(row => row.id === mark.id) ? old : [...(old ?? []), mark]);
  }

  async function remove(mark: ReaderMark, undoable = false) {
    const command = (id: string): Extract<MarkCommand, {operation: 'delete'}> => ({resource: 'reader_marks', operation: 'delete', operationId: id,
      target: {source_id: book.id, id: mark.id}, expectedVersion: mark.version});
    const changed = await apply(JSON.stringify(['delete', mark.id, mark.version]), async (id, confirmed) => {
      if (!undoable) return saveReaderMark(confirmed, command(id));
      await queryClient.cancelQueries({queryKey: key});
      if (marksOwner() !== confirmed) throw new LemmaError('auth', 'The signed-in account changed.');
      queryClient.setQueryData<ReaderMark[]>(key, old => (old ?? []).filter(row => row.id !== mark.id));
      try {
        return await deleteReaderMark(confirmed, command(id));
      } catch (error) {
        if (marksOwner() === confirmed) restoreCachedMark(mark);
        throw error;
      }
    }, 'Could not remove the mark. Try again.');
    if (!changed || marksOwner() !== owner) return;
    queryClient.setQueryData<ReaderMark[]>(key, old => (old ?? []).filter(row => row.id !== mark.id));
    void queryClient.invalidateQueries({queryKey: key});
    if (typeof changed !== 'function') {
      setNotice({message: markKinds[mark.kind] + ' removed.'});
      return;
    }
    return async () => {
      await changed();
      if (marksOwner() !== owner) return;
      await queryClient.cancelQueries({queryKey: key});
      if (marksOwner() !== owner) return;
      restoreCachedMark(mark);
      void queryClient.invalidateQueries({queryKey: key});
    };
  }

  async function makeCard(mark: ReaderMark, page = pageFor(mark)) {
    const title = options.index.byId.get(mark.section_id)?.title ?? book.title;
    const id = await apply(JSON.stringify(['proposal', mark.id, mark.version, page]),
      (operationId, confirmed) => proposeHighlightCard(confirmed, mark, title, operationId, page),
      'Could not create a card proposal. Try again.');
    if (!id || marksOwner() !== owner) return;
    void queryClient.invalidateQueries({queryKey: ['proposals']});
    void queryClient.invalidateQueries({queryKey: ['home']});
    void navigate('/proposals?tab=cards&card=' + encodeURIComponent(id));
  }

  const target = rows.find(row => row.id === targetMark && row.section_id === section?.id && row.layer === layer);
  const targetStatus = target && statusFor(target);
  const targetPage = book.pdf && target?.layer === 'original' ? pageFor(target) : undefined;
  const nativeRange = target && resolved.get(target.id)?.ranges.some(range => markPdfPane(range));
  const targetPassage = target?.anchor.exact.trim() && targetPage && targetStatus === 'found' &&
    (!nativeRange || !globalThis.CSS?.highlights || typeof Highlight !== 'function')
    ? {page: targetPage, text: target.anchor.exact, colour: target.colour} : undefined;
  return {...options, owner, rows, query, nativeQuery, working, notice, selection, location, statusFor, pageFor, create, remove, makeCard,
    targetStatus, targetPage, targetPassage};
}

type Marks = ReturnType<typeof useReaderMarks>;

function MarkNotice({notice}: {notice: Notice | null}) {
  return notice ? <p className="reader-support" role={notice.error ? 'alert' : 'status'}>{notice.message}</p> : null;
}

export function ReaderMarkPassage({passage}: {passage: NonNullable<Marks['targetPassage']>}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // A relocated page can restore its PDF offset before the fallback appears.
    const dialog = ref.current?.closest('dialog');
    if (dialog) dialog.scrollTop = 0;
  }, [passage.page, passage.text]);
  return <aside ref={ref} className="reader-mark-passage" data-reader-mark-passage="" data-reader-mark-ignore="">
    <h2>Marked passage</h2>
    <p dir="auto"><mark data-mark-colour={passage.colour ?? undefined}>{passage.text}</mark></p>
  </aside>;
}

export function MarkToolbar({marks, onOpenMarks}: {marks: Marks; onOpenMarks: () => void}) {
  const [noteAt, setNoteAt] = useState<MarkLocation | null>(null);
  const [draft, setDraft] = useState('');
  function addNote(location: MarkLocation) {setDraft(''); setNoteAt(location);}
  const selection = marks.selection;
  const selected = selection?.anchor && {layer: selection.surface.layer, anchor: selection.anchor};
  const disabled = marks.working || !marks.owner;
  // Reader scopes v7 to its frame, so the shared fixed utility also pins the Dock outside the v7 shell.
  const popup = selection && <Dock className="reader-mark-selection fixed" role="group" aria-label="Mark selected text"
    onMouseDown={event => {if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();}}>
    {selected ? <>
      <div className="reader-mark-colours" role="group" aria-label="Highlight selection">
        {markColours.map(colour => <button key={colour} type="button" className="reader-icon" aria-label={'Highlight ' + colour}
          title={'Highlight ' + colour} disabled={disabled} onClick={() => {void marks.create({...selected, kind: 'highlight', colour});}}>
          <span aria-hidden="true" data-mark-colour={colour}/>
        </button>)}
      </div>
      <button type="button" className="reader-text-button" disabled={disabled} onClick={() => {void marks.create({...selected, kind: 'bookmark'});}}>Bookmark</button>
      <button type="button" className="reader-text-button" disabled={disabled} onClick={() => addNote(selected)}>Add note</button>
    </> : <p className="reader-support" role="status">Select up to 500 characters to mark.</p>}
  </Dock>;
  const portal = selection?.surface.element.closest('dialog');
  return <>
    <div className="reader-mark-toolbar" role="group" aria-label="Reading marks">
      {!selected && <>
        <button type="button" className="reader-text-button" disabled={disabled} onClick={() => {void marks.create({...marks.location(), kind: 'bookmark'});}}>
          <Bookmark size={15} aria-hidden="true"/>Bookmark
        </button>
        <button type="button" className="reader-text-button" disabled={disabled} onClick={() => addNote(marks.location())}>
          <NotebookPen size={15} aria-hidden="true"/>Add note
        </button>
      </>}
      <button type="button" className="reader-text-button" aria-haspopup="dialog" onClick={onOpenMarks}>View marks</button>
    </div>
    {portal && popup ? createPortal(popup, portal) : popup}
    <MarkNotice notice={marks.notice}/>
    {marks.targetStatus === 'missing' && <p className="reader-support" role="status">Quote no longer found.</p>}
    {marks.targetStatus === 'ambiguous' && <p className="reader-support" role="status">Quote matches multiple passages.</p>}
    {noteAt && <ReaderDialog title="Add note" onClose={() => setNoteAt(null)}>
      <form className="reader-mark-note-form" onSubmit={event => {
        event.preventDefault();
        if (draft.trim()) void marks.create({...noteAt, note: draft.trim(), kind: 'note'}).then(saved => {if (saved) setNoteAt(null);});
      }}>
        {noteAt.anchor.exact && <blockquote>{noteAt.anchor.exact}</blockquote>}
        <label>Note<textarea value={draft} maxLength={4000} rows={5} autoFocus required onChange={event => setDraft(event.target.value)}/></label>
        <button type="submit" className="reader-control" disabled={disabled || !draft.trim()}>Save note</button>
        {marks.notice?.error && <MarkNotice notice={marks.notice}/>}
      </form>
    </ReaderDialog>}
  </>;
}

function useMarkDetails(marks: Marks) {
  const sections = [...new Set(marks.rows.flatMap(mark => mark.anchor.exact && mark.section_id !== marks.section?.id &&
    marks.index.byId.has(mark.section_id) ? [mark.section_id] : []))];
  const texts = useQueries({queries: sections.map(id => ({
    queryKey: ['reader-marks-text', marks.owner, marks.book.id, marks.book.structureVersion, marks.sourceVersion, id],
    queryFn: async () => {
      if (!marks.owner || marks.owner !== marksOwner()) throw new LemmaError('auth', 'The signed-in account changed.');
      const content = await marks.loadSection(id);
      if (marks.owner !== marksOwner()) throw new LemmaError('auth', 'The signed-in account changed.');
      return content;
    },
    enabled: !!marks.owner,
  }))});
  const content = new Map(sections.map((id, index) => [id, texts[index].data]));
  const statusFor = (mark: ReaderMark) => marks.statusFor(mark, content.get(mark.section_id));
  const pageFor = (mark: ReaderMark) => marks.pageFor(mark, content.get(mark.section_id));
  const ordered = [...marks.rows].sort((a, b) =>
    (marks.index.byId.get(a.section_id)?.ord ?? Infinity) - (marks.index.byId.get(b.section_id)?.ord ?? Infinity));
  return {ordered, statusFor, pageFor};
}

export function MarksPanel({marks}: {marks: Marks}) {
  const [kind, setKind] = useState<ReaderMarkKind | ''>('');
  const [colour, setColour] = useState<ReaderColour | ''>('');
  const {ordered: all, statusFor, pageFor} = useMarkDetails(marks);
  const ordered = filterMarks(all, kind, colour);
  return <div className="reader-mark-panel">
    <div className="reader-mark-filters">
      <label>Kind<select aria-label="Mark kind" value={kind} onChange={event => setKind(event.target.value as ReaderMarkKind | '')}>
        <option value="">All kinds</option>
        {Object.entries(markKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Colour<select aria-label="Mark colour" value={colour} onChange={event => setColour(event.target.value as ReaderColour | '')}>
        <option value="">All colours</option>
        {markColours.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
      </select></label>
      <button type="button" className="reader-text-button" disabled={!marks.rows.length || marks.query.isFetching || !marks.owner} onClick={() => {
        downloadMarks(marks.book.title, marksMarkdown(marks.book, marks.index, marks.rows, statusFor, pageFor));
      }}><Download size={15} aria-hidden="true"/>Export Markdown</button>
    </div>
    <MarkNotice notice={marks.notice}/>
    {marks.nativeQuery.isFetching && <p className="reader-support" role="status">Checking Original marks…</p>}
    {marks.nativeQuery.isError && <div className="reader-message"><p role="status">Original marks could not be verified.</p>
      <button type="button" className="reader-control" onClick={() => {void marks.nativeQuery.refetch();}}>Try again</button></div>}
    {marks.query.isPending ? <p className="reader-support" role="status">Loading marks…</p> : null}
    {marks.query.isError && <div className="reader-message">
      <p role="status">Marks could not be loaded.</p>
      <button type="button" className="reader-control" onClick={() => {void marks.query.refetch();}}>Try again</button>
    </div>}
    {marks.query.isSuccess && !ordered.length && <p className="reader-support" role="status">
      {marks.rows.length ? 'No marks match these filters.' : 'No marks in this book yet.'}
    </p>}
    {ordered.length > 0 && <ul className="reader-mark-list">
      {ordered.map(mark => {
        const section = marks.index.byId.get(mark.section_id);
        const status = statusFor(mark);
        const page = pageFor(mark);
        return <li key={mark.id} data-reader-mark-status={status}>
          <p className="reader-mark-label">{mark.colour && <span aria-hidden="true" data-mark-colour={mark.colour}/>} {markLabel(mark, page)}</p>
          {section ? <Link to={markPath(marks.book, mark, page)} state={{readerFocus: 'heading'}}>{mark.anchor.exact || section.title}</Link> :
            mark.anchor.exact && <p>{mark.anchor.exact}</p>}
          {section && mark.anchor.exact && <p className="reader-mark-section">{section.title}</p>}
          {!section && <p className="reader-support">Section no longer available.</p>}
          {status === 'missing' && mark.anchor.exact ? <p className="reader-mark-detached">Quote no longer found.</p> :
            status === 'ambiguous' && <p className="reader-mark-detached">Quote matches multiple passages.</p>}
          {mark.note && <p className="reader-mark-note">{mark.note}</p>}
          <div className="reader-mark-row-actions">
            {mark.kind === 'highlight' && mark.anchor.exact && <button type="button" className="reader-text-button"
              disabled={marks.working || !marks.owner} onClick={() => {void marks.makeCard(mark, page);}}>Make a card</button>}
            <button type="button" className="reader-text-button" disabled={marks.working || !marks.owner}
              onClick={() => {void marks.remove(mark);}}>Remove {markKinds[mark.kind].toLowerCase()}</button>
          </div>
        </li>;
      })}
    </ul>}
  </div>;
}

const colourTitle = (value: ReaderColour) => value[0].toUpperCase() + value.slice(1);
const marksHeadings = {highlight: 'Highlights', note: 'Notes', bookmark: 'Bookmarks'} as const;
const markIcons = {highlight: Highlighter, note: NotebookPen, bookmark: Bookmark};

export function V8MarksPanel({marks, onVisit, onDismiss}: {marks: Marks; onVisit?: () => void; onDismiss: () => void}) {
  const [colour, setColour] = useState<ReaderColour | ''>('');
  const [noteAt, setNoteAt] = useState<MarkLocation | null>(null);
  const [draft, setDraft] = useState('');
  const {ordered, statusFor, pageFor} = useMarkDetails(marks);
  const {show} = useSnackbar();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [menuHost, setMenuHost] = useState<HTMLDialogElement | null>(null);
  const wideMenu = useWideSurface();
  useLayoutEffect(() => {
    // A wide row menu must portal inside the native modal to receive input.
    setMenuHost(wideMenu ? root.current?.closest('dialog') ?? null : null);
  }, [wideMenu]);
  const disabled = marks.working || !marks.owner;
  const rows = ordered.filter(mark => mark.kind !== 'highlight' || !colour || (mark.colour ?? 'yellow') === colour);

  function deletion(mark: ReaderMark) {
    let undo: Awaited<ReturnType<Marks['remove']>>;
    return {
      message: markKinds[mark.kind] + ' deleted',
      apply: async () => {
        // Release the modal so the shared snackbar is available to click and focus.
        onDismiss();
        undo = await marks.remove(mark, true);
        if (!undo) throw new Error('The reader did not delete the mark.');
      },
      revert: async () => {await undo?.();},
      onError: () => {
        if (marks.owner && marks.owner === marksOwner()) show({
          message: undo ? 'Could not restore the mark. Check Marks for the latest changes.' : 'Could not delete the mark. Try again.',
        });
      },
    };
  }

  return <div ref={root} className="reader-v8-marks"><SheetHost.Provider value={menuHost}>
    {marks.section && <div className="reader-v8-marks-actions">
      <button type="button" className="v8-control v8-action-button" disabled={disabled}
        onClick={() => {void marks.create({...marks.location(), kind: 'bookmark'});}}>Bookmark</button>
      <button type="button" className="v8-control v8-action-button" disabled={disabled}
        onClick={() => {setNoteAt(marks.location());}}>Add note</button>
    </div>}
    {noteAt && <form className="reader-v8-mark-note" onSubmit={event => {
      event.preventDefault();
      if (!draft.trim()) return;
      void marks.create({...noteAt, note: draft.trim(), kind: 'note'}).then(saved => {
        if (saved) {setDraft(''); setNoteAt(null);}
      });
    }}>
      {noteAt.anchor.exact && <blockquote dir="auto">{noteAt.anchor.exact}</blockquote>}
      <label>Note<textarea autoFocus value={draft} maxLength={4000} rows={3} onChange={event => setDraft(event.currentTarget.value)}/></label>
      <div className="reader-v8-marks-actions">
        <button type="submit" className="v8-control v8-action-button v8-primary" disabled={disabled || !draft.trim()}>Save note</button>
        <button type="button" className="v8-control v8-action-button" onClick={() => setNoteAt(null)}>Cancel</button>
      </div>
    </form>}
    <MarkNotice notice={marks.notice}/>
    {!marks.owner && <p role="status">Sign in to view your marks.</p>}
    {marks.owner && marks.query.isPending && <Skeleton rows={2} label="Loading marks"/>}
    {marks.query.isError && <Banner kind="error" title="Marks could not be loaded" onRetry={() => {void marks.query.refetch();}}/>}
    {marks.nativeQuery.isError && <Banner kind="error" title="Original marks could not be verified"
      onRetry={() => {void marks.nativeQuery.refetch();}}/>}
    {marks.query.isSuccess && !ordered.length && <p role="status">No marks in this book yet.</p>}
    {(Object.keys(marksHeadings) as ReaderMarkKind[]).map(kind => {
      const inGroup = rows.filter(mark => mark.kind === kind);
      const highlights = kind === 'highlight' && ordered.some(mark => mark.kind === 'highlight');
      if (!highlights && !inGroup.length) return null;
      return <section key={kind}>
        <h3>{marksHeadings[kind]}</h3>
        {highlights && <div className="reader-v8-mark-colours" role="group" aria-label="Filter highlight colours">
          <Chip selected={!colour} onClick={() => setColour('')}>All</Chip>
          {markColours.map(value => <Chip key={value} selected={colour === value} className="reader-v8-mark-colour"
            onClick={() => setColour(value)}><span aria-hidden="true" data-mark-colour={value}/>{colourTitle(value)}</Chip>)}
        </div>}
        {!inGroup.length && <p role="status">No {colour} highlights.</p>}
        <ul>
          {inGroup.map(mark => {
            const section = marks.index.byId.get(mark.section_id);
            const page = pageFor(mark);
            const status = statusFor(mark);
            const quote = mark.anchor.exact || section?.title || 'Unavailable section';
            const MarkIcon = markIcons[mark.kind];
            return <li key={mark.id} data-reader-mark-status={status}>
              <ListRow title={<span className="reader-v8-mark-quote" dir="auto">{quote}</span>}
                leading={mark.kind === 'highlight' ? <span data-mark-colour={mark.colour ?? 'yellow'} className="reader-v8-mark-swatch"/> : <MarkIcon size={18}/>}
                subtitle={<>
                  {mark.note && <span className="reader-v8-mark-note-text" dir="auto">{mark.note}</span>}
                  <span>{[mark.anchor.exact && section?.title, markLabel(mark, page)].filter(Boolean).join(' · ')}</span>
                  {!section && <span>Section no longer available.</span>}
                  {mark.anchor.exact && status === 'missing' && <span>Quote no longer found.</span>}
                  {status === 'ambiguous' && <span>Quote matches multiple passages.</span>}
                </>}
                onOpen={section ? () => {
                  onVisit?.();
                  void navigate(markPath(marks.book, mark, page), {state: {readerFocus: 'heading'}});
                } : undefined}
                menuLabel={'Actions for ' + quote}
                actions={mark.kind === 'highlight' && mark.anchor.exact ? [{
                  label: 'Make a card', disabled, onClick: () => {void marks.makeCard(mark, page);},
                }] : undefined}
                swipe={{left: {
                  label: 'Delete ' + markKinds[kind].toLowerCase(), icon: <Trash2 size={18}/>, disabled, destructive: true, undo: deletion(mark),
                }}}/>
            </li>;
          })}
        </ul>
      </section>;
    })}
    {!!ordered.length && <button type="button" className="v8-control v8-action-button reader-v8-marks-export"
      disabled={!marks.owner || marks.query.isFetching} onClick={() => {
        downloadMarks(marks.book.title, marksMarkdown(marks.book, marks.index, marks.rows, statusFor, pageFor));
      }}><Download size={16} aria-hidden="true"/>Export notes</button>}
  </SheetHost.Provider></div>;
}
