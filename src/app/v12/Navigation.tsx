import type {ReactNode} from 'react';
import {Fragment} from 'react';
import {Link, useLocation} from 'react-router';
import {isFlagOn} from '../../flags';
import {readerEnabled} from '../../features/reader/library/entry';
import {GoalsRoute} from '../../features/habits/entry';
import {useMinWidth} from '../v7/useMinWidth';
import {Mark} from '../../ui/v12/Mark';
import {V12Icon, type V12IconName} from '../../ui/v12/icons';
import './navigation.css';

export type V12Destination = {to: string; label: string; match: (path: string) => boolean};

const ICON: Record<string, V12IconName> = {Today: 'today', Study: 'study', Calendar: 'calendar', Life: 'life', Progress: 'progress'};

/** V12 · the Settings stack (frames kit, connections, settings-*: data-v12-stack="settings"): Settings, Connections and
 *  the component kit. The phone bar hides there; the rail shows with no current item. */
export const v12SettingsStack = (path: string) => /^\/(?:settings|connections|kit)(?:\/|$)/.test(path);

/** V12 · where the navigation shows (spec section 8): the phone bar is hidden in the Settings stack, the Reader and Pad;
 *  the rail is hidden in the Reader and Pad and shows in the Settings stack with no current item. Focus screens,
 *  sign-in and consent never render the shell's navigation. The Reader's Library (/read) is a Study tab (frame
 *  reader-library) and keeps both. */
export function v12NavigationFor(path: string, wide: boolean): 'shown' | 'hidden' {
  if (/^\/read\/.+/.test(path) || /^\/pad(?:\/|$)/.test(path)) return 'hidden';
  if (!wide && v12SettingsStack(path)) return 'hidden';
  return 'shown';
}

/** V12 · the hub a screen outside the five destinations belongs to, as the frames mark it (VP01; Owner and Control,
 *  12 Dec 2026: the frame wins on looks): the Inbox, its proposals and The week open in Study; More, its Notebook and
 *  a page Lemma does not know in Today; Browser and Mindful practice in Life; Life stats and Goals and habits in Progress. */
export function v12HubOwner(path: string): string | null {
  if (path === '/more/availability/reader' || /^\/(?:study|proposals|week)(?:\/|$)/.test(path) || /^\/read\/?$/.test(path)) return 'Study';
  if (/^\/more(?:\/notebook)?\/?$/.test(path)) return 'Today';
  if (path === '/more/availability/money' || /^\/(?:browser|mindful)(?:\/|$)/.test(path)) return 'Life';
  if (/^\/(?:insights|log)(?:\/|$)/.test(path)) return 'Progress';
  if (/^\/goals(?:\/|$)/.test(path)) return 'Progress';
  return null;
}

/** V12 · the one current item: the hub the screen belongs to (v12HubOwner), else the destination whose route matches,
 *  else Today for an unknown page (frame not-found). -1 in the Settings stack. */
export function v12CurrentHub(path: string, destinations: readonly V12Destination[]): number {
  if (v12SettingsStack(path)) return -1;
  const owner = v12HubOwner(path);
  if (owner) return destinations.findIndex(tab => tab.label === owner);
  const matched = destinations.findIndex(tab => tab.match(path));
  if (matched >= 0) return matched;
  return destinations.findIndex(tab => tab.label === 'Today');
}

