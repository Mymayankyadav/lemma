import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Dock } from '../../../ui/v7/Dock';
import {IPadLinkHint} from '../../popout/IPadLinkHint';
import {popOutEnabled, watchOpenBeside} from '../../popout/browser';
import { topLayerElement } from '../../../ui/v7/layers';
import {useStudyLookupAvailable, studyLookupUrl} from '../../mini/studyLookup';
import {doiUrl} from '../read/doi';
import { askActions, canHighlightPassage, type AskIntent, type Passage } from './model';
import { passageSelector, selectedPassage } from './anchors';
import './v8Ask.css';

export type PassageEdit = 'highlight' | 'note' | 'card';

type Selected = {passage: Passage; range: Range; host: HTMLElement; pane: HTMLElement};
type Props = {
  root: RefObject<HTMLDivElement | null>; section: string; sending?: boolean; v8?: boolean;
  onAsk: (passage: Passage, question: string, intent: AskIntent, range?: Range) => void;
  onEdit: (passage: Passage, action: PassageEdit) => void;
  onLookUp?: (url: string) => boolean;
};

export default function PassageActions(props: Props) {
  const {root} = props;
  const beside = popOutEnabled();
  useEffect(() => {
    const doc = root.current?.ownerDocument;
    if (beside && doc) return watchOpenBeside(doc, window);
  }, [root, beside]);
  return <>
    {beside && <IPadLinkHint floating/>}
    <SelectionActions {...props}/>
  </>;
}

function SelectionActions({ root, section, sending = false, onAsk, onEdit, v8 = false, onLookUp }: Props) {
  const lookupAvailable = useStudyLookupAvailable();
  const [selected, setSelected] = useState<Selected | null>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const doc = container.ownerDocument;
    function selectionChanged() {
      const selection = doc.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        if (!firstAction.current?.parentElement?.contains(doc.activeElement)) setSelected(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const passage = selectedPassage(container!, range, section);
      const parent = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const pane = parent?.closest<HTMLElement>(passageSelector);
      setSelected(passage && pane ? {passage, range: range.cloneRange(), pane, host: pane.closest('dialog[open]') ?? container!} : null);
    }
    function selectionMenu(event: KeyboardEvent) {
      if (!firstAction.current || (event.key !== 'F10' || !event.shiftKey) && !(v8 && event.key === 'ContextMenu')) return;
      if (v8) {
        const layer = topLayerElement(doc);
        if (event.defaultPrevented || !toolbar.current?.hasAttribute('data-positioned') || (layer && !layer.contains(toolbar.current))) return;
        if (doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body && !toolbar.current.contains(doc.activeElement)) {
          menuTrigger.current = doc.activeElement;
        }
      }
      event.preventDefault();
      const action = v8 && firstAction.current.disabled
        ? toolbar.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]')
        : firstAction.current;
      action?.focus({ preventScroll: true });
    }
    doc.addEventListener('selectionchange', selectionChanged);
    doc.addEventListener('keydown', selectionMenu);
    if (v8) selectionChanged();
    return () => {
      doc.removeEventListener('selectionchange', selectionChanged);
      doc.removeEventListener('keydown', selectionMenu);
    };
  }, [root, section, v8]);

  useLayoutEffect(() => {
    if (!v8 || !selected || !toolbar.current) return;
    return watchToolbar(toolbar.current, selected);
  }, [v8, selected]);

  if (!selected) return null;
  const {passage, pane, host} = selected;
  const lookup = lookupAvailable ? doiUrl(passage.anchor.exact) ?? studyLookupUrl(passage.anchor.exact) : undefined;
  function dismiss() {
    menuTrigger.current = null;
    setSelected(null);
    root.current?.ownerDocument.getSelection()?.removeAllRanges();
  }
  function choose(run: (chosen: Passage) => void) {
    run(passage);
    dismiss();
  }
  if (v8) return createPortal(<div ref={toolbar} className="reader-v8-selection-toolbar" role="group"
    aria-label="Selected passage actions" aria-keyshortcuts="Shift+F10"
    onMouseDown={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const trigger = menuTrigger.current;
      dismiss();
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
      else pane.closest<HTMLElement>('[data-reader-scroll]')?.focus({preventScroll: true});
    }}>
    <button ref={firstAction} type="button" className="v8-control" disabled={sending}
      onClick={() => choose(chosen => onAsk(chosen, '', 'question', selected?.range))}>Ask</button>
    <button type="button" className="v8-control" disabled={sending}
      onClick={() => choose(chosen => onAsk(chosen, askActions[0].question, 'explain', selected?.range))}>Explain</button>
    <a className="v8-control" href={lookup ?? lookupUrl(passage)} target="_blank" rel="noreferrer" data-browser-from="reader"
      onClick={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (onLookUp?.(event.currentTarget.href)) event.preventDefault();
        dismiss();
      }}>Look up</a>
    <button type="button" className="v8-control" disabled={!canHighlightPassage(passage)}
      onClick={() => choose(chosen => onEdit(chosen, 'highlight'))}>Highlight</button>
    <button type="button" className="v8-control" onClick={() => choose(chosen => onEdit(chosen, 'card'))}>Make a card</button>
    {(sending || !canHighlightPassage(passage)) && <p className="reader-v8-ask-status" role="status">
      {sending ? 'Sending your question…' : 'Select up to 500 characters to highlight.'}
    </p>}
  </div>, host);

  return <Dock className="reader-passage-actions fixed" role="group" aria-label="Selected passage actions" aria-keyshortcuts="Shift+F10"
    onMouseDown={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        dismiss();
      }
    }}>
    {askActions.map((action, index) => <button key={action.intent} ref={index === 0 ? firstAction : undefined} type="button"
      disabled={sending}
      onClick={() => choose(chosen => onAsk(chosen, action.question, action.intent))}>{action.label}</button>)}
    <button type="button" disabled={!canHighlightPassage(passage)}
      onClick={() => choose(chosen => onEdit(chosen, 'highlight'))}>Highlight</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'note'))}>Note</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'card'))}>Card</button>
    {lookup && <a href={lookup} target="_blank" rel="noopener noreferrer" onClick={dismiss}>Look up</a>}
    {(sending || !canHighlightPassage(passage)) && <p className="reader-passage-action-status" role="status">
      {sending ? 'Sending your question. Wait before asking about another passage.' : 'Select up to 500 characters to highlight.'}
    </p>}
  </Dock>;
}

