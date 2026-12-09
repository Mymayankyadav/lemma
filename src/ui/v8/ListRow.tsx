import {useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject} from 'react';
import {ActionMenu, type MenuAction} from './ActionMenu';
import {useUndo, type UndoOperation} from './Snackbar';

const menuShortcut = 'Shift+F10 ContextMenu';
const swipeThreshold = 64;
type Direction = 'left' | 'right';

export type ListRowAction = MenuAction | {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  destructive?: boolean;
  undo: UndoOperation;
};

export type SwipeAction = Extract<ListRowAction, {undo: UndoOperation}>;

export interface ListRowProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  value?: ReactNode;
  onOpen?: () => void;
  actions?: readonly ListRowAction[];
  swipe?: Readonly<Partial<Record<Direction, ListRowAction>>>;
  menuLabel?: string;
  menuTriggerRef?: RefObject<HTMLButtonElement | null>;
}

export function ListRow({title, subtitle, leading, value, onOpen, actions = [], swipe, menuLabel, menuTriggerRef}: ListRowProps) {
  const runUndo = useUndo();
  const ownTrigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = menuTriggerRef ?? ownTrigger;
  const gesture = useRef<{pointerId: number; x: number; y: number} | null>(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const swipeActions = [swipe?.left, swipe?.right].filter((action): action is ListRowAction => !!action);
  const items = [...actions, ...swipeActions].map(action =>
    'undo' in action ? {...action, onClick: () => runUndo(action.undo)} : action,
  );
  const label = menuLabel ?? (typeof title === 'string' ? `Actions for ${title}` : 'Row actions');
  const revealed = offset ? swipe?.[offset < 0 ? 'left' : 'right'] : null;
  const body = <>
    {leading && <span className="v8-list-leading" aria-hidden="true">{leading}</span>}
    <span className="v8-list-text">
      <span className="v8-list-title">{title}</span>
      {subtitle != null && <span className="v8-list-subtitle">{subtitle}</span>}
    </span>
    {value != null && <span className="v8-list-value">{value}</span>}
  </>;

  function openMenuFromKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || !menuTrigger.current || !(event.target instanceof Element)
      || event.target.closest('dialog') !== event.currentTarget.closest('dialog')) return;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      menuTrigger.current.focus();
      menuTrigger.current.click();
    }
  }

  function startSwipe(event: PointerEvent<HTMLDivElement>) {
    if (!swipeActions.length || event.button !== 0 || !event.isPrimary) return;
    gesture.current = {pointerId: event.pointerId, x: event.clientX, y: event.clientY};
    suppressClick.current = false;
  }

  function swipePosition(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return null;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) <= Math.abs(dy) * 1.3) return null;
    const action = swipe?.[dx < 0 ? 'left' : 'right'];
    return action && !action.disabled ? {dx, action} : null;
  }

  function moveSwipe(event: PointerEvent<HTMLDivElement>) {
    const position = swipePosition(event);
    if (!position || Math.abs(position.dx) < 8) {
      setOffset(0);
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    suppressClick.current = true;
    setOffset(Math.sign(position.dx) * Math.min(Math.abs(position.dx), 112));
  }

  function resetSwipe() {
    gesture.current = null;
    setOffset(0);
  }

  function finishSwipe(event: PointerEvent<HTMLDivElement>) {
    const position = swipePosition(event);
    resetSwipe();
    if (!position || Math.abs(position.dx) < swipeThreshold) return;
    suppressClick.current = true;
    if ('undo' in position.action) runUndo(position.action.undo);
    else position.action.onClick();
  }

  return <div className="v8-list-row" onKeyDown={openMenuFromKeyboard}>
    <div className="v8-list-gesture" data-v8-swipe={swipeActions.length > 0 || undefined}
      data-v8-revealing={offset < 0 ? 'left' : offset > 0 ? 'right' : undefined}
      style={offset ? {'--v8-swipe-offset': `${offset}px`} as CSSProperties : undefined}
      onPointerDown={startSwipe} onPointerMove={moveSwipe} onPointerUp={finishSwipe}
      onPointerCancel={resetSwipe} onLostPointerCapture={event => {
        if (event.target === event.currentTarget) resetSwipe();
      }} onPointerLeave={event => {
        if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) resetSwipe();
      }}>
      {revealed && <span className="v8-list-swipe-action" aria-hidden="true">{revealed.icon ?? revealed.label}</span>}
      {onOpen ? <button type="button" className="v8-control v8-list-main" aria-keyshortcuts={items.length ? menuShortcut : undefined}
        onClick={event => {
          if (!event.detail || !suppressClick.current) onOpen();
          suppressClick.current = false;
        }}>{body}</button> : <div className="v8-list-main">{body}</div>}
    </div>
    {!!items.length && <ActionMenu label={label} items={items} triggerRef={menuTrigger} keyboardShortcut={menuShortcut} />}
  </div>;
}
