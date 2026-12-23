import type {PointerEvent as ReactPointerEvent, ReactElement} from 'react';
import {haptic} from '../v7/haptics';
import {LiveNumber, type LiveNumberProps} from './LiveNumber';
import {partMotion} from './motion';
import {useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref} from 'react';
import {Icon, LineMark} from './Icon';

/** `private`: the private side. It changes the bar's colours, never its shape, and never shows a connected app. */
export type BarTone = 'default' | 'private';
/** The connected app that would get a question asked from this place; none where no app would. `other`: one Lemma can't name. */
export type BarAssistant = 'claude' | 'chatgpt' | 'other';
/** As in line-colours.json `assistants`; the unit test holds the two together. */
export const BAR_ASSISTANTS: Record<BarAssistant, string> = {claude: 'Claude', chatgpt: 'ChatGPT', other: 'your assistant'};
/** A word the bar understood: characters `start` up to `end` of `text` get a thin line below them. */
export type BarMark = {start: number; end: number; kind?: string};
/** The button at the end as soon as something is written: `Do it`, `Do both`, `Send`, `Keep`. */
export type BarAction = {label: string; state?: 'ready' | 'busy' | 'off'};
/** What the bar just did, said above it with Change and Undo. */
export type BarResult = {title: ReactNode; detail?: ReactNode};
/** A page or a task put aside: while the bar is written in, its button stands in the bar's row, right of the ℓ, 48 high.
 *  `disc` (one page, a private page) is 48 wide, `count` (a page with its number) 74 (75 or 85 with a native count), `key` (Claude's page, sound) 91.
 *  Closed, the button stands beside the bar, which gives way by `--bar-give-left/right`. */
export type BarAside = {size: 'disc' | 'count' | 'key'; pages?: number; button: ReactNode};

export type BarCall = {state: 'waiting' | 'joined' | 'nobody'; name: string; onCancel: () => void};
export type InteractiveMark = BarMark & {onTap?: () => void};
export type BarProps = {
  /** The local panel places the hint beside the caret without changing the typed value. */
  panelHint?: boolean;
  call?: BarCall;
  live?: LiveNumberProps;
  card?: BarResult;
  connected?: BarAssistant;
  ownPage?: boolean;
  fault?: boolean;
  undoLabel?: string;
  stop?: boolean;
  tone?: BarTone;
  /** The ℓ keeps this app's colour. */
  assistant?: BarAssistant;
  /** After a tap on the ℓ: the speech bubble that writes to that app. Nothing without `assistant`. */
  asking?: boolean;
  /** The quiet words in the field when nothing is written. */
  placeholder?: string;
  /** The ℓ. Today it opens Search; the Claude mode takes it over. */
  onHold?: () => void; waiting?: boolean; queued?: boolean;
  onMark: (event: MouseEvent<HTMLButtonElement>) => void; markLabel?: string; markPressed?: boolean;

  /** Without `text` the field is a button and calls `onOpen`. With `text` (also an empty one) it is written in here:
   *  closed it is one line; while it is written in, the words lie on top and the buttons in a row below. */
  onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
  text?: string; onText?: (text: string) => void; inputRef?: Ref<HTMLTextAreaElement>;
  /** In a bottom sheet, keep the expanded draft still while the Owner presses
   * an action above it. Closing on pointer-down would move the action. */
  keepOpen?: boolean;
  marks?: readonly BarMark[];
  action?: BarAction;
  /** Enter, or the button. Shift+Enter starts a new line. Not called while `action.state` is `busy` or `off`. */
  onSubmit?: (text: string) => void;

  result?: BarResult; onUndo?: () => void; onChange?: () => void;
  /** Above the bar: the steps of a longer line, or the choices when it is not sure. */
  list?: ReactNode;

  /** The paperclip. A ready control (with its own menu) can stand in its place as `end`. */
  onAttach?: (event: MouseEvent<HTMLButtonElement>) => void; end?: ReactNode;
  /** Opens the phone's own speech window; without it there is no sign. Lemma never records anything itself. Hand the
   *  words that come back to `insert`: they go in where the cursor stood and replace nothing he typed. */
  onSay?: (insert: (words: string) => void) => void;
  aside?: BarAside;
};

