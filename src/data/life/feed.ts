import {liveClient} from '../live/client';
import {dayKey, shiftDay} from '../../features/calendar/model';
import {getDemoProfile} from '../mode';
import {demoMailWasRead} from './mailRead';
import {demoRowVisible} from './rowActions';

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
  external_url?: string | null;
  snoozed_until?: string | null;
  expires_at?: string | null;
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
  unread?: boolean;
  mail_kind?: ActivityKind;
  received_at: string;
  source: Source | null;
  external_url?: string | null;
  snoozed_until?: string | null;
  expires_at?: string | null;
  activity: Pick<ActivityItem, 'id' | 'title' | 'kind' | 'occurred_at' | 'summary' | 'schedule_precision' | 'schedule_date' | 'external_url'> | null;
};
export type MailRuleKind = 'deadline' | 'delivery' | 'seminar' | 'order';
export const mailRuleKinds = ['deadline', 'delivery', 'seminar', 'order'] as const;
export function mailRuleKind(row: MailMessage): MailRuleKind | undefined {
  const kind = row.mail_kind ?? row.activity?.kind;
  return mailRuleKinds.find(tag => tag === kind);
}

export type MailFilter = 'Important' | 'All' | 'IMSc' | 'Gmail' | 'Deadlines' | 'Deliveries' | 'Seminars' | 'Unread';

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

function triageActivity(now: Date): ActivityItem[] {
  if (getDemoProfile() === 'first-use') return [];
  const today = dayKey(now, 'UTC'), seminar = shiftDay(today, 1), deadline = shiftDay(today, 3), delivery = shiftDay(today, 1);
  return exampleActivity(now).map(row => {
    if (row.id === 'seminar') return {...row, occurred_at: seminar + 'T14:00:00Z', schedule_precision: 'exact',
      summary: 'Room 327', external_url: 'https://seminars.lemma.test/reading-list'};
    if (row.id === 'deadline') return {...row, summary: 'Submission deadline · Course: Real Analysis',
      schedule_precision: 'date', schedule_date: deadline, external_url: 'https://coursework.lemma.test/problem-set-6'};
    if (row.id === 'delivery') return {...row, summary: 'On the way · Delivery to the mailroom',
      schedule_precision: 'date', schedule_date: delivery, external_url: 'https://parcels.lemma.test/tracking'};
    return row;
  });
}

export function acceptMailFilter(row: MailMessage, filter: MailFilter) {
  if (filter === 'Important') return !!row.important || (row.activity !== null && row.activity.kind !== 'mail');
  if (filter === 'Gmail') return row.source?.kind === 'gmail';
  if (filter === 'IMSc') return row.source?.label.toLowerCase() === 'imsc';
  if (filter === 'Deadlines') return row.activity?.kind === 'deadline';
  if (filter === 'Deliveries') return (row.mail_kind ?? row.activity?.kind) === 'order' || (row.mail_kind ?? row.activity?.kind) === 'delivery';
  if (filter === 'Seminars') return row.activity?.kind === 'seminar';
  if (filter === 'Unread') return row.unread === true;
  return true;
}

export function activityWindow(start: string, end: string, firstDay: string, endDay: string, inclusiveEnd = false) {
  const upper = inclusiveEnd ? 'lte' : 'lt';
  return `and(schedule_date.is.null,occurred_at.gte.${start},occurred_at.${upper}.${end}),` +
    `and(schedule_date.gte.${firstDay},schedule_date.${upper}.${endDay})`;
}
const activityColumns = 'id,kind,title,summary,occurred_at,source_label,source_kind,schedule_precision,schedule_date';
const mailColumns =
  'id,subject,snippet,sender,important,received_at,source_label,source_kind,activity_id,activity_title,activity_kind,activity_at,activity_summary,schedule_precision,schedule_date';
const triageColumns = ',external_url,snoozed_until,expires_at';
const activityTriageColumns = `${activityColumns}${triageColumns}` as const;
const mailTriageColumns = `${mailColumns}${triageColumns},mail_kind,unread` as const;

type TriageFields = Pick<ActivityItem, 'external_url' | 'snoozed_until' | 'expires_at'>;
type SourceFields = {source_label?: string | null; source_kind: string};
type ActivityRecord = Omit<ActivityItem, 'source'> & SourceFields;
type MailRecord = Omit<MailMessage, 'source' | 'activity'> & SourceFields & {
  activity_id: string | null;
  activity_title: string;
  activity_kind: ActivityKind;
  activity_at: string;
  activity_summary: string;
  schedule_precision: ActivityItem['schedule_precision'];
  schedule_date: ActivityItem['schedule_date'];
};

function sourceOf(row: SourceFields): Source | null {
  return row.source_label ? {label: row.source_label, kind: row.source_kind} : null;
}

function triageFields(row: TriageFields, enabled: boolean): TriageFields {
  return enabled ? {external_url: row.external_url, snoozed_until: row.snoozed_until, expires_at: row.expires_at} : {};
}

function mapMail(row: MailRecord, triage: boolean): MailMessage {
  return {
    id: row.id, subject: row.subject, snippet: row.snippet, sender: row.sender, important: row.important,
    received_at: row.received_at, source: sourceOf(row), ...triageFields(row, triage),
    ...(triage && {mail_kind: row.mail_kind ?? row.activity_kind ?? 'mail', unread: row.unread === true}),
    activity: row.activity_id ? {id: row.activity_id, title: row.activity_title, kind: row.activity_kind,
      occurred_at: row.activity_at, summary: row.activity_summary, schedule_precision: row.schedule_precision, schedule_date: row.schedule_date} : null,
  };
}

