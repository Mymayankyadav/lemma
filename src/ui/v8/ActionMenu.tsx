import {Ellipsis} from 'lucide-react';
import {useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject} from 'react';
import {handoffLayer} from '../v7/layers';
import {IconButton} from './Controls';
import {Sheet} from './Sheet';
import {v12On} from '../v12/flag';

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export function ActionMenu({label, items, triggerRef, keyboardShortcut, icon, className}: {
  label: string;
  items: readonly MenuAction[];
  triggerRef?: RefObject<HTMLButtonElement | null>;
  keyboardShortcut?: string;
  /** V12: the bar's More uses the v12 icon set. */
  icon?: ReactNode;
  className?: string;
}) {
  const localRef = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localRef;
  const [open, setOpen] = useState(false);
  return <>
    <IconButton ref={trigger} label={label} className={className} onClick={event => {
      event.currentTarget.focus({preventScroll: true});
      setOpen(true);
    }} aria-haspopup="menu" aria-expanded={open} aria-keyshortcuts={keyboardShortcut}>{icon ?? <Ellipsis />}</IconButton>
    <Sheet open={open} onClose={() => setOpen(false)} title={label} initialDetent={v12On() && items.length > 5 ? 'full' : v12On() && items.length > 2 ? 'half' : 'peek'}
      returnTarget={() => trigger.current}>
      <MenuItems label={label} items={items} close={() => setOpen(false)} />
    </Sheet>
  </>;
}

function MenuItems({label, items, close}: {label: string; items: readonly MenuAction[]; close: () => void}) {
  const menu = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(() => items.findIndex(item => !item.disabled));
  useLayoutEffect(() => {
    menu.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, []);

  function focusRow(event: KeyboardEvent<HTMLDivElement>) {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    if (!rows.length) return;
    const index = rows.findIndex(row => row === event.currentTarget.ownerDocument.activeElement);
    const next = event.key === 'Home' ? rows[0]
      : event.key === 'End' ? rows.at(-1)
      : event.key === 'ArrowDown' ? rows[(index + 1) % rows.length]
      : event.key === 'ArrowUp' ? rows[(index <= 0 ? rows.length : index) - 1] : undefined;
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return <div ref={menu} className="v8-action-menu" role="menu" aria-label={label} onKeyDown={focusRow}>
    {items.map((item, index) => <button type="button" key={`${item.label}-${index}`} role="menuitem"
      disabled={item.disabled} tabIndex={index === current ? 0 : -1} onFocus={() => setCurrent(index)}
      data-v8-danger={item.destructive || undefined} className="v8-control v8-menu-item"
      onClick={() => handoffLayer(() => {
        close();
        item.onClick();
      })}>
      {item.icon && <span className="v8-icon" aria-hidden="true">{item.icon}</span>}
      {item.label}
    </button>)}
  </div>;
}
