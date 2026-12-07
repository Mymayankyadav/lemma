import {liveClient} from '../live/client';
import {dayKey, shiftDay} from '../../features/calendar/model';

export const LIFE_PAGE_SIZE = 30;

type Source = {label: string; kind: string};
export type ActivityKind = 'notification' | 'mail' | 'order' | 'delivery' | 'seminar' | 'deadline' | 'web' | 'note';
export type ActivityGroup = 'deliveries' | 'week';
export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  title: string;
  summary: string;
  occurred_at: string;
  source: Source | null;
  schedule_precision?: 'exact' | 'date' | 'unknown' | null;
  schedule_date?: string | null;
};
export const exampleBrokenRecipes = [{
  id: 'reading-list-recipe',
  title: 'Reading list recipe broke',
  summary: 'The source page changed.',
}] as const;
export type MailMessage = {
  id: string;
  subject: string;
  snippet: string;
  sender?: string|null;
  important?: boolean;
  received_at: string;
  source: Source | null;
  activity: Pick<ActivityItem, 'id' | 'title' | 'kind' | 'occurred_at' | 'summary' | 'schedule_precision' | 'schedule_date'> | null;
};
export type MailFilter = 'Important' | 'All' | 'IMSc' | 'Gmail';

export function isCalendarItem(item: Pick<ActivityItem, 'kind'>) {
  return item.kind === 'seminar' || item.kind === 'deadline';
}

export function daysFrom(now: Date, days: number) {
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}

export function exampleActivity(now = new Date()): ActivityItem[] {
  const source = (label: string, kind: string) => ({label, kind});
  return [
    {id: 'seminar', kind: 'seminar', title: 'Algebraic topology seminar', summary: 'Room 327', occurred_at: daysFrom(now, 1), source: source('IMSc', 'manual')},
    {id: 'deadline', kind: 'deadline', title: 'Problem set 6', summary: 'Submission deadline', occurred_at: daysFrom(now, 2), source: source('Gmail', 'gmail')},
    {id: 'delivery', kind: 'delivery', title: 'Notebook delivery', summary: 'On the way', occurred_at: daysFrom(now, 0), source: source('Order notifications', 'notification')},
    {id: 'github', kind: 'web', title: 'Review requested on Lemma', summary: 'Pull request activity', occurred_at: daysFrom(now, -1), source: source('GitHub', 'github')},
  ];
}

export function acceptMailFilter(row: MailMessage, filter: MailFilter) {
  if (filter === 'Important') return !!row.important || (row.activity !== null && row.activity.kind !== 'mail');
  if (filter === 'Gmail') return row.source?.kind === 'gmail';
  if (filter === 'IMSc') return row.source?.label.toLowerCase() === 'imsc';
  return true;
}

export function activityWindow(start: string, end: string, firstDay: string, endDay: string, inclusiveEnd = false) {
  const upper = inclusiveEnd ? 'lte' : 'lt';
  return `and(schedule_date.is.null,occurred_at.gte.${start},occurred_at.${upper}.${end}),` +
    `and(schedule_date.gte.${firstDay},schedule_date.${upper}.${endDay})`;
}
const activityColumns = 'id,kind,title,summary,occurred_at,source_label,source_kind,schedule_precision,schedule_date';

export async function listActivity(demo: boolean, group: ActivityGroup, offset: number, zone = 'UTC'): Promise<ActivityItem[]> {
  const now = new Date();
  if (demo) return exampleActivity(now)
    .filter(row => (row.kind === 'order' || row.kind === 'delivery') === (group === 'deliveries'))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .slice(offset, offset + LIFE_PAGE_SIZE + 1);
  const today = dayKey(now, zone);
  let query = liveClient().from('life_activity_index_v').select(activityColumns)
    .eq('dismissed', false).or(activityWindow(daysFrom(now, -7), daysFrom(now, 7), shiftDay(today, -7), shiftDay(today, 7), true));
  query = group === 'deliveries' ? query.in('kind', ['order', 'delivery']) : query.not('kind', 'in', '(order,delivery)');
  const {data, error} = await query.order('occurred_at', {ascending: false}).order('id').range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Life activity could not be loaded.');
  return (data ?? []).map(row => ({
    id: row.id, kind: row.kind, title: row.title, summary: row.summary, occurred_at: row.occurred_at,
    schedule_precision: row.schedule_precision, schedule_date: row.schedule_date,
    source: row.source_label ? {label: row.source_label, kind: row.source_kind} : null,
  }));
}

export async function listMail(demo: boolean, filter: MailFilter, offset: number): Promise<MailMessage[]> {
  if (demo) {
    const now = new Date();
    const rows = exampleActivity(now).filter(row => row.source?.kind !== 'github').map(activity => ({
      id: activity.id, subject: activity.title, snippet: activity.summary, source: activity.source,
      activity, received_at: daysFrom(now, -1),
    }));
    return rows.filter(row => acceptMailFilter(row, filter)).slice(offset, offset + LIFE_PAGE_SIZE + 1);
  }
  let query = liveClient().from('life_mail_index_v').select(
    'id,subject,snippet,sender,important,received_at,source_label,source_kind,activity_id,activity_title,activity_kind,activity_at,activity_summary,schedule_precision,schedule_date',
  );
  if (filter === 'Important') query = query.or('important.eq.true,activity_kind.neq.mail');
  if (filter === 'Gmail') query = query.eq('source_kind', 'gmail');
  if (filter === 'IMSc') query = query.ilike('source_label', 'imsc');
  const {data, error} = await query.order('received_at', {ascending: false}).order('id').range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Mail could not be loaded.');
  return (data ?? []).map(row => ({
    id: row.id, subject: row.subject, snippet: row.snippet, sender: row.sender, important: row.important,
    received_at: row.received_at,
    source: row.source_label ? {label: row.source_label, kind: row.source_kind} : null,
    activity: row.activity_id ? {id: row.activity_id, title: row.activity_title, kind: row.activity_kind,
      occurred_at: row.activity_at, summary: row.activity_summary, schedule_precision: row.schedule_precision, schedule_date: row.schedule_date} : null,
  }));
}

export type LifeProposal = {id: string; title: string; kind: string};
export async function listNeedsReview(demo: boolean): Promise<LifeProposal[]> {
  if (demo) return [];
  // The two Activity groups need independent limits: a busy memory queue must
  // not make a pending collection look absent (or hide Needs you in reverse).
  const pages = await Promise.all([true, false].map(collections => {
    let query = liveClient().from('life_proposals').select('id,title,kind').eq('status', 'pending');
    query = collections ? query.eq('kind', 'collection') : query.neq('kind', 'collection');
    return query.order('created_at', {ascending: false}).order('id').limit(10);
  }));
  if (pages.some(page => page.error)) throw new Error('Items waiting for review could not be loaded.');
  return pages.flatMap(page => page.data ?? []);
}