/** The text again, under the clear textarea: it gives the field its height and draws the line below an understood word
 *  without moving any letter, so the caret stays where the letters are. */
function Marked({text, marks}: {text: string; marks: readonly BarMark[]}) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, mark.start), end = Math.min(text.length, mark.end);
    if (end <= start) continue;
    const {onTap} = mark as InteractiveMark;
    if (onTap) {
      parts.push(<span aria-hidden="true" key={'before' + start}>{text.slice(at, start)}</span>,
        <mark key={start} data-kind={mark.kind} role="button" tabIndex={0} onClick={onTap}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onTap(); }
          }}>{text.slice(start, end)}</mark>);
      at = end;
      continue;
    }
    parts.push(text.slice(at, start), <mark key={start} data-kind={mark.kind}>{text.slice(start, end)}</mark>);
    at = end;
  }
  // The last character keeps an empty last line high enough for the caret.
  if (marks.some(mark => (mark as InteractiveMark).onTap)) {
    return <div className="ln-bar-marks">{parts}<span aria-hidden="true">{text.slice(at)}{'\u200b'}</span></div>;
  }
  return <div className="ln-bar-marks" aria-hidden="true">{parts}{text.slice(at)}{'\u200b'}</div>;
}

/** Where the parts of the open row don't fit into it (measured, never by the screen's width): first the button becomes the
 *  round one with an arrow, then the paperclip goes. `data-tight` on the bar says how far. */
function fitRow(bar: HTMLElement, open: boolean) {
  bar.removeAttribute('data-tight');
  if (!open) return;
  const style = getComputedStyle(bar);
  const room = bar.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const over = () => {
    const parts = [...bar.children].filter((part): part is HTMLElement => !part.matches('.ln-bar-write, .ln-bar-space') && (part as HTMLElement).offsetWidth > 0);
    // The rounded offset widths can fit while a fractional text width has already wrapped the action.
    if (parts.length > 1 && parts.some(part => Math.abs(part.offsetTop - parts[0].offsetTop) > 1)) return true;
    return parts.reduce((sum, part) => sum + part.offsetWidth, 0) + (parts.length - 1) * (parseFloat(style.columnGap) || 0) > room + .5;
  };
  if (over()) bar.setAttribute('data-tight', '1');
  if (over()) bar.setAttribute('data-tight', '2');
}

/** `said` put into `text` at `at`, with a space to each neighbouring word. `end` is where the cursor goes. */
export function insertWords(text: string, at: number, said: string) {
  const words = said.trim(), before = text.slice(0, at), after = text.slice(at);
  if (!words) return {text, end: at};
  const lead = before && !/\s$/.test(before) && !/^[,.;:!?]/.test(words) ? ' ' : '';
  const trail = after && !/^[\s,.;:!?]/.test(after) ? ' ' : '';
  return {text: before + lead + words + trail + after, end: at + lead.length + words.length};
}

/** Closes the bar when the phone's keyboard is put away while the field still has the focus. */
function useKeyboardPutAway(open: boolean, field: {current: HTMLTextAreaElement | null}) {
  useEffect(() => {
    const view = window.visualViewport;
    if (!open || !view) return;
    let full = Math.max(view.height, window.innerHeight), shown = false;
    const resized = () => {
      full = Math.max(full, view.height);
      const up = view.height < full - 120;
      if (shown && !up) field.current?.blur();
      shown = up;
    };
    resized();
    view.addEventListener('resize', resized);
    return () => view.removeEventListener('resize', resized);
  }, [open, field]);
}

