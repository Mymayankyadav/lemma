import {CalendarPlus, Check, Clock3, ExternalLink, ListPlus, X} from 'lucide-react';
import {useEffect, useRef, useState, type PointerEvent, type ReactNode} from 'react';
import {ListRow, type ListRowAction} from '../../ui/v8';

const moveThreshold = 8;
const swipeThreshold = 64;
const holdMilliseconds = 500;

type Gesture = {id: number; x: number; y: number; timer: number; held: boolean; swiping: boolean};

function isRowButton(target: EventTarget, row: HTMLLIElement) {
  const button = target instanceof Element ? target.closest('button.v8-list-main') : null;
  return !!button && row.contains(button);
}

export function LifeActionRow({title, subtitle, leading, disabled = false, onOpen, onDone, onSnooze, onDismiss,
  onTask, onCalendar}: {
  title: string;
  subtitle: ReactNode;
  leading: ReactNode;
  disabled?: boolean;
  onOpen: () => void;
  onDone: () => void;
  onSnooze: () => void;
  onDismiss: () => void;
  onTask: () => void;
  onCalendar: () => void;
}) {
  const gesture = useRef<Gesture>(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  useEffect(() => () => window.clearTimeout(gesture.current?.timer), []);

  function openMenu(row: HTMLLIElement) {
    const trigger = row.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    trigger?.focus({preventScroll: true});
    trigger?.click();
  }

  function start(event: PointerEvent<HTMLLIElement>) {
    if (!event.isPrimary || event.button !== 0 || !isRowButton(event.target, event.currentTarget)) return;
    const row = event.currentTarget;
    suppressClick.current = false;
    const tracking: Gesture = {id: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, held: false, swiping: false};
    tracking.timer = window.setTimeout(() => {
      tracking.held = true;
      suppressClick.current = true;
      openMenu(row);
    }, holdMilliseconds);
    gesture.current = tracking;
  }

  function reset() {
    window.clearTimeout(gesture.current?.timer);
    gesture.current = null;
    setOffset(0);
  }

  function move(event: PointerEvent<HTMLLIElement>) {
    const tracking = gesture.current;
    if (!tracking || tracking.id !== event.pointerId || tracking.held) return;
    const dx = event.clientX - tracking.x;
    const dy = event.clientY - tracking.y;
    if (!tracking.swiping) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < moveThreshold) return;
      window.clearTimeout(tracking.timer);
      if (disabled || Math.abs(dx) <= Math.abs(dy) * 1.3) {
        reset();
        return;
      }
      tracking.swiping = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setOffset(Math.max(-112, Math.min(dx, 112)));
  }

  function finish(event: PointerEvent<HTMLLIElement>) {
    const tracking = gesture.current;
    if (!tracking || tracking.id !== event.pointerId) return;
    reset();
    if (!tracking.swiping || disabled) return;
    const dx = event.clientX - tracking.x;
    if (dx >= swipeThreshold) onDone();
    if (dx <= -swipeThreshold) onSnooze();
  }

  const actions: readonly ListRowAction[] = [
    {label: 'Done', icon: <Check/>, disabled, onClick: onDone},
    {label: 'Snooze', icon: <Clock3/>, disabled, onClick: onSnooze},
    {label: 'Dismiss', icon: <X/>, disabled, onClick: onDismiss},
    {label: 'Add as task', icon: <ListPlus/>, disabled, onClick: onTask},
    {label: 'Add to calendar', icon: <CalendarPlus/>, disabled, onClick: onCalendar},
    {label: 'Open', icon: <ExternalLink/>, onClick: onOpen},
  ];

  // Snooze opens a chooser before it becomes an Undo operation.
  return <li className="life-v8-gesture" data-swipe={offset > 0 ? 'done' : offset < 0 ? 'snooze' : undefined}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={reset}
    onLostPointerCapture={event => {if (event.target === event.currentTarget) reset();}}
    onPointerLeave={event => {
      if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) reset();
    }}
    onContextMenu={event => {
      if (!isRowButton(event.target, event.currentTarget)) return;
      event.preventDefault();
      window.clearTimeout(gesture.current?.timer);
      suppressClick.current = true;
      openMenu(event.currentTarget);
    }}
    onClickCapture={event => {
      if (!event.detail || !suppressClick.current || !isRowButton(event.target, event.currentTarget)) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {offset !== 0 && <span className="life-v8-swipe-label" aria-hidden="true">
      {offset > 0 ? <><Check size={18}/>Done</> : <><Clock3 size={18}/>Snooze</>}
    </span>}
    <div className="life-v8-gesture-body" style={offset ? {transform: `translateX(${offset}px)`} : undefined}>
      <ListRow title={title} subtitle={subtitle} leading={leading} menuLabel={`Actions for ${title}`} onOpen={onOpen} actions={actions}/>
    </div>
  </li>;
}
