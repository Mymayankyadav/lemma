import type {MouseEvent, ReactNode} from 'react';
import {Settings} from 'lucide-react';
import {Link, useNavigate} from 'react-router';
import {useHome} from '../../data/hooks';
import {useDevicePrefValue} from '../../platform/useDevicePref';
import {ActionMenu, type MenuAction} from '../v8/ActionMenu';
import {V12Icon} from './icons';

export const openSearch = (event: MouseEvent<HTMLButtonElement>) =>
  window.dispatchEvent(new CustomEvent('v7:search', {detail: event.currentTarget}));

export function SearchSlot() {
  return <button type="button" className="v12-slot" aria-label="Search" title="Search" aria-haspopup="dialog"
    data-v7-search-opener="" onClick={openSearch}><V12Icon name="search"/></button>;
}

/** V12 · a hub bar's trailing slots, exactly Search, Inbox (with its count) and More (spec section 6).
 *  More holds the page's own items, then Settings (with the newer-version dot that used to sit on Settings). */
export function useHubTrailing({inbox = true, menu = [], menuLabel = 'More'}: {inbox?: boolean; menu?: readonly MenuAction[]; menuLabel?: string} = {}): ReactNode[] {
  const pending = useHome().data?.pendingProposals ?? 0;
  const update = useDevicePrefValue<number | null>('updateAvailable', null);
  const navigate = useNavigate();
  const items: MenuAction[] = [...menu.filter(item => item.label !== 'Settings'),
    {label: update !== null ? 'Settings · a newer version is available' : 'Settings', icon: menu.some(item => item.icon) ? <Settings/> : undefined, onClick: () => { void navigate('/settings'); }}];
  return [
    <SearchSlot key="search"/>,
    inbox ? <Link key="inbox" className="v12-slot" to="/proposals" title="Inbox"
      aria-label={'Inbox' + (pending ? ', ' + pending + ' waiting' : '')}>
      <V12Icon name="inbox"/>{pending > 0 && <span className="v12-badge" aria-hidden="true">{pending > 99 ? '99+' : pending}</span>}
    </Link> : null,
    <span key="more" className="v12-more">
      <ActionMenu label={menuLabel} items={items} icon={<V12Icon name="more"/>} className="v12-slot"/>
      {update !== null && <span className="v12-dot" aria-hidden="true"/>}
    </span>,
  ].filter(Boolean);
}