function useMarkHold(onHold: BarProps['onHold']) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef({x: 0, y: 0});
  const swallowed = useRef(false);
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, [onHold]);
  if (!onHold) return {};
  const choose = () => { haptic('select'); onHold(); };
  const onMark = (target: EventTarget) => target instanceof Element && target.closest('[data-part="bar-mark"]');
  return {
    onPointerDownCapture(event: ReactPointerEvent) {
      swallowed.current = false;
      if (!onMark(event.target) || event.button !== 0) return;
      event.stopPropagation();
      stop();
      start.current = {x: event.clientX, y: event.clientY};
      timer.current = window.setTimeout(() => { swallowed.current = true; choose(); }, 380);
    },
    onPointerMoveCapture(event: ReactPointerEvent) {
      if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) stop();
    },
    onPointerUpCapture: stop, onPointerCancelCapture: stop, onPointerLeave: stop,
    onClickCapture(event: MouseEvent) {
      if (swallowed.current && onMark(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      swallowed.current = false;
    },
    onContextMenuCapture(event: MouseEvent) {
      if (!onMark(event.target)) return;
      event.preventDefault();
      stop();
      event.stopPropagation();
      if (!swallowed.current) choose();
    },
    onKeyDownCapture(event: KeyboardEvent) {
      if (onMark(event.target) && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
        event.preventDefault();
        choose();
      }
    },
  };
}

function useCallStatus(call: BarCall | undefined) {
  const [joined, setJoined] = useState<'ring' | 'disc' | 'done'>('ring');
  useEffect(() => {
    setJoined('ring');
    if (call?.state !== 'joined') return;
    const disc = window.setTimeout(() => setJoined('disc'), 320);
    const end = window.setTimeout(() => setJoined('done'), 4000);
    return () => { clearTimeout(disc); clearTimeout(end); };
  }, [call?.state, call?.name]);
  if (!call || (call.state === 'joined' && joined === 'done')) return;
  const message = call.state === 'waiting' ? 'Waiting for ' + call.name
    : call.name + (call.state === 'joined' ? ' is here' : ' hasn’t come yet');
  const label = call.state === 'waiting' ? message + '. Choose who answers'
    : call.state === 'joined' ? message : 'Nobody came. Choose who answers';
  return {message, label, ring: call.state !== 'joined' || joined === 'ring'};
}

function CallRing({state}: {state: BarCall['state']}) {
  const angle = state === 'nobody' ? 80 : 30;
  return <svg className="ln-call-ring" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true" data-state={state}>
    <circle cx="24" cy="24" r="20" pathLength={360} fill="none" stroke="currentColor" strokeWidth="2.5"
      strokeLinecap="round" strokeDasharray={state === 'waiting' ? '100 260' : state === 'nobody' ? '290 70' : undefined}
      transform={'rotate(' + (angle - 90) + ' 24 24)'}/>
    {state === 'waiting' && <circle cx="24" cy="4" r="4" transform="rotate(130 24 24)" fill="var(--ln-bar-mark)"/>}
  </svg>;
}

function useFittingHint(row: {current: HTMLDivElement | null}, full: string, open: boolean, fixed: boolean) {
  const [hint, setHint] = useState(full);
  useLayoutEffect(() => {
    const bar = row.current;
    const field = bar?.querySelector<HTMLElement>('textarea, .ln-bar-field');
    if (!field || !bar) return;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      field.setAttribute('aria-label', full);
      const large = parseFloat(getComputedStyle(document.documentElement).fontSize) >= 24;
      bar.toggleAttribute('data-large', large);
      if (fixed || !field.clientWidth) { setHint(full); return; }
      const probe = document.createElement('span');
      Object.assign(probe.style, {position: 'fixed', visibility: 'hidden', whiteSpace: 'pre', font: getComputedStyle(field).font});
      bar.append(probe);
      const fits = (text: string, lines = 1) => {
        probe.textContent = text;
        return probe.getBoundingClientRect().width <= field.clientWidth * lines;
      };
      const short = full === 'Add to today' ? 'Add' : 'One line';
      const options = large ? [short] : [full, 'Write one line', short];
      const next = open && fits(full, 2) ? full : options.find(value => fits(value)) ?? '';
      bar.toggleAttribute('data-double', open && !fits(next));
      bar.toggleAttribute('data-no-hint', !next);
      probe.remove();
      setHint(next);
    };
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(field);
    watch?.observe(bar);
    void document.fonts?.ready.then(measure);
    return () => { disposed = true; watch?.disconnect(); };
  }, [row, full, open, fixed, hint]);
  return hint;
}
/** OS-L109 · the bar at the foot of every page: ℓ, one field, a paperclip. It only draws and reports; what a line means and
 *  does is decided where it is connected (src/app/line/BarHost.tsx). */
