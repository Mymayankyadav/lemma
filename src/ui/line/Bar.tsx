import type {KeyboardEvent, MouseEvent, ReactNode, Ref} from 'react';
import {Icon, LineMark} from './Icon';

/** `claude`: Claude answers what is written; `private`: the private side. Both change the bar's colour, never its shape. */
export type BarTone = 'default' | 'claude' | 'private';
/** A word the bar understood: characters `start` up to `end` of `text` get a loop around them. */
export type BarMark = {start: number; end: number; kind?: string};
/** The button at the end while something is written: `Do both`, `Send`, `Keep`. */
export type BarAction = {label: string; state?: 'ready' | 'busy' | 'off'};
/** What the bar just did, said above it with Change and Undo. */
export type BarResult = {title: ReactNode; detail?: ReactNode};

export type BarProps = {
  tone?: BarTone;
  /** The quiet words in the field when nothing is written. */
  placeholder?: string;
  /** The ℓ. Today it opens Search; the Claude mode takes it over. */
  onMark: (event: MouseEvent<HTMLButtonElement>) => void; markLabel?: string; markPressed?: boolean;

  /** Without `text` the field is a button and calls `onOpen`. With `text` (also an empty one) it is written in here. */
  onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
  text?: string; onText?: (text: string) => void; inputRef?: Ref<HTMLTextAreaElement>;
  marks?: readonly BarMark[];
  action?: BarAction;
  /** Enter, or the button. Shift+Enter starts a new line. Not called while `action.state` is `busy` or `off`. */
  onSubmit?: (text: string) => void;

  result?: BarResult; onUndo?: () => void; onChange?: () => void;
  /** Above the bar: the steps of a longer line, or the choices when it is not sure. */
  list?: ReactNode;

  /** The paperclip. A ready control (with its own menu) can stand in its place as `end`. */
  onAttach?: (event: MouseEvent<HTMLButtonElement>) => void; end?: ReactNode;
};

/** The text again with its loops, under the clear textarea. A loop is drawn around the word without moving any letter, so
 *  the caret stays where the letters are. */
function Marked({text, marks}: {text: string; marks: readonly BarMark[]}) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, mark.start), end = Math.min(text.length, mark.end);
    if (end <= start) continue;
    parts.push(text.slice(at, start), <mark key={start} data-kind={mark.kind}>{text.slice(start, end)}</mark>);
    at = end;
  }
  // The last character keeps an empty last line high enough for the caret.
  return <div className="ln-bar-marks" aria-hidden="true">{parts}{text.slice(at)}{'​'}</div>;
}

/** OS-L109 · the bar at the foot of every page: ℓ, one field, a paperclip. It only draws and reports; what a line means and
 *  does is decided where it is connected (src/app/line/BarHost.tsx). */
export function Bar({tone = 'default', placeholder = 'Write one line', onMark, markLabel = 'Search', markPressed, onOpen, text, onText, inputRef, marks = [],
  action, onSubmit, result, onUndo, onChange, list, onAttach, end}: BarProps) {
  const writing = text !== undefined, ready = !action || (action.state ?? 'ready') === 'ready';
  const submit = () => { if (writing && ready && text.trim()) onSubmit?.(text); };
  const enter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  const clip = end ?? (onAttach && <button type="button" className="ln-bar-clip" aria-label="Add a photo or file" onClick={onAttach}><Icon name="clip"/></button>);
  return <div className="ln-bar-stack">
    {list && <div className="ln-bar-list">{list}</div>}
    {result && <div className="ln-bar-result" role="status">
      <span className="ln-bar-result-words"><strong>{result.title}</strong>{result.detail && <span>{result.detail}</span>}</span>
      {onChange && <button type="button" className="ln-bar-change" onClick={onChange}>Change</button>}
      {onUndo && <button type="button" className="ln-bar-undo" onClick={onUndo}>Undo</button>}
    </div>}
    <div className="ln-bar" data-tone={tone} data-writing={writing || undefined} role="group" aria-label="Lemma bar">
      <button type="button" className="ln-bar-mark" aria-label={markLabel} aria-pressed={markPressed} onClick={onMark}><LineMark/></button>
      {writing ? <div className="ln-bar-write"><Marked text={text} marks={marks}/>
        <textarea ref={inputRef} rows={1} value={text} placeholder={placeholder} aria-label={placeholder} enterKeyHint="go" onChange={event => onText?.(event.target.value)} onKeyDown={enter}/></div>
        : <button type="button" className="ln-bar-field" data-v7-search-opener="" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={onOpen}><span>{placeholder}</span></button>}
      {writing && text.trim() && action ? <button type="button" className="ln-bar-action" disabled={!ready} aria-busy={action.state === 'busy' || undefined} onClick={submit}>{action.label}</button> : clip}
    </div>
  </div>;
}