function lookupUrl(passage: Passage) {
  const url = new URL('https://en.wikipedia.org/w/index.php');
  url.searchParams.set('search', passage.anchor.exact);
  return url.href;
}

function watchToolbar(toolbar: HTMLDivElement, {range, host, pane}: Selected) {
  const win = host.ownerDocument.defaultView;
  if (!win) return;
  const scroller = pane.closest<HTMLElement>('[data-reader-scroll], .v8-sheet-body') ?? host;
  const viewport = win.visualViewport;
  function position() {
    const box = host.getBoundingClientRect();
    const scrollBox = scroller.getBoundingClientRect();
    const viewTop = viewport?.offsetTop ?? 0;
    const viewLeft = viewport?.offsetLeft ?? 0;
    const viewWidth = viewport?.width ?? win!.innerWidth;
    const viewHeight = viewport?.height ?? win!.innerHeight;
    const visibleLeft = Math.max(viewLeft, scrollBox.left);
    const visibleRight = Math.min(viewLeft + viewWidth, scrollBox.right);
    const visibleTop = Math.max(viewTop, scrollBox.top);
    const visibleBottom = Math.min(viewTop + viewHeight, scrollBox.bottom);
    const lines = Array.from(range.getClientRects?.() ?? []);
    const line = lines.find(rect => rect.width > 0 && rect.height > 0 &&
      rect.right > visibleLeft && rect.left < visibleRight && rect.bottom > visibleTop && rect.top < visibleBottom);
    toolbar.toggleAttribute('data-positioned', !!line);
    if (!line) return;
    const width = toolbar.offsetWidth;
    const height = toolbar.offsetHeight;
    const leftLimit = Math.max(viewLeft, box.left) + 8;
    const rightLimit = Math.min(viewLeft + viewWidth, box.right) - 8 - width;
    const left = Math.max(leftLimit, Math.min(rightLimit, line.left + (line.width - width) / 2));
    const topLimit = Math.max(viewTop, box.top) + 8;
    const bottomLimit = Math.min(viewTop + viewHeight, box.bottom) - height - 8;
    const above = line.top - height - 8;
    const top = above >= topLimit ? above : Math.min(bottomLimit, line.bottom + 8);
    toolbar.style.left = `${left - box.left - host.clientLeft + host.scrollLeft}px`;
    toolbar.style.top = `${Math.max(topLimit, top) - box.top - host.clientTop + host.scrollTop}px`;
  }
  position();
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
  for (const element of new Set([host, scroller, pane, toolbar])) resize?.observe(element);
  win.addEventListener('scroll', position, {capture: true, passive: true});
  win.addEventListener('resize', position);
  viewport?.addEventListener('resize', position);
  viewport?.addEventListener('scroll', position);
  return () => {
    resize?.disconnect();
    win.removeEventListener('scroll', position, true);
    win.removeEventListener('resize', position);
    viewport?.removeEventListener('resize', position);
    viewport?.removeEventListener('scroll', position);
  };
}
