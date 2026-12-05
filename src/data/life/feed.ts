import {liveClient} from '../live/client';

export const LIFE_PAGE_SIZE = 30;

type Source = {label: string; kind: string};
export type ActivityKind = 'notification' | 'mail' | 'order' | 'delivery' | 'seminar' | 'deadline' | 'web' | 'note';
export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  title: string;
  summary: string;
  occurred_at: string;
  source: Source | null;
};
export type MailMessage = {
  id: string;
  subject: string;
  snippet: string;
  received_at: string;
  source: Source | null;
  activity: Pick<ActivityItem, 'id' | 'title' | 'kind' | 'occurred_at' | 'summary'>;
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
  if (filter === 'Important') return row.activity.kind !== 'mail';
  if (filter === 'Gmail') return row.source?.kind === 'gmail';
  if (filter === 'IMSc') return row.source?.label.toLowerCase() === 'imsc';
  return true;
}

const activityColumns = 'id,kind,title,summary,occurred_at,source:life_sources(label,kind)';

export async function listActivity(demo: boolean, offset: number): Promise<ActivityItem[]> {
  const now = new Date();
  if (demo) return exampleActivity(now).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .slice(offset, offset + LIFE_PAGE_SIZE + 1);
  const {data, error} = await liveClient().from('life_activity_items').select(activityColumns)
    .eq('dismissed', false).gte('occurred_at', daysFrom(now, -7)).lte('occurred_at', daysFrom(now, 7))
    .order('occurred_at', {ascending: false}).order('id').range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Life activity could not be loaded.');
  return (data ?? []) as unknown as ActivityItem[];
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
  const source = filter === 'Gmail' || filter === 'IMSc' ? 'life_sources!inner' : 'life_sources';
  let query = liveClient().from('life_mail_messages').select(
    `id,subject,snippet,received_at,source:${source}(label,kind),activity:life_activity_items!inner(id,title,kind,occurred_at,summary)`,
  );
  if (filter === 'Important') query = query.neq('activity.kind', 'mail');
  if (filter === 'Gmail') query = query.eq('source.kind', 'gmail');
  if (filter === 'IMSc') query = query.ilike('source.label', 'imsc');
  const {data, error} = await query.order('received_at', {ascending: false}).order('id')
    .range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Mail could not be loaded.');
  return (data ?? []) as unknown as MailMessage[];
}

export type LifeProposal = {id: string; title: string; kind: string};
export async function listNeedsReview(demo: boolean): Promise<LifeProposal[]> {
  if (demo) return [];
  const {data, error} = await liveClient().from('life_proposals').select('id,title,kind')
    .eq('status', 'pending').order('created_at', {ascending: false}).order('id').limit(10);
  if (error) throw new Error('Items waiting for review could not be loaded.');
  return data;
}