export async function listActivity(demo: boolean, group: ActivityGroup, offset: number, zone = 'UTC', triage = false): Promise<ActivityItem[]> {
  const now = new Date();
  if (demo) return (triage ? triageActivity(now) : exampleActivity(now))
    .filter(row => (row.kind === 'order' || row.kind === 'delivery') === (group === 'deliveries'))
    .filter(row => !triage || demoRowVisible({kind: 'activity', id: row.id}, now))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .slice(offset, offset + LIFE_PAGE_SIZE + 1);
  const today = dayKey(now, zone);
  const window = activityWindow(daysFrom(now, -7), daysFrom(now, 7), shiftDay(today, -7), shiftDay(today, 7), true);
  const db = liveClient();
  let query = triage ? db.from('life_activity_triage_v').select(activityTriageColumns) :
    db.from('life_activity_index_v').select(activityColumns);
  query = triage ? query.or(window + ',snoozed_until.not.is.null').order('snoozed_until', {ascending: false, nullsFirst: false}) :
    query.eq('dismissed', false).or(window);
  query = group === 'deliveries' ? query.in('kind', ['order', 'delivery']) : query.not('kind', 'in', '(order,delivery)');
  const {data, error} = await query.order('occurred_at', {ascending: false}).order('id').range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Life activity could not be loaded.');
  return ((data ?? []) as ActivityRecord[]).map(row => ({
    id: row.id, kind: row.kind, title: row.title, summary: row.summary, occurred_at: row.occurred_at,
    schedule_precision: row.schedule_precision, schedule_date: row.schedule_date,
    source: sourceOf(row), ...triageFields(row, triage),
  }));
}

function demoMail(now: Date, triage: boolean): MailMessage[] {
  return (triage ? triageActivity(now) : exampleActivity(now)).filter(row => row.source?.kind !== 'github')
    .filter(row => !triage || demoRowVisible({kind: 'mail', id: row.id}, now))
    .map(activity => ({
      id: activity.id, subject: activity.title, snippet: activity.summary, source: activity.source,
      activity, received_at: daysFrom(now, -1),
      ...(triage && {external_url: activity.external_url, sender: activity.source?.label,
        important: isCalendarItem(activity), unread: !demoMailWasRead(activity.id)}),
    }));
}

export async function listMail(demo: boolean, filter: MailFilter, offset: number, triage = false, search = '', tags: readonly MailRuleKind[] = []): Promise<MailMessage[]> {
  if (filter === 'Unread' && !triage) return [];
  const term = triage ? search.trim().slice(0, 240) : '';
  if (demo) return demoMail(new Date(), triage).filter(row => acceptMailFilter(row, filter))
    .filter(row => !triage || !tags.length || tags.some(tag => tag === mailRuleKind(row)))
    .filter(row => !term || [row.subject, row.snippet, row.sender, row.source?.label].join(' ').toLocaleLowerCase().includes(term.toLocaleLowerCase()))
    .slice(offset, offset + LIFE_PAGE_SIZE + 1);
  const db = liveClient();
  let query = triage ? db.from('life_mail_triage_v').select(mailTriageColumns) :
    db.from('life_mail_index_v').select(mailColumns);
  if (filter === 'Important') query = query.or('important.eq.true,activity_kind.neq.mail');
  if (filter === 'Gmail') query = query.eq('source_kind', 'gmail');
  if (filter === 'IMSc') query = query.ilike('source_label', 'imsc');
  if (filter === 'Deadlines') query = query.eq('activity_kind', 'deadline');
  if (filter === 'Deliveries') query = query.in(triage ? 'mail_kind' : 'activity_kind', ['order', 'delivery']);
  if (filter === 'Seminars') query = query.eq('activity_kind', 'seminar');
  if (filter === 'Unread') query = query.eq('unread', true);
  if (triage && tags.length) query = query.in('mail_kind', [...tags]);
  if (term) query = query.ilike('search_text', '%' + term.replace(/[\\%_]/g, '\\$&') + '%');
  if (triage) query = query.order('snoozed_until', {ascending: false, nullsFirst: false});
  const {data, error} = await query.order('received_at', {ascending: false}).order('id').range(offset, offset + LIFE_PAGE_SIZE);
  if (error) throw new Error('Mail could not be loaded.');
  return ((data ?? []) as MailRecord[]).map(row => mapMail(row, triage));
}

export async function getLifeMail(demo: boolean, id: string): Promise<MailMessage | null> {
  if (demo) return demoMail(new Date(), true).find(row => row.id === id) ?? null;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const {data, error} = await liveClient().from('life_mail_triage_v').select(mailTriageColumns)
    .eq('id', id).maybeSingle();
  if (error) throw new Error('The message could not be loaded.');
  return data ? mapMail(data as MailRecord, true) : null;
}

export type LifeProposal = {id: string; title: string; kind: string};
export type LifeReviewQueue = {items: LifeProposal[]; memoryCount?: number; collectionCount?: number; otherCount?: number};

/** Each kind gets its own window; totals describe the entire pending queue. */
export async function getLifeReviewQueue(): Promise<LifeReviewQueue> {
  const pages = await Promise.all(['memory', 'collection', 'other'].map(kind => {
    let query = liveClient().from('life_proposals').select('id,title,kind', {count: 'exact'}).eq('status', 'pending');
    query = kind === 'other' ? query.not('kind', 'in', '(memory,collection)') : query.eq('kind', kind);
    return query.order('created_at', {ascending: false}).order('id').limit(10);
  }));
  if (pages.some(page => page.error)) throw new Error('Items waiting for review could not be loaded.');
  const totals = pages.map(page => Number.isSafeInteger(page.count) && page.count! >= 0 ? page.count! : undefined);
  return {items: pages.flatMap(page => page.data ?? []), memoryCount: totals[0], collectionCount: totals[1], otherCount: totals[2]};
}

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
