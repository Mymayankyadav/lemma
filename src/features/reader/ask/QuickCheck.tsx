import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reader, type ReaderQuestion } from '../../../data/reader';
import { renderMarkdown } from '../../../lib/render';
import { MathText } from '../../../ui/MathText';

type Response = string | string[];

export function checkAnswer(question: ReaderQuestion, answer: Response): boolean {
  if (question.kind === 'msq') return Array.isArray(answer) && answer.length === question.answer.length &&
    question.answer.every(option => answer.includes(option));
  if (Array.isArray(answer)) return false;
  if (question.kind === 'mcq') return answer === question.answer;
  const comparable = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
  return comparable(answer) === comparable(question.answer);
}

const inline = (value: string) => ({ __html: renderMarkdown(value, { inline: true }) });

function QuickQuestion({ question, saved, onAnswer }: {
  question: ReaderQuestion; saved?: Response; onAnswer: (response: Response) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Response>(question.kind === 'msq' ? [] : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sending = useRef(false);
  const response = saved ?? draft;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || saved !== undefined || !response.length) return;
    sending.current = true;
    setBusy(true);
    setError(false);
    try { await onAnswer(Array.isArray(response) ? response : response.trim()); }
    catch { setError(true); }
    finally { sending.current = false; setBusy(false); }
  }
  return <form className="reader-quick-question" onSubmit={event => { void submit(event); }}>
    <fieldset disabled={busy || saved !== undefined}>
      <legend><span dangerouslySetInnerHTML={inline(question.prompt)}/></legend>
      {question.kind === 'short' ? <label>Your answer
        <input value={response as string} required onChange={event => setDraft(event.target.value)}/>
      </label> : question.options.map(option => <label className="reader-check-option" key={option}>
        <input type={question.kind === 'mcq' ? 'radio' : 'checkbox'} name="quick-check"
          checked={Array.isArray(response) ? response.includes(option) : response === option}
          onChange={event => {
            if (question.kind === 'mcq') setDraft(option);
            else setDraft(current => event.target.checked
              ? [...current as string[], option] : (current as string[]).filter(item => item !== option));
          }}/>
        <span dangerouslySetInnerHTML={inline(option)}/>
      </label>)}
      {saved === undefined && <button type="submit" className="reader-control" disabled={!response.length || (typeof response === 'string' && !response.trim())}>Check answer</button>}
    </fieldset>
    {saved !== undefined && <div className="reader-check-feedback" role="status">
      <strong>{question.kind === 'short' ? 'Compare with the sample answer' : checkAnswer(question, saved) ? 'Correct' : 'Review the answer'}</strong>
      <MathText source={Array.isArray(question.answer) ? question.answer.join(', ') : question.answer}/>
      <MathText source={question.explanation}/>
    </div>}
    {error && <p role="alert">Could not save your answer. Try again.</p>}
  </form>;
}

export default function QuickCheck({ owner, book, id, questions }: {
  owner: string; book: string; id: string; questions: readonly ReaderQuestion[];
}) {
  const client = useQueryClient();
  const key = ['reader-check-responses', owner, book, id];
  const answers = useQuery({ queryKey: key, queryFn: async () => (await reader.listCheckAnswers(book, id)).rows });
  const operations = useRef(new Map<string, { response: string; operationId: string }>());
  async function answer(question: string, response: Response) {
    const saved = answers.data?.find(item => item.question_id === question);
    const prior = operations.current.get(question);
    const fingerprint = JSON.stringify(response);
    const operationId = prior?.response === fingerprint ? prior.operationId : crypto.randomUUID();
    operations.current.set(question, { operationId, response: fingerprint });
    const result = await reader.command({ resource: 'reader_check_answers', operation: 'answer', operationId,
      target: { source_id: book, check_id: id, question_id: question }, expectedVersion: saved?.version ?? 0, patch: { answer: response } });
    if (result.status !== 'ok') {
      operations.current.delete(question);
      await client.invalidateQueries({ queryKey: key });
      throw new Error('The answer changed.');
    }
    const changed = result.changed[0];
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<NonNullable<typeof answers.data>>(key, previous => [
      ...previous?.filter(item => item.question_id !== question) ?? [],
      { ...changed, source_id: book, check_id: id, question_id: question, answer: response },
    ]);
    operations.current.delete(question);
  }
  return <details className="reader-inline-check"><summary>Quick check</summary>
    {answers.isError ? <p role="status">Could not load your answers. <button type="button" className="reader-text-button"
      onClick={() => { void answers.refetch(); }}>Try again</button></p> :
      answers.isPending ? <p role="status">Loading quick check…</p> : questions.map(question => <QuickQuestion
        key={question.id} question={question} saved={answers.data.find(row => row.question_id === question.id)?.answer}
        onAnswer={response => answer(question.id, response)}/>)}
  </details>;
}
