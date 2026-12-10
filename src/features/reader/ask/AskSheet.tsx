import {PopOutSurface} from '../../popout/PopOutSurface';
import {useId, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {Chip, Sheet} from '../../../ui/v8';
import {LAYER_TITLE} from '../shared/readingModel';
import {passageKey, QUESTION_LIMIT, type AskIntent, type Passage} from './model';
import type {PassageAsk} from './usePassageAsk';
import './v8Ask.css';

const suggestions = [
  {question: 'Explain simply', intent: 'explain'},
  {question: 'Why is this true?', intent: 'question'},
  {question: 'Show a worked case', intent: 'example'},
  {question: 'Where is this used?', intent: 'question'},
] as const;

type Props = {
  open: boolean;
  onClose: () => void;
  onViewAnswer?: (passage: Passage) => void;
  ask: PassageAsk;
  attached: boolean;
  initialQuestion?: string;
  initialIntent?: AskIntent;
  followUp?: boolean;
  returnTarget?: () => HTMLElement | null;
  readingColumn?: RefObject<HTMLElement | null>;
  range?: Range;
};

export function AskSheet({open, ...props}: Props) {
  const passage = props.ask.pinned;
  if (!open || !passage) return null;
  return <PassageComposer key={passageKey(passage)} passage={passage} {...props}/>;
}

function PassageComposer({
  passage, ask, attached, onClose, onViewAnswer, returnTarget, followUp, readingColumn, range,
  initialQuestion = '', initialIntent = 'question',
}: Omit<Props, 'open'> & {passage: Passage}) {
  const id = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{question: string; intent: AskIntent}>({question: initialQuestion, intent: initialIntent});
  const turns = ask.threads.get(passageKey(passage))?.turns ?? [];
  const waiting = turns.some(turn => turn.state === 'waiting' || turn.state === 'claimed');
  const answered = turns.some(turn => turn.state !== 'cancelled' && turn.answer !== null);
  const label = followUp ? 'Ask a follow-up' : 'Ask about this passage';
  const canSend = !!draft.question.trim() && !ask.sending && !ask.restoringPassage;

  useLayoutEffect(() => {
    const container = wrapper.current!;
    const dialog = container.querySelector('dialog')!;
    const win = dialog.ownerDocument.defaultView!;
    const column = readingColumn?.current;
    const node = range?.startContainer;
    const element = node instanceof Element ? node : node?.parentElement;
    const scroller = element?.closest<HTMLElement>('[data-reader-scroll], .v8-sheet-body');
    const position = scroller?.scrollTop ?? 0;
    const originalPadding = scroller?.style.paddingBlockEnd ?? '';
    const padding = scroller ? parseFloat(win.getComputedStyle(scroller).paddingBlockEnd) || 0 : 0;
    let addedPadding = 0;

    function place() {
      if (column) {
        const rect = column.getBoundingClientRect();
        container.style.setProperty('--reader-ask-left', rect.left + 'px');
        container.style.setProperty('--reader-ask-width', rect.width + 'px');
      }
      if (!scroller || !range?.getBoundingClientRect || !dialog.open) return;
      const clip = scroller.getBoundingClientRect();
      const bottom = Math.min(clip.bottom, dialog.getBoundingClientRect().top) - 8;
      if (bottom <= clip.top) return;
      const box = range.getBoundingClientRect();
      const offset = Math.min(Math.ceil(box.bottom - bottom), Math.floor(box.top - clip.top));
      if (box.height <= 0 || offset <= 0) return;

      const shortfall = offset - (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
      if (shortfall > 0) {
        addedPadding += shortfall;
        scroller.style.paddingBlockEnd = padding + addedPadding + 'px';
      }
      scroller.scrollTop += offset;
    }

    place();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (column) resize?.observe(column);
    win.addEventListener('resize', place);
    return () => {
      resize?.disconnect();
      win.removeEventListener('resize', place);
      if (scroller) {
        if (addedPadding) scroller.style.paddingBlockEnd = originalPadding;
        scroller.scrollTop = position;
      }
    };
  }, [range, readingColumn]);

  async function send(sourceWindow?: Window | null) {
    if (!canSend) return;
    if (await ask.send(passage, draft.question, draft.intent, sourceWindow)) setDraft({question: '', intent: 'question'});
  }

  return <div className="reader-v8-ask-sheet" ref={wrapper}>
    <Sheet open title={followUp ? 'Follow up' : 'Ask Claude'} initialDetent="half"
      onClose={onClose} returnTarget={returnTarget} cancelLabel="Back to reading"
      primary={{label: attached ? 'Send' : 'Open Claude', onClick: () => {void send();}, disabled: !canSend}}>
      <PopOutSurface title="Reader Ask">{({button, floating}) => <div className="reader-v8-ask-compose">
        {button && <div>{button}</div>}
        <div className="reader-v8-quote">
          <p>{LAYER_TITLE[passage.layer]}{passage.anchor.page ? ` · p. ${passage.anchor.page}` : ''}</p>
          <blockquote>{passage.anchor.exact}</blockquote>
        </div>
        <p className="reader-v8-ask-status">
          {attached ? 'Claude is reading along' : 'No chat attached. Open Claude with your passage and question.'}
        </p>
        <div className="reader-v8-ask-chips" role="group" aria-label="Suggested questions">
          {suggestions.map(suggestion => <Chip key={suggestion.question} disabled={ask.sending}
            onClick={() => {
              setDraft(suggestion);
              input.current?.focus({preventScroll: true});
            }}>{suggestion.question}</Chip>)}
        </div>
        <form onSubmit={event => {event.preventDefault(); void send(event.currentTarget.ownerDocument.defaultView);}}>
          <label className="sr-only" htmlFor={id}>{label}</label>
          <input ref={input} id={id} type="text" className="v8-control" placeholder={label + '…'}
            maxLength={QUESTION_LIMIT} disabled={ask.sending} value={draft.question}
            onChange={event => setDraft({...draft, question: event.target.value})}/>
        </form>
        {ask.restoringPassage && <p role="status" className="reader-v8-ask-status">Loading the saved passage…</p>}
        {ask.sending ? <p role="status" className="reader-v8-ask-status">Sending question…</p> :
          waiting && <p role="status" className="reader-v8-ask-status">Claude’s answer will appear at this passage.</p>}
        {ask.error && <p role="alert" className="reader-v8-ask-status">{ask.error} <button type="button"
          className="v8-control v8-action-button" onClick={ask.retry} disabled={ask.sending || !attached}>Retry question</button></p>}
        {ask.fallback && <p className="reader-v8-ask-status"><a href={ask.fallback}
          target="_blank" rel="noreferrer">Open the question in Claude again</a></p>}
        {answered && !followUp && <button type="button" className="v8-control v8-action-button reader-v8-ask-view-answer"
          onClick={() => {onClose(); onViewAnswer?.(passage);}}>Return to the passage and answer</button>}
        {floating && <button type="button" className="v8-control v8-action-button v8-primary"
          disabled={!canSend} onClick={event => {void send(event.currentTarget.ownerDocument.defaultView);}}>{attached ? 'Send' : 'Open Claude'}</button>}
      </div>}</PopOutSurface>
    </Sheet>
  </div>;
}
