import { useRef, useState, type FormEvent } from 'react';
import { useCreateNote } from '../../../data/hooks';
import { QUESTION_LIMIT, type Passage } from './model';
import { savePassageMark } from './passageMarks';

export type EditPassage = { passage: Passage; kind: 'note' | 'card'; question?: string; answer?: string };

export default function PassageEditor({ edit, book, projectSlug, onSave }: {
  edit: EditPassage; book: string; projectSlug?: string; onSave: (message: string) => void;
}) {
  const [front, setFront] = useState(edit.question ?? '');
  const [back, setBack] = useState(edit.answer ?? (edit.kind === 'card' ? edit.passage.anchor.exact : ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const pending = useRef<{ note: string; operationId: string } | null>(null);
  const createCard = useCreateNote();
  const note = edit.kind === 'note';
  const oversized = note && Array.from(back.trim()).length > QUESTION_LIMIT;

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
        await savePassageMark(book, edit.passage, operationId, value);
        onSave('Note saved to this passage.');
      } else {
        await createCard.mutateAsync({ projectSlug: projectSlug!, front: front.trim(), back: back.trim(), type: 'basic', kind: 'other' });
        onSave('Card added to your Path.');
      }
    } catch {
      setError(note ? 'Could not save the note. Try again.' : 'Could not make the card. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <form className="reader-passage-editor" onSubmit={event => { void submit(event); }}>
    <blockquote className="reader-passage-quote">{edit.passage.anchor.exact}</blockquote>
    {!note && <label>Front<textarea rows={3} required value={front} onChange={event => setFront(event.target.value)} disabled={busy}/></label>}
    <label>{note ? 'Note' : 'Back'}<textarea rows={5} required value={back} onChange={event => setBack(event.target.value)} disabled={busy}/></label>
    {oversized && <p role="status">Shorten this note to 4,000 characters before saving.</p>}
    {!note && !projectSlug && <p role="alert">This book’s Path is unavailable.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="reader-control reader-ask-primary" disabled={busy || oversized || (!note && !projectSlug)}>
      {busy ? 'Saving…' : note ? 'Save note' : 'Save card'}
    </button>
  </form>;
}
