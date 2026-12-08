import {Ellipsis} from 'lucide-react';
import {useRef, useState, type ReactNode, type RefObject} from 'react';
import {ChoiceSurface} from '../v7/ChoiceSurface';
import {handoffLayer} from '../v7/layers';
import {IconButton} from './Controls';

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export function ActionMenu({label, items, triggerRef, keyboardShortcut}: {
  label: string;
  items: readonly MenuAction[];
  triggerRef?: RefObject<HTMLButtonElement | null>;
  keyboardShortcut?: string;
}) {
  const localRef = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localRef;
  const [open, setOpen] = useState(false);
  const firstEnabled = items.findIndex(item => !item.disabled);
  return <>
    <IconButton ref={trigger} label={label} onClick={() => setOpen(true)} aria-haspopup="menu"
      aria-expanded={open} aria-keyshortcuts={keyboardShortcut}><Ellipsis /></IconButton>
    <ChoiceSurface open={open} onClose={() => setOpen(false)} title={label} anchor={() => trigger.current}
      role="menu" className="v8-action-popover">
      <div className="v8-action-menu">
        {items.map((item, index) => <button type="button" key={`${item.label}-${index}`} role="menuitem"
          disabled={item.disabled} tabIndex={index === firstEnabled ? 0 : -1}
          data-v7-autofocus={index === firstEnabled ? 'true' : undefined}
          data-v8-danger={item.destructive || undefined} className="v8-control v8-menu-item"
          onClick={() => handoffLayer(() => {
            setOpen(false);
            item.onClick();
          })}>
          {item.icon && <span className="v8-icon" aria-hidden="true">{item.icon}</span>}
          {item.label}
        </button>)}
      </div>
    </ChoiceSurface>
  </>;
}
