import type {MouseEventHandler, ReactNode, Ref} from 'react';
import {Link, useInRouterContext} from 'react-router';
import {ActionMenu, type MenuAction} from '../v8/ActionMenu';
import {Mark} from './Mark';
import {V12Icon, type V12IconName} from './icons';
import {BarSlot} from './BarSlot';
import {ensureViewportWidth} from './viewport';
import './chrome.css';
import './screens.css';
import './body.css';

export {BarSlot, SheetHead} from './BarSlot';

/** V12 · one app bar in four tiers (lemma-control assets-v12, v12/docs/v12-spec.md section 6):
 *  hub (the mark on phones, the place, exactly Search · Inbox · More), detail (Back, title, parent line, at most two
 *  actions, never Inbox), focus (Close, a centred title and step line, at most one action; no bottom navigation) and
 *  sheet (grabber on phones, title, Close only). 56 high on phones and 64 on tablet and desktop, 44 px slots, 22 px
 *  icons. The class names are the v12 frames' own, so the frames' audit applies to the app. */
export type BarTier = 'hub' | 'detail' | 'focus' | 'sheet';

export interface BarAction {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  pressed?: boolean;
}

export interface V12BarProps {
  tier: BarTier;
  title: ReactNode;
  /** Detail: the parent line. Focus: the step or context line. Hub and sheet have none. */
  sub?: ReactNode;
  onBack?: MouseEventHandler<HTMLButtonElement>;
  onClose?: MouseEventHandler<HTMLButtonElement>;
  /** Replaces the leading slot (a link that goes back, a Close that confirms first). */
  leading?: ReactNode;
  actions?: readonly BarAction[];
  /** Ready-made trailing controls (Search, an Inbox link with its count, a timer chip); counted against the limit. */
  trailing?: readonly ReactNode[];
  menu?: readonly MenuAction[];
  menuLabel?: string;
  /** `h1` (default): the bar title is the page's one h1. `p`: a page that still owns its h1 (hidden from assistive
   *  technology, as the v7 detail header did). `div`: a focus context that is not a heading. */
  titleAs?: 'h1' | 'p' | 'div';
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
  ref?: Ref<HTMLElement>;
  /** A bar that hides while the page is in a focused mode (the tutor's hidden header) is inert meanwhile. */
  inert?: boolean;
}

/** Trailing controls per tier (spec section 6); the More menu counts as one. */
export const TIER_LIMITS: Record<BarTier, number> = {hub: 3, detail: 2, focus: 1, sheet: 0};

export function trailingFor(tier: BarTier, actions: number, trailing: number, menu: boolean) {
  const limit = TIER_LIMITS[tier], room = Math.max(0, limit - (menu ? 1 : 0));
  const shownTrailing = Math.min(trailing, room), shownActions = Math.min(actions, room - shownTrailing);
  return {actions: shownActions, trailing: shownTrailing, menu: menu && limit > 0};
}

/** Bar actions that have a v12 icon draw it, so the bar keeps one icon set (spec section 4). */
const ACTION_ICON: Record<string, V12IconName> = {Search: 'search', Edit: 'edit', Share: 'share', Delete: 'trash', Filter: 'filter',
  Help: 'help', Download: 'download', Undo: 'undo', Settings: 'settings', Timer: 'timer', Bookmark: 'bookmark', Reload: 'reload'};

/** V12 · the phone hub bar's mark is a link home, named as the frames name it ("Lemma, go to Today"). */
function HubMark() {
  const routed = useInRouterContext();
  return routed ? <Link to="/" className="v12-slot v12-slot-mark" aria-label="Lemma, go to Today" title="Today"><Mark size={28} decorative/></Link>
    : <span className="v12-slot v12-slot-mark"><Mark size={28} decorative/></span>;
}

export function V12Bar({tier, title, sub, onBack, onClose, leading, actions = [], trailing = [], menu, menuLabel = 'More',
  titleAs = 'h1', headingRef, className = '', ref, inert}: V12BarProps) {
  if (tier !== 'sheet') ensureViewportWidth();
  const shown = trailingFor(tier, actions.length, trailing.length, !!menu?.length);
  // A detail bar's Back names its parent line ("Back to Money"), as the frames' Back does.
  const backLabel = typeof sub === 'string' && sub.trim() ? `Back to ${sub.trim()}` : 'Back';
  const lead = leading ?? (tier === 'hub' ? <HubMark/>
    : tier === 'detail' && onBack ? <BarSlot icon="back" label={backLabel} onClick={onBack}/>
    : tier === 'focus' && onClose ? <BarSlot icon="close" label="Close" onClick={onClose}/>
    : null);
  const leadKind = tier === 'hub' && !leading ? 'mark' : !lead ? 'none' : tier === 'focus' ? 'close' : 'back';
  const heading = titleAs === 'h1'
    ? <h1 ref={headingRef} className="v12-title" tabIndex={-1} data-reading-anchor="">{title}</h1>
    : titleAs === 'p' ? <p className="v12-title" aria-hidden="true">{title}</p>
    : <div className="v12-title">{title}</div>;
  const close = tier === 'sheet' && onClose ? <BarSlot icon="close" label="Close" onClick={onClose}/> : null;
  return <>{tier === 'hub' && <div className="v12-hub-bar-space" aria-hidden="true"/>}<header ref={ref} className={`${tier === 'sheet' ? 'v12-sheet-head' : 'v12-appbar'} ${className}`.trim()}
    data-tier={tier} data-lead={leadKind} data-v12-chrome="" inert={inert || undefined}>
    {tier === 'sheet' && <span className="v12-grabber" aria-hidden="true"/>}
    {tier === 'focus' ? <div data-v12-lead="">{lead}</div> : lead && <div data-v12-lead="" className="v12-lead">{lead}</div>}
    <div className="v12-titles">
      {heading}
      {sub && (tier === 'detail' || tier === 'focus') && <span className="v12-sub">{sub}</span>}
    </div>
    <div className="v12-actions">
      {trailing.slice(0, shown.trailing)}
      {actions.slice(0, shown.actions).map(({icon, label, onClick, disabled, pressed, ...attributes}) =>
        <BarSlot key={label} {...attributes} icon={ACTION_ICON[label] ?? icon} label={label} onClick={onClick} disabled={disabled} pressed={pressed}/>)}
      {shown.menu && menu && <ActionMenu label={menuLabel} items={menu} icon={<V12Icon name="more"/>} className="v12-slot"/>}
      {close}
    </div>
  </header></>;
}
