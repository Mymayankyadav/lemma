import {ChevronLeft} from 'lucide-react';
import type {MouseEventHandler, ReactNode, Ref} from 'react';
import {ActionMenu, type MenuAction} from './ActionMenu';
import {IconButton} from './Controls';

export interface AppBarAction {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  pressed?: boolean;
}

export interface AppBarProps {
  title: ReactNode;
  eyebrow?: ReactNode;
  onBack?: MouseEventHandler<HTMLButtonElement>;
  actions?: readonly AppBarAction[];
  menu?: readonly MenuAction[];
  menuLabel?: string;
  className?: string;
  headingRef?: Ref<HTMLHeadingElement>;
}

export function AppBar({title, eyebrow, onBack, actions = [], menu, menuLabel = 'More actions', className = '', headingRef}: AppBarProps) {
  return <header className={`v8-app-bar ${className}`.trim()}>
    {onBack && <IconButton className="v8-app-bar-back" label="Back" onClick={onBack}><ChevronLeft /></IconButton>}
    <div className="v8-app-bar-heading">
      {eyebrow && <span className="v8-app-bar-eyebrow">{eyebrow}</span>}
      <h1 ref={headingRef} className="v8-app-bar-title" tabIndex={-1} data-reading-anchor="">{title}</h1>
    </div>
    <div className="v8-app-bar-actions">
      {actions.slice(0, 2).map(({icon, ...action}) => <IconButton key={action.label} {...action}>{icon}</IconButton>)}
      {!!menu?.length && <ActionMenu label={menuLabel} items={menu} />}
    </div>
  </header>;
}
