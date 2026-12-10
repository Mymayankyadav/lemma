import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router';
import {X} from 'lucide-react';
import type {ReadingBlocksContent, ReadingReferences, SectionContent} from '../shared/readingContent';
import {sectionPath, type ReaderBook, type ReadingLayer, type ReadingSection, type ReadingTarget} from '../shared/readingModel';
import {ReadingBlocks} from '../read/ReadingBlocks';
import {canPeekReference, referencePreview, type OpenReaderPeek} from './referencePreview';
import './readerReferencePeek.css';

export type {OpenReaderPeek} from './referencePreview';

type PeekRequest = {target: ReadingTarget; layer: ReadingLayer; trigger: HTMLAnchorElement};
type Peek = PeekRequest & ({status: 'loading' | 'error'} | {
  status: 'ready'; preview: ReadingBlocksContent; references: ReadingReferences;
});

export function useReaderPeek({book, section, content, loadSection}: {
  book: ReaderBook; section: ReadingSection; content?: SectionContent;
  loadSection: (id: string) => Promise<SectionContent | undefined>;
}) {
  const navigate = useNavigate();
  const [peek, setPeek] = useState<Peek | null>(null);
  const sequence = useRef(0);
  const opener = useRef<HTMLAnchorElement | null>(null);
  useLayoutEffect(() => () => { sequence.current++; }, []);

  const close = useCallback(({restoreFocus = true}: {restoreFocus?: boolean} = {}) => {
    const request = ++sequence.current;
    const trigger = opener.current;
    opener.current = null;
    setPeek(null);
    if (!restoreFocus) return;
    window.requestAnimationFrame(() => {
      if (sequence.current === request && trigger?.isConnected) trigger.focus({preventScroll: true});
    });
  }, []);

  const open: OpenReaderPeek = (target, layer, trigger) => {
    const {anchor} = target;
    const targetKind = book.sections.find(entry => entry.id === target.sectionId)?.kind;
    if (!canPeekReference(target, targetKind)) return false;
    const request = {target, layer, trigger};
    if (target.sectionId === section.id && content) {
      const preview = referencePreview(content, layer, anchor, targetKind);
      if (!preview) return false;
      sequence.current++;
      opener.current = trigger;
      setPeek({...request, status: 'ready', preview, references: content.references});
      return true;
    }
    const id = ++sequence.current;
    opener.current = trigger;
    setPeek({...request, status: 'loading'});
    void (async () => {
      try {
        const destination = await loadSection(target.sectionId);
        if (id !== sequence.current) return;
        const preview = destination && referencePreview(destination, layer, anchor, targetKind);
        if (!destination || !preview) {
          opener.current = null;
          setPeek(null);
          void navigate(sectionPath(book.id, target, layer));
          return;
        }
        setPeek({...request, status: 'ready', preview, references: destination.references});
      } catch {
        if (id === sequence.current) setPeek({...request, status: 'error'});
      }
    })();
    return true;
  };

  return {peek, open, close};
}

export function ReaderReferencePeek({book, peek, close, wide}: {
  book: string; peek: Peek; close: () => void; wide: boolean;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const {trigger} = peek;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, [wide]);

  useLayoutEffect(() => {
    closeButton.current?.focus({preventScroll: true});
    const element = dialog.current;
    if (!element) return;
    const footer = element.closest('.reader-view')?.querySelector('.reader-askbar');
    const position = () => {
      const gap = 10;
      const viewportHeight = window.innerHeight;
      const availableBottom = Math.min(viewportHeight, footer?.getBoundingClientRect().top ?? viewportHeight);
      if (footer) {
        // The legacy phone shell anchors native dialogs by their bottom edge.
        element.style.bottom = `${viewportHeight - availableBottom + gap}px`;
        element.style.maxHeight = `min(65dvh, ${Math.max(0, availableBottom - 2 * gap)}px)`;
      }
      const {top, bottom} = trigger.getBoundingClientRect();
      const height = element.offsetHeight;
      const lastTop = availableBottom - height - gap;
      const above = top - height - gap;
      const preferred = bottom + gap <= lastTop ? bottom + gap : above;
      element.style.setProperty('--reader-peek-top', Math.max(gap, Math.min(lastTop, preferred)) + 'px');
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    if (footer) observer.observe(footer, {box: 'border-box'});
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [trigger, wide]);

  useEffect(() => {
    if (!wide) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) close();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [close, wide]);

  const body = <>
    <header className="reader-peek-heading">
      <h2 id={title}>Reference peek</h2>
      <button ref={closeButton} type="button" className="reader-icon" onClick={() => close()} aria-label="Close reference peek">
        <X size={19} aria-hidden="true"/>
      </button>
    </header>
    <div className="reader-peek-body">
      {peek.status === 'ready' ? <ReadingBlocks book={book} content={peek.preview} references={peek.references} layer={peek.layer}/> :
        <p className="reader-support" role="status">{peek.status === 'loading' ? 'Opening reference…' : 'This reference could not be opened.'}</p>}
      <Link className="reader-text-button reader-peek-visit" to={sectionPath(book, peek.target, peek.layer)}
        state={{readerFocus: 'heading'}}>Go to reference</Link>
    </div>
  </>;
  return wide ? <aside className="reader-original-pane reader-reference-peek" aria-labelledby={title}>{body}</aside> :
    <dialog className="reader-reference-peek reader-reference-popover" ref={dialog} aria-labelledby={title}
      onCancel={event => {event.preventDefault(); close();}} onClick={event => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
      }}>{body}</dialog>;
}
