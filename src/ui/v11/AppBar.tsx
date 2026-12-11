import {ChevronLeft, X} from 'lucide-react';
import type {MouseEventHandler, ReactNode, Ref} from 'react';
import {ActionMenu, type MenuAction} from '../v8/ActionMenu';
import {IconButton} from '../v8/Controls';
import {Mark} from './Mark';
import './v11.css';
import './screens.css';

/** V11-03 · one AppBar in four tiers (lemma-control assets-v11 `00-header-system.png`):
 *  hub (the mark, the place, Search · Inbox · More), detail (Back, title, optional parent line, at most two actions),
 *  focus (Close, a centred context with a step line, one action; no bottom navigation) and sheet (grabber, title, Close).
 *  Every tier is 56 px high (64 from 900 px) with an 8 px inset, 44 px slots and 22 px icons. */
export type BarTier = 'hub' | 'detail' | 'focus' | 'sheet';

export interface BarAction {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  pressed?: boolean;
}

export interface V11BarProps {
  tier: BarTier;
  title: ReactNode;
  /** Detail: the parent line (12 px). Focus: the step line (12 px). Hub and sheet: ignored. */
  sub?: ReactNode;
  onBack?: MouseEventHandler<HTMLButtonElement>;
  onClose?: MouseEventHandler<HTMLButtonElement>;
  /** Replaces the leading slot (a link that goes back, a Close that confirms). */
  leading?: ReactNode;
  actions?: readonly BarAction[];
  /** Ready-made trailing controls (an Inbox link with its count, a timer); counted against the tier's limit. */
  trailing?: readonly ReactNode[];
  menu?: readonly MenuAction[];
  menuLabel?: string;
  /** `h1` (default) when the bar names the page; `p` when the page has its own h1 (the bar title is then hidden from
   *  assistive technology, as the v7 detail header did); `div` for a focus context that is not a heading. */
  titleAs?: 'h1' | 'p' | 'div';
  /** Detail: the page's own large title is on screen, so the bar title waits (R1 · F18). */
  titleHidden?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
  ref?: Ref<HTMLElement>;
}

/** How many trailing controls each tier may carry (the More menu counts as one). */
export const TIER_LIMITS: Record<BarTier, number> = {hub: 3, detail: 2, focus: 1, sheet: 0};

export function trailingFor(tier: BarTier, actions: number, trailing: number, menu: boolean) {
  const limit = TIER_LIMITS[tier], room = Math.max(0, limit - (menu ? 1 : 0));
  const shownTrailing = Math.min(trailing, room), shownActions = Math.min(actions, room - shownTrailing);
  return {actions: shownActions, trailing: shownTrailing, menu: menu && limit > 0};
}

export function V11Bar({tier, title, sub, onBack, onClose, leading, actions = [], trailing = [], menu, menuLabel = 'More',
  titleAs = 'h1', titleHidden, headingRef, className = '', ref}: V11BarProps) {
  const shown = trailingFor(tier, actions.length, trailing.length, !!menu?.length);
  const lead = leading ?? (tier === 'hub' ? <span className="v11-bar-mark"><Mark size={28} decorative/></span>
    : tier === 'detail' && onBack ? <IconButton className="v11-slot" label="Back" onClick={onBack}><ChevronLeft/></IconButton>
    : tier === 'focus' && onClose ? <IconButton className="v11-slot" label="Close" onClick={onClose}><X/></IconButton>
    : null);
  const heading = titleAs === 'h1'
    ? <h1 ref={headingRef} className="v11-bar-title" tabIndex={-1} data-reading-anchor="">{title}</h1>
    : titleAs === 'p' ? <p className="v11-bar-title" aria-hidden="true">{title}</p>
    : <div className="v11-bar-title">{title}</div>;
  const close = tier === 'sheet' && onClose
    ? <IconButton className="v11-slot" label="Close" onClick={onClose}><X/></IconButton> : null;
  return <header ref={ref} className={`v11-bar ${className}`.trim()} data-tier={tier} data-v11-bar=""
    data-title-hidden={titleHidden ? 'true' : undefined}>
    {tier === 'sheet' && <span className="v11-bar-grabber" aria-hidden="true"/>}
    {lead && <div className="v11-bar-lead">{lead}</div>}
    <div className="v11-bar-heading">
      {heading}
      {sub && (tier === 'detail' || tier === 'focus') && <span className="v11-bar-sub">{sub}</span>}
    </div>
    <div className="v11-bar-actions">
      {trailing.slice(0, shown.trailing)}
      {actions.slice(0, shown.actions).map(({icon, ...action}) =>
        <IconButton key={action.label} className="v11-slot" {...action}>{icon}</IconButton>)}
      {shown.menu && menu && <ActionMenu label={menuLabel} items={menu}/>}
      {close}
    </div>
  </header>;
}
