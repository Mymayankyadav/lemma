import { useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp } from 'lucide-react';
import { Link } from 'react-router';
import { ReaderFigure } from '../../../reader/figures';
import { MathText } from '../../../ui/MathText';
import { LAYER_TITLE, sectionPath, type ReadingSection, type ReadingTarget, type SectionIndex } from '../shared/readingModel';
import { originalCitation, passageKey, POLL_MS, QUESTION_LIMIT, type Passage, type PassageTurn } from './model';
import type { EditPassage } from './PassageEditor';
import PassageQuickCheck from './QuickCheck';
import { readAttachment } from './readerApi';
import type { PassageAsk } from './usePassageAsk';

type AnswerProps = { owner: string; book: string; pdf: boolean; section: ReadingSection; index: SectionIndex;
  pageTargets?: ReadonlyMap<number, ReadingTarget>;
  turn: PassageTurn; edit: (edit: EditPassage) => void; passage: Passage };

function Attachments({ owner, book, section, turn }: AnswerProps) {
  const { figure_id: figureId, check_id: checkId } = turn;
  const attachments = useQuery({
    queryKey: ['reader-reply-attachments', owner, book, section.id, figureId, checkId, turn.version],
    queryFn: ({ signal }) => readAttachment(owner, book, section.id, figureId, checkId, signal),
    refetchInterval: POLL_MS,
  });
  if (attachments.isError) return <p role="status">The figure or quick check could not be loaded.</p>;
  const { figure, check } = attachments.data ?? {};
  return <>
    {figure && <figure className="reader-answer-figure"><ReaderFigure spec={figure.spec}/>
      {figure.caption && <figcaption>{figure.caption}</figcaption>}
    </figure>}
    {check && <PassageQuickCheck key={check.id} owner={owner} check={check}/>}
  </>;
}

function Answer(props: AnswerProps) {
  const { book, pdf, section, index, turn, edit, passage, pageTargets } = props;
  const citations = turn.answer_refs.flatMap(ref => originalCitation(ref, index, section, pdf, pageTargets) ?? []);
  return <article className="reader-turn">
    <p className="reader-turn-question">{turn.question}</p>
    {turn.state === 'cancelled' ? <p className="reader-support">Question cancelled</p> : turn.answer === null ?
      <p role="status" className="reader-support">{turn.state === 'claimed' ? 'Claude is working on this question…' : 'Waiting for Claude…'}</p> : <>
        <p className="reader-attribution">Written by Claude</p>
        <MathText source={turn.answer} className="reader-turn-answer"/>
        {(turn.figure_id || turn.check_id) && <Attachments {...props}/>}
        {citations.length > 0 && <nav className="reader-citations" aria-label="Answer citations">
          {citations.map((target, index) => <Link key={index} to={sectionPath(book, target, 'original')} state={{ readerFocus: 'heading' }}>
            {target.label}
          </Link>)}
        </nav>}
        <div className="reader-answer-actions">
          <button type="button" className="reader-control" onClick={() => edit({ kind: 'note', passage, answer: turn.answer! })}>Save as note</button>
          <button type="button" className="reader-control" onClick={() => edit({ kind: 'card', passage, question: turn.question, answer: turn.answer! })}>Make a card</button>
        </div>
      </>}
  </article>;
}

export default function AskPanel({ owner, book, index, section, pdf, ask, attached, edit, structureVersion, sourceVersion, loadPageTargets }: {
  owner: string; book: string; index: SectionIndex; section: ReadingSection; pdf: boolean;
  structureVersion?: number; sourceVersion?: number;
  loadPageTargets?: (signal: AbortSignal) => Promise<ReadonlyMap<number, ReadingTarget>>;
  ask: PassageAsk; attached: boolean; edit: (edit: EditPassage) => void;
}) {
  const inputId = useId();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const passage = ask.pinned;
  const currentKey = passage ? passageKey(passage) : null;
  const draft = currentKey ? drafts[currentKey] ?? '' : '';
  const setDraft = (value: string) => {
    if (currentKey) setDrafts(previous => ({...previous, [currentKey]: value}));
  };
  const turns = (currentKey && ask.threads.get(currentKey)?.turns) || [];
  const needsPages = !pdf && turns.some(turn => turn.answer_refs.some(ref => ref.kind === 'page'));
  const pages = useQuery({
    queryKey: ['reader-ask-citations', owner, book, structureVersion, sourceVersion],
    enabled: needsPages && !!loadPageTargets,
    queryFn: ({signal}) => loadPageTargets!(signal), staleTime: Infinity,
  });
  if (!passage) return null;
  const otherThreads = [...ask.threads].filter(([key]) => key !== currentKey);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await ask.send(passage!, draft)) setDraft('');
  }

  return <div className="reader-ask-panel">
    <div className="reader-ask-thread">
      <p className="reader-ask-byline">{attached ? 'Claude · in your chat' : 'Ask in Claude'}</p>
      <div className="reader-pin" role="group" aria-label="Pinned to this passage">
        <p>Pinned to this passage · {LAYER_TITLE[passage.layer]}{passage.anchor.page ? ` · p. ${passage.anchor.page}` : ''}</p>
        <blockquote className="reader-passage-quote">{passage.anchor.exact}</blockquote>
      </div>
      {otherThreads.length > 0 && <details className="reader-thread-list"><summary>Other passage conversations</summary>
        {otherThreads.map(([key, thread]) => <button key={key} type="button" className="reader-control"
          onClick={() => ask.pin(thread.passage)}>
          {LAYER_TITLE[thread.passage.layer]}{thread.passage.anchor.page && ` · p. ${thread.passage.anchor.page}`} · {thread.passage.anchor.exact}
        </button>)}
      </details>}
      {ask.unavailable ? <p role="status">Could not refresh this conversation.</p> :
        ask.loading && <p role="status" className="reader-support">Loading questions…</p>}
      {turns.map(turn => <Answer key={turn.id} {...{ turn, owner, book, pdf, section, index, edit, passage }} pageTargets={pages.data}/>) }
      {needsPages && pages.isFetching && <p role="status" className="reader-support">Loading citations…</p>}
      {needsPages && pages.isError && <p role="status">Could not load the original citations. <button type="button"
        className="reader-text-button" onClick={() => {void pages.refetch();}}>Retry citations</button></p>}
      {ask.sending && <p role="status" className="reader-support">Sending question…</p>}
      {ask.error && <p role="alert">{ask.error} <button type="button" className="reader-text-button"
        onClick={ask.retry} disabled={ask.sending || !attached}>Retry question</button></p>}
      {ask.fallback && <p className="reader-support">Your passage and question are ready in Claude. <a href={ask.fallback}
        target="_blank" rel="noreferrer">Open Claude</a></p>}
    </div>
    <form className="reader-ask-compose" onSubmit={event => { void submit(event); }}>
      <label htmlFor={inputId} className="sr-only">{turns.length ? 'Ask a follow-up' : 'Ask about this passage'}</label>
      <textarea id={inputId} maxLength={QUESTION_LIMIT} rows={2} value={draft}
        placeholder={turns.length ? 'Ask a follow-up…' : 'Ask about this passage…'}
        onChange={event => setDraft(event.target.value)} disabled={ask.sending}/>
      <button type="submit" className="reader-icon reader-ask-primary" aria-label={attached ? 'Send question' : 'Open question in Claude'}
        disabled={!draft.trim() || ask.sending}><ArrowUp size={21} aria-hidden="true"/></button>
    </form>
  </div>;
}
