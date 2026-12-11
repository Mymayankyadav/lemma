import {ChevronLeft} from 'lucide-react';
import type {MouseEventHandler, ReactNode, Ref} from 'react';
import {ActionMenu, type MenuAction} from './ActionMenu';
import {IconButton} from './Controls';
import {V11Bar, type BarTier} from '../v11/AppBar';
import {v11On} from '../v11/flag';
import {useHubTrailing} from '../v11/HubActions';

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
  /** V11-03: the v11 tier. Default: detail with Back, else hub. The eyebrow becomes a detail bar's parent line or a
   *  focus bar's step line; a hub bar names the place only. */
  tier?: BarTier;
  onClose?: MouseEventHandler<HTMLButtonElement>;
  /** Hub tier: show the Inbox slot (default true). */
  inbox?: boolean;
}

export function AppBar(props: AppBarProps) {
  return v11On() ? <V11AppBar {...props}/> : <V8AppBar {...props}/>;
}

function V11AppBar({tier, ...props}: AppBarProps) {
  const resolved = tier ?? (props.onBack ? 'detail' : 'hub');
  return resolved === 'hub' ? <V11HubBar {...props}/> : <V11Bar tier={resolved} title={props.title} sub={props.eyebrow}
    onBack={props.onBack} onClose={props.onClose} actions={props.actions} menu={props.menu} menuLabel={props.menuLabel}
    className={props.className} headingRef={props.headingRef}/>;
}

function V11HubBar({title, actions = [], menu = [], menuLabel, className, headingRef, inbox = true}: AppBarProps) {
  // A hub bar always carries Search, Inbox and More; a page's own actions move into More (placement rule 5).
  const extra = actions.filter(action => !/^(Search|Inbox)$/.test(action.label))
    .map(action => ({label: action.label, icon: action.icon, disabled: action.disabled,
      onClick: () => { action.onClick({currentTarget: document.activeElement} as never); }}));
  const trailing = useHubTrailing({inbox, menu: [...extra, ...menu], menuLabel});
  return <V11Bar tier="hub" title={title} trailing={trailing} className={className} headingRef={headingRef}/>;
}

function V8AppBar({title, eyebrow, onBack, actions = [], menu, menuLabel = 'More actions', className = '', headingRef}: AppBarProps) {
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