export function Bar(props: Omit<BarProps, 'marks'> & {marks?: readonly InteractiveMark[]}): ReactElement;
export function Bar({tone = 'default', assistant, asking = false, placeholder: words, onMark, onHold, waiting, queued, markLabel = 'Search', markPressed, onOpen, text, onText, inputRef, keepOpen, marks = [],
  action, onSubmit, result, onUndo, onChange, list, onAttach, end, onSay, aside}: BarProps) {
  const extra = arguments[0] as BarProps;
  if (tone === 'private') onHold = undefined;
  if (extra.card) result = extra.card;
  if (!assistant && !waiting && !queued && !asking) assistant = extra.connected;
  if (extra.ownPage && markLabel === 'Search') {
    markLabel = !assistant ? 'Choose who answers' : assistant === 'other' ? 'Ask your assistant. It is here'
      : 'Ask ' + BAR_ASSISTANTS[assistant] + '. ' + BAR_ASSISTANTS[assistant] + ' is here';
  }
  const call = tone === 'private' ? undefined : extra.call;
  const hold = useMarkHold(tone === 'private' ? undefined : extra.onHold);
  const status = useCallStatus(call);
  const hintRow = useRef<HTMLDivElement>(null);
  const [hintOpen, setHintOpen] = useState(false);
  useLayoutEffect(() => { hintRow.current = row.current; });
  const writing = text !== undefined, ready = !action || (action.state ?? 'ready') === 'ready';
  const timer=useRef<number>(0), held=useRef(false);
  const clearHold=()=>window.clearTimeout(timer.current);
  useEffect(()=>clearHold, [onHold]);
  const app = tone === 'private' ? undefined : assistant, bubble = !!app && asking;
  const longHint = words ?? (bubble ? 'Ask ' + BAR_ASSISTANTS[app] : 'Write one line');
  words = useFittingHint(hintRow, status && !hintOpen ? status.message : longHint, hintOpen, !!status);
  if (status) markLabel = status.label;
  else if (hold.onContextMenuCapture && markLabel === 'Search') markLabel = 'Choose who answers';
  const placeholder = words ?? (bubble ? `Ask ${BAR_ASSISTANTS[app]}` : 'Write one line');
  const typed = writing && !!text.trim();
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLDivElement>(null), wasBubble = useRef(bubble);
  useImperativeHandle(inputRef, () => field.current!, [writing]);
  const written = writing && open;
  waiting = waiting || call?.state === 'waiting';
  const customUndo = extra.undoLabel && onUndo ? onUndo : undefined;
  if (customUndo) onUndo = undefined;
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current === null || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text]);
  const insert = (said: string) => {
    const area = field.current;
    if (!area) return;
    // The textarea keeps its cursor while the speech window is in front of it.
    const next = insertWords(area.value, area.selectionEnd, said);
    if (next.text === area.value) return;
    caret.current = next.end;
    onText?.(next.text);
  };
  useKeyboardPutAway(written, field);
  // A tap on the ℓ turns the bar into the bubble and opens it.
  useLayoutEffect(() => {
    if (bubble && !wasBubble.current) field.current?.focus();
    wasBubble.current = bubble;
  }, [bubble]);
  // At most six lines, then the words scroll inside; the end stays in sight while it is being written.
  useLayoutEffect(() => {
    const words = box.current;
    if (!words) return;
    const over = written && words.scrollHeight > words.clientHeight + 4;
    words.toggleAttribute('data-more', over);
    if (!written) words.scrollTop = 0;
    else if (over && field.current?.selectionEnd === text?.length) words.scrollTop = words.scrollHeight;
  }, [written, text]);
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setHintOpen(written);
    const bar = row.current;
    if (!bar) return;
    const label = bar.querySelector<HTMLElement>('textarea, .ln-bar-field');
    label?.setAttribute('aria-label', status && !written ? status.message : longHint);
  }, [written, longHint, status?.message]);
  useLayoutEffect(() => {
    const card = row.current?.parentElement?.querySelector<HTMLElement>('.ln-bar-result');
    if (!card) return;
    card.style.animation = partMotion('bar.done', 'ln-card-in');
    card.setAttribute('aria-live', 'polite');
    const update = () => document.documentElement.style.setProperty('--line-result-height', card.offsetHeight + 14 + 'px');
    update();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    watch?.observe(card);
    return () => { watch?.disconnect(); document.documentElement.style.removeProperty('--line-result-height'); };
  }, [result]);
  useLayoutEffect(() => { if (row.current) fitRow(row.current, written); });
  useEffect(() => {
    const bar = row.current;
    if (!bar || !written || typeof ResizeObserver === 'undefined') return;
    let width = bar.clientWidth;
    const watch = new ResizeObserver(() => { if (bar.clientWidth !== width) { width = bar.clientWidth; fitRow(bar, true); } });
    watch.observe(bar);
    return () => watch.disconnect();
  }, [written]);
  useLayoutEffect(() => {
    const disc = row.current?.querySelector<HTMLElement>('.ln-bar-disc');
    if (disc) disc.style.animation = partMotion('sign.comes', 'ln-disc-in');
  }, [app]);
  const submit = () => {
    if (waiting && !written) return;
    if (!writing || !ready || !text.trim()) return;
    onSubmit?.(text);
    field.current?.blur();
    setOpen(false);
  };
  const enter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  const left = (event: FocusEvent<HTMLDivElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); };
  // A press on the bar must not take the focus from the field first, or the bar closes under the finger.
  const keep = (event: MouseEvent<HTMLDivElement>) => { if (writing && event.target !== field.current) event.preventDefault(); };
  const tap = (event: MouseEvent<HTMLDivElement>) => { if (writing && !(event.target as Element).closest('button, a, textarea')) field.current?.focus(); };
  if (extra.live && !typed && !written && !extra.stop && !status && !queued && !waiting) end = <LiveNumber {...extra.live}/>;
  if (call?.state === 'waiting' && !written) end = <button className="ln-call-cancel" type="button" aria-label="Cancel" onClick={call.onCancel}>
    <span>Cancel</span><Icon name="close"/></button>;
  const clip = end ?? (onAttach && <button type="button" className="ln-bar-clip" data-part="bar-clip" aria-label={bubble ? 'Add words, a picture or another page' : 'Add a photo or file'} onClick={onAttach}><Icon name="clip"/></button>);
  return <div className="ln-bar-stack" data-part="bar-stack">
    {list && <div className="ln-bar-list" data-part="bar-list">{list}</div>}
    {result && <div className="ln-bar-result" data-part="bar-result" role="status">
      {extra.fault && <span data-fault="" hidden/>}
      <span className="ln-bar-result-words"><strong>{result.title}</strong>{result.detail && <span>{result.detail}</span>}</span>
      {onChange && <button type="button" className="ln-bar-change" onClick={onChange}>Change</button>}
      {customUndo && <button type="button" className="ln-bar-undo" onClick={customUndo}>{extra.undoLabel}</button>}
      {onUndo && <button type="button" className="ln-bar-undo" onClick={onUndo}>Undo</button>}
    </div>}
    <div ref={row} className="ln-bar" data-part="bar" data-tone={tone} data-ln-app={app} data-bubble={bubble || undefined} data-writing={writing || undefined}
      {...hold} data-call={status ? call?.state : undefined}
      data-open={written || undefined} data-typed={typed || undefined} role="group" aria-label="Lemma bar" onBlur={writing && !keepOpen ? left : undefined} onMouseDown={keep} onClick={tap}>
      <button type="button" className="ln-bar-mark" data-part="bar-mark" aria-label={markLabel} aria-pressed={markPressed} data-waiting={waiting || undefined}
        aria-haspopup={onHold ? 'dialog' : undefined}
        onPointerDown={event=>{
          held.current=false;
          clearHold();
          if (onHold && event.button===0 && event.isPrimary) timer.current=window.setTimeout(()=>{
            held.current=true;
            onHold();
          },500);
        }}
        onPointerCancel={clearHold} onPointerUp={clearHold} onPointerLeave={clearHold}
        onContextMenu={event=>{if(onHold){event.preventDefault();clearHold();if(!held.current) onHold();held.current=true;}}}
        onClick={event=>{if (!held.current || event.detail===0) onMark(event);held.current=false;}}>
        {status?.ring && call && <CallRing state={call.state}/>}
        {bubble ? <LineMark size={written ? 30 : 25}/> : app ? <span className="ln-bar-disc" data-part="bar-disc"><LineMark size={written ? 30 : 24}/></span> : <LineMark/>}</button>
      {writing ? <div ref={box} className="ln-bar-write" data-part="bar-field">
        {/* No marks in the bubble: those words go to the app as they are. */}
        {extra.panelHint && !typed && <span className="ln-writing-hint" aria-hidden="true">{placeholder}</span>}
        <Marked text={text} marks={bubble ? [] : marks}/>
        <textarea ref={field} rows={1} value={text} placeholder={placeholder} aria-label={placeholder} enterKeyHint={bubble ? 'send' : 'go'} onFocus={() => setOpen(true)} onChange={event => onText?.(event.target.value)} onKeyDown={enter}/></div>
        : <button type="button" className="ln-bar-field" data-part="bar-field" data-v7-search-opener="" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={onOpen}><span>{placeholder}</span></button>}
      {!writing ? clip : <>
        {!written && typed && waiting && status && <span className="ln-wait-row">{status.message}</span>}
        {written && call?.state === 'waiting' && !typed && <span className="ln-wait-row">Waiting for<br/>{call.name}</span>}
        {written && aside?.button && <div className="ln-bar-slot" data-part="bar-slot" data-size={aside.size}
          style={aside.size==='count' && aside.pages ? {inlineSize:aside.pages>=10?85:75} : undefined}>{aside.button}</div>}
        <span className="ln-bar-space" aria-hidden="true"/>
        {/* Never on a private page: the phone may send the sound to Google. */}
        {written && onSay && tone !== 'private' && <button type="button" className="ln-bar-say" data-part="bar-say" aria-label="Say it" onClick={() => onSay(insert)}><Icon name="mic"/></button>}
        {/* Closed with words in it, the button takes the paperclip's place. */}
        {clip && (written || !typed || waiting || queued) && <div className="ln-bar-end">{clip}</div>}
        {call?.state === 'waiting' && written && !typed && !end &&
          <button type="button" className="ln-call-cancel" onClick={call.onCancel}>Cancel</button>}
        {typed && !waiting && !queued && <button type="button" className="ln-bar-action" data-part={bubble ? 'bar-send' : 'bar-action'} disabled={!ready} aria-busy={action?.state === 'busy' || undefined} onClick={submit}>
          <span className="ln-bar-action-words">{action?.label ?? (bubble ? 'Send' : 'Do it')}</span><Icon name="up"/></button>}
      </>}
    </div>
  </div>;
}
