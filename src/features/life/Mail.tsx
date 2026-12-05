import {useState} from 'react';
import {useInfiniteQuery} from '@tanstack/react-query';
import {CalendarClock, Mail as MailIcon} from 'lucide-react';
import {LIFE_PAGE_SIZE, isCalendarItem, listMail, type MailFilter} from '../../data/life/feed';
import {getMode} from '../../data/mode';
import {Button, Segmented} from '../../ui/v7/components';
import {AddLifeCalendarItem} from './CalendarItem';
import {LifeGate, LifePanel} from './Layout';

const filters: MailFilter[] = ['Important', 'All', 'IMSc', 'Gmail'];

function IndexedMail() {
  const demo = getMode() === 'demo';
  const [filter, setFilter] = useState<MailFilter>('Important');
  const messages = useInfiniteQuery({queryKey: ['life-mail', demo, filter], initialPageParam: 0,
    queryFn: ({pageParam}) => listMail(demo, filter, pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > LIFE_PAGE_SIZE ? offset + LIFE_PAGE_SIZE : undefined});
  const rows = messages.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE));
  return <LifePanel page="mail" label="Mail index">
    <div className="life-controls"><Segmented label="Mail filter" options={filters} value={filter} onChange={value => setFilter(value as MailFilter)}/></div>
    {messages.isPending && <p role="status">Loading mail index…</p>}
    {messages.isError && <p role="alert">Mail could not be loaded. <Button onClick={() => void (messages.isFetchNextPageError
      ? messages.fetchNextPage() : messages.refetch())}>Retry</Button></p>}
    {rows?.length === 0 && <p>No {filter === 'All' ? 'indexed' : filter === 'Important' ? 'important' : filter} mail yet.</p>}
    <ul className="life-data-list">{rows?.map(row => {
      const calendar = row.activity && isCalendarItem(row.activity) ? row.activity : null;
      const Icon = calendar ? CalendarClock : MailIcon;
      return <li key={row.id} className="life-feed-row">
        <span className="life-feed-icon"><Icon size={18} aria-hidden="true"/></span>
        <div><h2>{row.subject}</h2><p>{[row.source?.label, row.sender !== row.source?.label ? row.sender : null, row.snippet].filter(Boolean).join(' · ')}</p></div>
        {calendar && <AddLifeCalendarItem item={calendar}/>}
      </li>;
    })}</ul>
    {messages.hasNextPage && <Button variant="secondary" loading={messages.isFetchingNextPage}
      onClick={() => void messages.fetchNextPage()}>Load more mail</Button>}
    <p>Lemma keeps a mail index with the sender, subject and a short snippet. Full emails stay in Gmail or on your phone.</p>
  </LifePanel>;
}

export default function Mail() {
  return <LifeGate><IndexedMail/></LifeGate>;
}
