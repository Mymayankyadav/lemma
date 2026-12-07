import {useId, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent} from 'react';
import {Link, useNavigate} from 'react-router';
import type {ReaderCheck, ReaderCheckAnswer, ReaderQuestion} from '../../../data/reader';
import {isUncertainPlanSave} from './planCommands';
import {canSaveCheckAnswer, isCheckAnswerCorrect, type CheckAnswer} from './quickCheckModel';

type Props = {
  check: ReaderCheck;
  answers: readonly ReaderCheckAnswer[];
  onSave: (questionId: string, answer: CheckAnswer) => Promise<void>;
  paragraphLink: (question: ReaderQuestion) => string | null;
  onFollowParagraph?: (question: ReaderQuestion) => Promise<string | null>;
  pendingAnswer?: (questionId: string) => {answer: CheckAnswer; retry: () => Promise<void>} | undefined;
  refreshing?: boolean;
};

type QuestionProps = Omit<Props, 'check' | 'answers'> & {question: ReaderQuestion; saved?: ReaderCheckAnswer};
type FailedSave = {answer: CheckAnswer; message: string; mustRetry: boolean; retry?: () => Promise<void>};

function ParagraphLink({href, question, onFollowParagraph}: Pick<Props, 'onFollowParagraph'> & {
  href: string | null; question: ReaderQuestion;
}) {
  const navigate = useNavigate();
  const request = useRef<symbol | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  useLayoutEffect(() => () => {request.current = null;}, []);

  async function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!onFollowParagraph || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (request.current !== null) return;
    const attempt = Symbol();
    request.current = attempt;
    setStatus('loading');
    try {
      const target = await onFollowParagraph(question);
      if (request.current !== attempt) return;
      if (!target) {
        setStatus('error');
        return;
      }
      await navigate(target);
      if (request.current === attempt) setStatus('idle');
    } catch {
      if (request.current === attempt) setStatus('error');
    } finally {
      if (request.current === attempt) request.current = null;
    }
  }

  return <>
    {href && <Link to={href} onClick={follow}>Read the paragraph</Link>}
    {status === 'loading' && <p role="status">Opening paragraph…</p>}
    {status === 'error' && <p role="alert">Couldn’t open the paragraph.</p>}
  </>;
}

function Question({question, saved, onSave, paragraphLink, onFollowParagraph, pendingAnswer, refreshing}: QuestionProps) {
  const name = useId();
  const [recovery] = useState(() => pendingAnswer?.(question.id));
  const [draft, setDraft] = useState<CheckAnswer | null>(recovery?.answer ?? null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<FailedSave | null>(() => recovery === undefined ? null : {
    answer: recovery.answer, retry: recovery.retry,
    message: 'An earlier answer still needs confirmation. Retry it to continue.', mustRetry: true,
  });
  const several = question.kind === 'msq';
  const answer = draft ?? saved?.answer ?? (several ? [] : '');
  const selected = Array.isArray(answer) ? answer : [];
  const canSubmit = failed !== null || ((draft !== null || !saved) && canSaveCheckAnswer(question, answer));
  const correct = !refreshing && saved && draft === null ? isCheckAnswerCorrect(question, saved.answer) : undefined;
  const link = correct === false ? paragraphLink(question) : null;

  function update(value: CheckAnswer) {
    if (failed?.mustRetry) return;
    setDraft(value);
    setFailed(null);
  }

  function choose(option: string) {
    if (!several) {
      update(option);
      return;
    }
    update(selected.includes(option) ? selected.filter(value => value !== option) : [...selected, option]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || saving || refreshing) return;
    const submitted = failed?.answer ?? answer;
    setSaving(true);
    try {
      if (failed?.retry) await failed.retry();
      else await onSave(question.id, submitted);
      setDraft(null);
      setFailed(null);
    } catch (error) {
      const mustRetry = isUncertainPlanSave(error);
      let retry = failed?.retry;
      if (mustRetry && !retry) {
        // Signing out can invalidate recovery while the original request is finishing.
        try { retry = pendingAnswer?.(question.id)?.retry; } catch { /* Keep the original save error visible. */ }
      }
      setFailed({
        answer: submitted,
        message: error instanceof Error && error.message ? error.message : 'Try again.',
        mustRetry,
        retry: mustRetry ? retry : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return <form onSubmit={submit} className="reader-plan-question">
    <fieldset disabled={saving || refreshing}>
      <legend>{question.prompt}</legend>
      {question.kind === 'short'
        ? <input className="reader-plan-answer" type="text" aria-label="Short answer" disabled={failed?.mustRetry}
          value={typeof answer === 'string' ? answer : ''} onChange={event => update(event.target.value)}/>
        : question.options.map(option => <label key={option} className="reader-plan-option">
            <input type={several ? 'checkbox' : 'radio'} name={name} value={option} disabled={failed?.mustRetry}
              checked={several ? selected.includes(option) : answer === option} onChange={() => choose(option)}/>
            <span>{option}</span>
          </label>)}
      <button className="reader-control" type="submit" disabled={!canSubmit}>
        {saving ? 'Saving…' : failed ? 'Retry answer' : 'Check answer'}
      </button>
    </fieldset>
    <div aria-live="polite" className="reader-plan-feedback">
      {correct === true && <p>Correct.</p>}
      {correct === false && <>
        <p><strong>Incorrect.</strong> {question.explanation}</p>
        {(link || onFollowParagraph) && <ParagraphLink href={link} question={question} onFollowParagraph={onFollowParagraph}/>}
      </>}
    </div>
    {failed && !saving && <p role="alert">Couldn’t save your answer. {failed.message}</p>}
  </form>;
}

export function QuickCheck({check, answers, ...questionProps}: Props) {
  const heading = useId();
  const saved = new Map(answers.filter(answer => answer.check_id === check.id).map(answer => [answer.question_id, answer]));
  return <section className="reader-plan-check" aria-labelledby={heading}>
    <h2 id={heading}>Quick check</h2>
    {questionProps.refreshing && <p role="status">Refreshing saved answers…</p>}
    {check.questions.map(question => <Question key={JSON.stringify([check.id, question.id])} question={question}
      saved={saved.get(question.id)} {...questionProps}/>)}
  </section>;
}
