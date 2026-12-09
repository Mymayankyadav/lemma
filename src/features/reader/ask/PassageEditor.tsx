import {PopOutSurface} from '../../popout/PopOutSurface';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cardFieldLimits, QUESTION_LIMIT, type Passage } from './model';
import { savePassageMark } from './passageMarks';
import { savePassageCard } from './savePassageCard';

export type EditPassage = { passage: Passage; kind: 'note' | 'card'; question?: string; answer?: string };

export default function PassageEditor({ edit, owner, book, projectSlug, onSave }: {
  edit: EditPassage; owner: string; book: string; projectSlug?: string; onSave: (message: string) => void;
}) {
  const [front, setFront] = useState(edit.question ?? '');
  const [back, setBack] = useState(edit.answer ?? (edit.kind === 'card' ? edit.passage.text ?? edit.passage.anchor.exact : ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const pending = useRef<{ note: string; operationId: string } | null>(null);
  const client = useQueryClient();
  const lengthId = useId();
  const note = edit.kind === 'note';
  const lengths = cardFieldLimits(front, back);
  const longNote = note && Array.from(back.trim()).length > QUESTION_LIMIT;
  const longFront = !note && lengths.front;
  const longBack = !note && lengths.back;
  const oversized = longNote || longFront || longBack;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (writing.current || !back.trim() || oversized || (!note && (!front.trim() || !projectSlug))) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      if (note) {
        const value = back.trim();
        const operationId = pending.current?.note === value ? pending.current.operationId : crypto.randomUUID();
        pending.current = { note: value, operationId };
        await savePassageMark(owner, book, edit.passage, operationId, value);
        void client.invalidateQueries({ queryKey: ['reader-marks', owner, book] });
        onSave('Note saved to this passage.');
      } else {
        await savePassageCard(owner, { projectSlug: projectSlug!, front: front.trim(), back: back.trim(), type: 'basic', kind: 'other' });
        void Promise.all(['card', 'cards', 'decks', 'home', 'projects', 'project']
          .map(name => client.invalidateQueries({ queryKey: [name] })));
        onSave('Card added to your Path.');
      }
    } catch {
      setError(note ? 'Could not save the note. Try again.' : 'Could not make the card. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const form = (button: ReactNode) => <form className="reader-passage-editor" onSubmit={event => { void submit(event); }}>
    {button && <div>{button}</div>}
    <blockquote className="reader-passage-quote">{edit.passage.anchor.exact}</blockquote>
    {!note && <label>Front<textarea rows={3} required value={front} onChange={event => setFront(event.target.value)} disabled={busy}
      aria-invalid={longFront || undefined} aria-describedby={longFront ? lengthId + '-front' : undefined}/></label>}
    <label>{note ? 'Note' : 'Back'}<textarea rows={5} required value={back} onChange={event => setBack(event.target.value)} disabled={busy}
      aria-invalid={longNote || longBack || undefined} aria-describedby={longNote || longBack ? lengthId + '-back' : undefined}/></label>
    {longFront && <p id={lengthId + '-front'} role="status">Shorten the front to 1,500 characters before saving.</p>}
    {longBack && <p id={lengthId + '-back'} role="status">Shorten the back to 3,000 characters before saving.</p>}
    {longNote && <p id={lengthId + '-back'} role="status">Shorten this note to 4,000 characters before saving.</p>}
    {!note && !projectSlug && <p role="alert">This book’s Path is unavailable.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="reader-control reader-ask-primary" disabled={busy || oversized || (!note && !projectSlug)}>
      {busy ? 'Saving…' : note ? 'Save note' : 'Save card'}
    </button>
  </form>;
  return note ? <PopOutSurface title="Note">{({button}) => form(button)}</PopOutSurface> : form(null);
}
