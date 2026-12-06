import { useEffect, useRef, useState, type RefObject } from 'react';
import { askActions, type AskIntent, type Passage } from './model';
import { selectedPassage } from './anchors';

export type PassageEdit = 'highlight' | 'note' | 'card';

export default function PassageActions({ root, section, onAsk, onEdit }: {
  root: RefObject<HTMLDivElement | null>; section: string;
  onAsk: (passage: Passage, question: string, intent: AskIntent) => void;
  onEdit: (passage: Passage, action: PassageEdit) => void;
}) {
  const [passage, setPassage] = useState<Passage | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const doc = container.ownerDocument;
    function selectionChanged() {
      const selection = doc.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        if (!actions.current?.contains(doc.activeElement)) setPassage(null);
        return;
      }
      setPassage(selectedPassage(container!, selection.getRangeAt(0), section));
    }
    function selectionMenu(event: KeyboardEvent) {
      if (!actions.current || event.key !== 'F10' || !event.shiftKey) return;
      event.preventDefault();
      actions.current.querySelector('button')?.focus({ preventScroll: true });
    }
    doc.addEventListener('selectionchange', selectionChanged);
    doc.addEventListener('keydown', selectionMenu);
    return () => {
      doc.removeEventListener('selectionchange', selectionChanged);
      doc.removeEventListener('keydown', selectionMenu);
    };
  }, [root, section]);

  if (!passage) return null;
  function choose(run: (chosen: Passage) => void) {
    if (!passage) return;
    run(passage);
    setPassage(null);
    root.current?.ownerDocument.getSelection()?.removeAllRanges();
  }
  return <div ref={actions} className="reader-passage-actions" role="group" aria-label="Selected passage actions" aria-keyshortcuts="Shift+F10"
    onMouseDown={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        root.current?.ownerDocument.getSelection()?.removeAllRanges();
        setPassage(null);
      }
    }}>
    {askActions.map(action => <button key={action.intent} type="button"
      onClick={() => choose(chosen => onAsk(chosen, action.question, action.intent))}>{action.label}</button>)}
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'highlight'))}>Highlight</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'note'))}>Note</button>
    <button type="button" onClick={() => choose(chosen => onEdit(chosen, 'card'))}>Card</button>
  </div>;
}
