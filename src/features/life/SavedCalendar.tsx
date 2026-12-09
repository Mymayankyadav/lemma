import {useInfiniteQuery} from '@tanstack/react-query';
import {CalendarDays, MapPin} from 'lucide-react';
import {useState} from 'react';
import {Link, useSearchParams} from 'react-router';
import {LIFE_CALENDAR_PAGE_SIZE, listLifeCalendarDetails} from '../../data/life/calendarDetails';
import {useCalendarIdentity} from '../../data/study/calendarRange';
import {formatDateTime} from '../../lib/format';
import {Banner, Skeleton} from '../../ui/v8';
import {dayKey} from '../calendar/model';
import {LifeEmpty, LifeStatus} from './LifeStates';
import {LifeWorkspaceLink} from './links';

export function SavedLifeCalendar({demo, zone, offline}: {demo: boolean; zone: string; offline: boolean}) {
  const [params] = useSearchParams();
  const [open, setOpen] = useState(params.get('calendar') === '1');
  const identity = useCalendarIdentity();
  const entries = useInfiniteQuery({
    queryKey: ['calendar', 'life-details', identity], enabled: open,
    initialPageParam: 0, queryFn: ({pageParam}) => listLifeCalendarDetails(demo, pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > LIFE_CALENDAR_PAGE_SIZE ? offset + LIFE_CALENDAR_PAGE_SIZE : undefined,
  });
  const rows = entries.data?.pages.flatMap(page => page.slice(0, LIFE_CALENDAR_PAGE_SIZE));
  return <section className="life-v8-feed-group" aria-labelledby="life-saved-calendar-heading">
    <h3 id="life-saved-calendar-heading">
      <button type="button" className="v8-control v8-action-button" aria-expanded={open} onClick={() => {
        setOpen(value => !value);
        if (!open && !offline) void entries.refetch();
      }}><CalendarDays size={18} aria-hidden="true"/>Saved calendar details</button>
    </h3>
    {open && <>
      {entries.isPending && !offline && <Skeleton label="Loading saved calendar details" rows={2}/>}
      {entries.isError && !offline && <Banner kind="error" title="Calendar details could not be loaded" onRetry={() => void entries.refetch()}/>}
      {rows?.length === 0 && <LifeEmpty title="No saved calendar details" action={{label: 'Open mail', to: '/life/mail'}}/>}
      {!!rows?.length && <ul className="life-v8-card-list life-v8-rows">{rows.map(entry => <li key={entry.id} className="life-v8-detail-card">
        <h4>{entry.title}</h4>
        <p>{formatDateTime(entry.startsAt, {zone})} – {formatDateTime(entry.endsAt, {zone})}</p>
        {entry.status === 'cancelled' && <LifeStatus icon={CalendarDays}>Cancelled</LifeStatus>}
        {entry.place && <p><MapPin size={16} aria-hidden="true"/> {entry.place}</p>}
        {entry.link && <LifeWorkspaceLink url={entry.link}>Saved link</LifeWorkspaceLink>}
        <Link className="v8-control v8-action-button" to={`/calendar?view=day&date=${dayKey(new Date(entry.startsAt), zone)}&edit=${entry.id}`}>Open calendar entry</Link>
      </li>)}</ul>}
      {entries.hasNextPage && <button type="button" className="v8-control v8-action-button" disabled={offline || entries.isFetchingNextPage}
        onClick={() => void entries.fetchNextPage()}>Load more calendar details</button>}
    </>}
  </section>;
}
