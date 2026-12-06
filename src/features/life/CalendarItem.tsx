import {lazy, Suspense, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useCalendarIdentity, useCalendarRangeCache} from '../../data/study/calendarRange';
import {ownerZone} from '../../lib/format';
import {useSettings} from '../../data/hooks';
import type {ActivityItem} from '../../data/life/feed';
import {Button} from '../../ui/v7/components';
import {Sheet} from '../../ui/v7/Sheet';
import {dayKey} from '../calendar/model';
import {instantInZone} from '../calendar/block-sheet/blockTime';
import {calendarBlockDraft} from '../calendar/block-sheet/blockDraft';

const BlockSheet = lazy(() => import('../calendar/block-sheet/BlockSheet'));
type EventItem = Pick<ActivityItem, 'title' | 'kind' | 'occurred_at' | 'schedule_precision' | 'schedule_date'>;

function CalendarEditor({item, onClose}: {item: EventItem; onClose: () => void}) {
  const settings = useSettings();
  const zone = ownerZone(settings.data);
  const [chosen, setChosen] = useState<string | null>(null);
  const [wallTime, setWallTime] = useState('');
  const [error, setError] = useState('');
  const validDate = Number.isFinite(Date.parse(item.occurred_at));
  const exact = validDate && (!item.schedule_precision || item.schedule_precision === 'exact') ? item.occurred_at : null;
  const start = exact ?? chosen;
  const cache = useCalendarRangeCache(useCalendarIdentity());
  const queries = useQueryClient();
  if (!start) {
    return <Sheet open onClose={onClose} title="Choose date and time">
      <div className="life-data-panel">
        <p>{item.title}</p>
        {item.schedule_precision === 'date' && validDate &&
          <p>Date found · {item.schedule_date ?? dayKey(new Date(item.occurred_at), zone)}</p>}
        <form onSubmit={event => {
          event.preventDefault();
          const instant = instantInZone(wallTime, zone);
          if (instant) setChosen(instant);
          else setError('Choose a valid date and time.');
        }}>
          <label htmlFor="life-calendar-time">Date and time</label>
          <input id="life-calendar-time" className="v7-input" type="datetime-local" value={wallTime} required
            onChange={event => {setWallTime(event.target.value); setError('');}}/>
          {error && <p role="alert">{error}</p>}
          <Button type="submit">Review calendar block</Button>
        </form>
      </div>
    </Sheet>;
  }
  const date = dayKey(new Date(start), zone);
  const title = item.title.slice(0, 200);
  return <Suspense fallback={<p role="status">Opening calendar…</p>}>
    <BlockSheet v7 block={null} date={date} zone={zone} draft={calendarBlockDraft({
      kind: 'busy', title, startsAt: start, minutes: item.kind === 'deadline' ? 15 : 60,
      zone, projectId: null, taskId: null,
    })} onClose={onClose} onRefresh={() => {void cache.refresh(); void queries.invalidateQueries({queryKey: ['home']});}}/>
  </Suspense>;
}

export function AddLifeCalendarItem({item}: {item: EventItem}) {
  const [editing, setEditing] = useState(false);
  return <>
    <Button variant="secondary" aria-label={`Add ${item.title} to calendar`} onClick={() => setEditing(true)}>Add</Button>
    {editing && <CalendarEditor item={item} onClose={() => setEditing(false)}/>}
  </>;
}
