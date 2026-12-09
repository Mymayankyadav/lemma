import {exampleActivity} from './feed';
import {isFlagOn} from '../../flags';
import {demoDeliveryFollowed} from './todayDelivery';

export type LifeTodayRow = {
  id: string;
  kind: 'delivery' | 'seminar' | 'deadline' | 'mail' | 'sleep';
  title: string;
  detail: string;
  at: string | null;
  minutes: number | null;
  schedule_precision?: 'exact' | 'date' | 'unknown' | null;
  schedule_date?: string | null;
  measured_on?: string | null;
};
export type LifeTodaySummary = {rows: LifeTodayRow[]; followed_delivery?: LifeTodayRow};

export function lifeTodayRows(life: LifeTodaySummary | null | undefined, follow = isFlagOn('v8Look')): LifeTodayRow[] {
  const rows = life?.rows ?? [];
  const followed = life?.followed_delivery;
  return follow && followed ? [followed, ...rows.filter(row => row.kind !== 'delivery' && row.id !== followed.id)] : rows;
}

export function exampleLifeToday(): LifeTodaySummary {
  const now = new Date();
  const events = exampleActivity(now);
  const rows: LifeTodayRow[] = [];
  for (const kind of ['delivery', 'seminar'] as const) {
    const event = events.find(row => row.kind === kind);
    if (event) rows.push({id: event.id, kind, title: event.title, detail: event.summary, at: event.occurred_at, minutes: null});
  }
  rows.push({id: 'mail', kind: 'mail', title: 'Library reservation ready', detail: '', at: null, minutes: null});
  rows.push({id: 'sleep', kind: 'sleep', title: 'Last night’s sleep', detail: '', at: null, minutes: 455});
  const delivery = rows.find(row => row.kind === 'delivery');
  if (isFlagOn('v8Look') && delivery && demoDeliveryFollowed(delivery.id, now)) {
    return {rows: lifeTodayRows({rows, followed_delivery: {...delivery, detail: 'Following delivery'}}, true)};
  }
  return {rows};
}