export type HubSection = {to: string; label: string};
export function v12HubSections(hub: string): HubSection[] {
  switch (hub) {
    case 'Study': return [
      {to: '/review', label: 'Review'}, {to: '/projects', label: 'Paths'}, {to: '/cards', label: 'Cards'},
      {to: '/atlas', label: 'Atlas'}, {to: '/practice', label: 'Practice'},
      {to: readerEnabled() ? '/read' : '/more/availability/reader', label: 'Library'},
    ];
    case 'Calendar': return [{to: '/tasks', label: 'Tasks'}];
    case 'Life': return [
      {to: '/life/mail', label: 'Mail'},
      ...(isFlagOn('workflows') ? [{to: '/life?section=workflows', label: 'Workflows'}] : []),
      {to: isFlagOn('money') ? '/money' : '/life/money', label: 'Money'},
      ...(isFlagOn('money') ? [
        {to: '/money/spend', label: 'Spending'}, {to: '/money/budgets', label: 'Budgets'}, {to: '/money/bills', label: 'Bills'},
        ...(isFlagOn('moneyInvest') ? [{to: '/money/invest', label: 'Investments'}] : []),
        {to: '/money/decisions', label: 'Decisions'},
        ...(isFlagOn('moneySupplies') ? [{to: '/money/supplies', label: 'Stock'}] : []),
        {to: '/money/accounts', label: 'Accounts'},
      ] : []),
      {to: '/life/web', label: 'Web'}, {to: '/life/memory', label: 'Memory'}, {to: '/mindful', label: 'Mindful practice'},
    ];
    case 'Progress': return [
      {to: '/insights?tab=learning', label: 'Learning'}, {to: '/insights/life', label: 'Life stats'}, {to: '/log', label: 'Time log'},
      ...(isFlagOn('habitGoals') ? [{to: '/insights?section=goals', label: 'Goals and habits'}] : []),
    ];
    default: return [];
  }
}

/** Match a section's own query keys, not transient filter/range parameters. */
export function v12SectionSelected(to: string, pathname: string, search: string): boolean {
  const [path, query] = to.split('?');
  if (path !== pathname) return false;
  const params = new URLSearchParams(search);
  return [...new URLSearchParams(query)].every(([key, value]) => params.get(key) === value);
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
  const {pathname, search} = useLocation();
  const wide = useMinWidth(900), desktop = useMinWidth(1200);
  if (v12NavigationFor(pathname, wide) === 'hidden') return session ? <div className="v12-session">{session}</div> : null;
  const active = v12CurrentHub(pathname, destinations);
  const count = due > 99 ? '99+' : String(due);
  const items = destinations.map((tab, index) => {
    const badge = tab.label === 'Today' && due > 0;
    const sections = wide && index === active ? v12HubSections(tab.label) : [];
    return <Fragment key={tab.to}><Link to={tab.to} className={wide ? 'v12-rail-item' : 'v12-nav-item'}
      aria-current={index === active ? 'page' : undefined} aria-label={badge ? `${tab.label}, ${due} due` : tab.label}
      aria-keyshortcuts={String(index + 1)}>
      <span className="v12-nav-pill"><V12Icon name={ICON[tab.label] ?? 'today'}/>
        {badge && !desktop && <span className="v12-nav-count" aria-hidden="true">{count}</span>}</span>
      <span className="v12-nav-label">{tab.label}</span>
      {badge && desktop && <span className="v12-nav-count" aria-hidden="true">{count}</span>}
    </Link>
      {sections.length > 0 && <ul className="v12-rail-sections" aria-label={`${tab.label} sections`}>
        {sections.map(section => <li key={section.to}><Link to={section.to}
          data-selected={v12SectionSelected(section.to, pathname, search) ? '' : undefined}>{section.label}</Link></li>)}
      </ul>}
    </Fragment>;
  });
  // The navigation, Capture and the running session keep the v8 dock's "App controls" landmark (a box-less wrapper).
  if (!wide) return <aside className="v12-controls" aria-label="App controls">
    <GoalsRoute/>
    {destinations[active]?.label === 'Progress' && isFlagOn('habitGoals') && <Link className="v12-progress-goals" to="/insights?section=goals">Goals and habits</Link>}
    {session && <div className="v12-session">{session}</div>}
    <nav className="v12-nav" data-kind="app" aria-label="Main navigation" data-v12-chrome="">
      <div className="v12-nav-bar">{items}</div>
      {capture}
    </nav>
  </aside>;
  return <aside className="v12-controls" aria-label="App controls">
    <GoalsRoute/>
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
