import {Inbox, Search} from 'lucide-react';
import type {MouseEvent, ReactNode} from 'react';
import {Link, useNavigate} from 'react-router';
import {useHome} from '../../data/hooks';
import {useDevicePrefValue} from '../../platform/useDevicePref';
import {ActionMenu, type MenuAction} from '../v8/ActionMenu';

const openSearch = (event: MouseEvent<HTMLButtonElement>) =>
  window.dispatchEvent(new CustomEvent('v7:search', {detail: event.currentTarget}));

/** V11-03 · a hub bar's trailing slots, always in this order: Search, Inbox with its count, More.
 *  More holds the page's own items, then Settings (with the newer-version dot that used to sit on Settings). */
export function useHubTrailing({inbox = true, menu = [], menuLabel = 'More'}: {inbox?: boolean; menu?: readonly MenuAction[]; menuLabel?: string} = {}): ReactNode[] {
  const pending = useHome().data?.pendingProposals ?? 0;
  const update = useDevicePrefValue<number | null>('updateAvailable', null);
  const navigate = useNavigate();
  const items: MenuAction[] = [...menu.filter(item => item.label !== 'Settings'),
    {label: update !== null ? 'Settings · a newer version is available' : 'Settings', onClick: () => { void navigate('/settings'); }}];
  return [
    <button key="search" type="button" className="v11-slot" aria-label="Search" aria-haspopup="dialog" data-v7-search-opener=""
      onClick={openSearch}><Search aria-hidden="true"/></button>,
    inbox ? <Link key="inbox" className="v11-slot" to="/proposals" aria-label={'Inbox' + (pending ? ', ' + pending + ' pending' : '')}>
      <Inbox aria-hidden="true"/>{pending > 0 && <span className="v11-badge" aria-hidden="true">{pending > 99 ? '99+' : pending}</span>}
    </Link> : null,
    <span key="more" className="v11-more">
      <ActionMenu label={menuLabel} items={items}/>
      {update !== null && <span className="v11-dot" aria-hidden="true"/>}
    </span>,
  ].filter(Boolean);
}
