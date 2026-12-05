import {lazy, Suspense, useState} from 'react';
import {useCalendarIdentity, useCalendarRangeCache} from '../../data/study/calendarRange';
import {ownerZone} from '../../lib/format';
import {dayKey} from '../calendar/model';
import {useSettings} from '../../data/hooks';
import type {ActivityItem} from '../../data/life/feed';
import {Button} from '../../ui/v7/components';
import {instantInZone, suggestedBlockStart} from '../calendar/block-sheet/blockTime';
import {calendarBlockDraft} from '../calendar/block-sheet/blockDraft';

const BlockSheet = lazy(() => import('../calendar/block-sheet/BlockSheet'));

type EventItem = Pick<ActivityItem, 'title' | 'kind' | 'occurred_at'>;

function CalendarEditor({item, onClose}: {item: EventItem; onClose: () => void}) {
  const settings = useSettings();
  const zone = ownerZone(settings.data);
  const now = new Date();
  const exact = Date.parse(item.occurred_at) > now.getTime() ? item.occurred_at : null;
  const date = dayKey(exact ? new Date(exact) : now, zone);
  const title = item.title.slice(0, 200);
  const cache = useCalendarRangeCache(useCalendarIdentity());
  const start = exact ?? instantInZone(suggestedBlockStart(date, zone, now), zone) ?? now.toISOString();
  return <Suspense fallback={<p role="status">Opening calendar…</p>}>
    <BlockSheet v7 block={null} date={date} zone={zone} draft={calendarBlockDraft({
      kind: 'busy', title, startsAt: start, minutes: item.kind === 'deadline' ? 15 : 60,
      zone, projectId: null, taskId: null,
    })} onClose={onClose} onRefresh={() => void cache.refresh()}/>
  </Suspense>;
}

export function AddLifeCalendarItem({item}: {item: EventItem}) {
  const [editing, setEditing] = useState(false);
  return <>
    <Button variant="secondary" aria-label={`Add ${item.title} to calendar`} onClick={() => setEditing(true)}>Add</Button>
    {editing && <CalendarEditor item={item} onClose={() => setEditing(false)}/>}
  </>;
}
