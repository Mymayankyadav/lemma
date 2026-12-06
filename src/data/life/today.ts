import {exampleActivity} from './feed';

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
export type LifeTodaySummary = {rows: LifeTodayRow[]};

export function exampleLifeToday(): LifeTodaySummary {
  const events = exampleActivity();
  const rows: LifeTodayRow[] = [];
  for (const kind of ['delivery', 'seminar'] as const) {
    const event = events.find(row => row.kind === kind);
    if (event) rows.push({id: event.id, kind, title: event.title, detail: event.summary, at: event.occurred_at, minutes: null});
  }
  rows.push({id: 'mail', kind: 'mail', title: 'Library reservation ready', detail: '', at: null, minutes: null});
  rows.push({id: 'sleep', kind: 'sleep', title: 'Last night’s sleep', detail: '', at: null, minutes: 455});
  return {rows};
}
