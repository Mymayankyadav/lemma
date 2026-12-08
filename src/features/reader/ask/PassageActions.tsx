import { useEffect, useRef, useState, type RefObject } from 'react';
import { Dock } from '../../../ui/v7/Dock';
import {useStudyLookupAvailable, studyLookupUrl} from '../../mini/studyLookup';
import {doiUrl} from '../read/doi';
import { askActions, canHighlightPassage, type AskIntent, type Passage } from './model';
import { selectedPassage } from './anchors';

export type PassageEdit = 'highlight' | 'note' | 'card';

export default function PassageActions({ root, section, sending = false, onAsk, onEdit }: {
  root: RefObject<HTMLDivElement | null>; section: string; sending?: boolean;
  onAsk: (passage: Passage, question: string, intent: AskIntent) => void;
  onEdit: (passage: Passage, action: PassageEdit) => void;
}) {
  const lookupAvailable = useStudyLookupAvailable();
  const [passage, setPassage] = useState<Passage | null>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const doc = container.ownerDocument;
    function selectionChanged() {
      const selection = doc.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        if (!firstAction.current?.parentElement?.contains(doc.activeElement)) setPassage(null);
        return;
      }
      setPassage(selectedPassage(container!, selection.getRangeAt(0), section));
    }
    function selectionMenu(event: KeyboardEvent) {
      if (!firstAction.current || event.key !== 'F10' || !event.shiftKey) return;
      event.preventDefault();
      firstAction.current.focus({ preventScroll: true });
    }
    doc.addEventListener('selectionchange', selectionChanged);
    doc.addEventListener('keydown', selectionMenu);
    return () => {
      doc.removeEventListener('selectionchange', selectionChanged);
      doc.removeEventListener('keydown', selectionMenu);
    };
  }, [root, section]);

  if (!passage) return null;
  function clearSelection() {
    setPassage(null);
    root.current?.ownerDocument.getSelection()?.removeAllRanges();
  }
  function choose(run: (chosen: Passage) => void) {
    if (!passage) return;
    run(passage);
    clearSelection();
  }
  return <Dock className="reader-passage-actions fixed" role="group" aria-label="Selected passage actions" aria-keyshortcuts="Shift+F10"
    onMouseDown={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        clearSelection();
      }
    }}>
    {askActions.map((action, index) => <button key={action.intent} ref={index === 0 ? firstAction : undefined} type="button"
      disabled={sending}
      onClick={() => choose(chosen => onAsk(chosen, action.question, action.intent))}>{action.label}</button>)}
    <button type="button" disabled={!canHighlightPassage(passage)}
      onClick={() => choose(chosen => onEdit(chosen, 'highlight'))}>Highlight</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'note'))}>Note</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'card'))}>Card</button>
    {lookupAvailable && <a href={doiUrl(passage.anchor.exact) ?? studyLookupUrl(passage.anchor.exact)}
      target="_blank" rel="noopener noreferrer" onClick={clearSelection}>Look up</a>}
    {(sending || !canHighlightPassage(passage)) && <p className="reader-passage-action-status" role="status">
      {sending ? 'Sending your question. Wait before asking about another passage.' : 'Select up to 500 characters to highlight.'}
    </p>}
  </Dock>;
}
