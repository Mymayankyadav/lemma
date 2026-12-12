import type {ReactNode} from 'react';
import {Link, useLocation} from 'react-router';
import {useMinWidth} from '../v7/useMinWidth';
import {Mark} from '../../ui/v12/Mark';
import {V12Icon, type V12IconName} from '../../ui/v12/icons';
import './navigation.css';

export type V12Destination = {to: string; label: string; match: (path: string) => boolean};

const ICON: Record<string, V12IconName> = {Today: 'today', Study: 'study', Calendar: 'calendar', Life: 'life', Progress: 'progress'};

/** V12 · where the navigation shows (spec section 8): the phone bar is hidden in the Settings stack, the Reader and Pad;
 *  the rail is hidden in the Reader and Pad and shows in the Settings stack with no current item. Focus screens,
 *  sign-in and consent never render the shell's navigation. */
export function v12NavigationFor(path: string, wide: boolean): 'shown' | 'hidden' {
  if (/^\/(?:read|pad)(?:\/|$)/.test(path)) return 'hidden';
  if (!wide && /^\/settings(?:\/|$)/.test(path)) return 'hidden';
  return 'shown';
}

/** V12 · the one current item: the destination whose route matches, else the hub the screen belongs to. The Inbox
 *  (/proposals) opens from Today; the browser and More pages belong to Life. -1 when none applies. */
export function v12CurrentHub(path: string, destinations: readonly V12Destination[]): number {
  const matched = destinations.findIndex(tab => tab.match(path));
  if (matched >= 0) return matched;
  const owner = /^\/proposals(?:\/|$)/.test(path) ? 'Today' : /^\/(?:browser|more)(?:\/|$)/.test(path) ? 'Life' : null;
  return owner ? destinations.findIndex(tab => tab.label === owner) : -1;
}

/** V12 · phone bottom navigation (floating bar, five items, then Capture) and the tablet (80) and desktop (240) rails.
 *  Order Today, Study, Calendar, Life, Progress; exactly one current item, the hub the screen belongs to. */
export function V12Navigation({destinations, due, capture, session}: {
  destinations: readonly V12Destination[];
  /** Today's due count, shown as its badge. */
  due: number;
  capture?: ReactNode;
  session?: ReactNode;
}) {
  const {pathname} = useLocation();
  const wide = useMinWidth(900), desktop = useMinWidth(1200);
  if (v12NavigationFor(pathname, wide) === 'hidden') return session ? <div className="v12-session">{session}</div> : null;
  const settings = /^\/settings(?:\/|$)/.test(pathname);
  const active = settings ? -1 : v12CurrentHub(pathname, destinations);
  const count = due > 99 ? '99+' : String(due);
  const items = destinations.map((tab, index) => {
    const badge = tab.label === 'Today' && due > 0;
    return <Link key={tab.to} to={tab.to} className={wide ? 'v12-rail-item' : 'v12-nav-item'}
      aria-current={index === active ? 'page' : undefined} aria-label={badge ? `${tab.label}, ${due} due` : tab.label}
      aria-keyshortcuts={String(index + 1)}>
      <span className="v12-nav-pill"><V12Icon name={ICON[tab.label] ?? 'today'}/>
        {badge && !desktop && <span className="v12-nav-count" aria-hidden="true">{count}</span>}</span>
      <span className="v12-nav-label">{tab.label}</span>
      {badge && desktop && <span className="v12-nav-count" aria-hidden="true">{count}</span>}
    </Link>;
  });
  // The navigation, Capture and the running session keep the v8 dock's "App controls" landmark (a box-less wrapper).
  if (!wide) return <aside className="v12-controls" aria-label="App controls">
    {session && <div className="v12-session">{session}</div>}
    <nav className="v12-nav" data-kind="app" aria-label="Main navigation" data-v12-chrome="">
      <div className="v12-nav-bar">{items}</div>
      {capture}
    </nav>
  </aside>;
  return <aside className="v12-controls" aria-label="App controls">
    {session && <div className="v12-session">{session}</div>}
    <nav className="v12-rail" aria-label="Main navigation" data-v12-chrome="">
      {desktop
        ? <Link to="/" className="v12-rail-lockup" aria-label="Lemma, Today"><Mark size={40} decorative/><span>Lemma</span></Link>
        : <Link to="/" className="v12-rail-home" aria-label="Lemma, Today"><Mark size={40} decorative/></Link>}
      {capture}
      {items}
    </nav>
  </aside>;
}
