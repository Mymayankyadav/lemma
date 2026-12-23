import type {DailyLife} from '../../../data/life/daily';
import {isCalendarItem, type ActivityItem} from '../../../data/life/feed';
import type {CalendarBlockRecord, StudyEntryRecord} from '../../../data/study/contract';
import {formatDuration} from '../../../lib/format';
import {calendarRange, dayKey, savedSlices, shiftDay, visibleBlocks} from '../../calendar/model';

export type BriefPeriod = 'morning' | 'weekly';
type Facts = {
  period: BriefPeriod;
  zone: string;
  now: Date;
  due: number;
  entries: StudyEntryRecord[];
  blocks: CalendarBlockRecord[];
  rows: ActivityItem[];
  daily: DailyLife[];
};

export function briefDates(now: Date, zone: string, period: BriefPeriod) {
  const today = dayKey(now, zone);
  const days = period === 'weekly' ? 7 : 1;
  const first = shiftDay(today, 1 - days);
  const studyFirst = period === 'morning' ? shiftDay(today, -7) : first;
  const studyDays = period === 'morning' ? 8 : days;
  const range = calendarRange(first, zone, days);
  const activityDays = period === 'weekly' ? days : 8;
  const activityEndDay = shiftDay(first, activityDays);
  return {today, first, days, studyFirst, studyDays, range, activityEndDay,
    studyRange: calendarRange(studyFirst, zone, studyDays),
    activityEnd: period === 'weekly' ? range.end : calendarRange(first, zone, activityDays).end};
}

export function briefRules(facts: Facts) {
  const {first, today, studyFirst, studyDays, range, studyRange, activityEnd, activityEndDay} = briefDates(facts.now, facts.zone, facts.period);
  const study = savedSlices(facts.entries, studyRange);
  const metrics = new Map(facts.daily.map(day => [day.day, day]));
  const measured = Array.from({length: studyDays}, (_, offset) => {
    const day = shiftDay(studyFirst, offset);
    const span = calendarRange(day, facts.zone);
    const minutes = study.reduce((sum, slice) => sum + Math.max(0,
      Math.min(Date.parse(slice.end), Date.parse(span.end)) - Math.max(Date.parse(slice.start), Date.parse(span.start))) / 60_000, 0);
    return {day, study: Math.round(minutes), sleep: metrics.get(day)?.sleep ?? null, screen: metrics.get(day)?.screen ?? null};
  });
  const daily = measured.filter(day => day.day >= first);
  const sleep = facts.period === 'morning'
    ? measured.filter(day => day.day < today && day.sleep !== null).slice(-1)
    : daily.filter(day => day.sleep !== null);
  const lastNight = metrics.get(shiftDay(today, -1))?.sleep;
  const before = Array.from({length: 7}, (_, i) => metrics.get(shiftDay(today, -2 - i))?.sleep)
    .filter((minutes): minutes is number => minutes != null && Number.isFinite(minutes)).sort((a, b) => a - b);
  const middle = Math.floor(before.length / 2);
  const usualSleep = facts.period === 'morning' && lastNight != null && before.length >= 5
    ? Math.round((before[middle] + before[before.length - 1 - middle]) / 2) : null;
  const averageSleep = sleep.length ? Math.round(sleep.reduce((total, day) => total + (day.sleep ?? 0), 0) / sleep.length) : null;
  const averageStudyOnSleepDays = sleep.length ? Math.round(sleep.reduce((total, day) => total + day.study, 0) / sleep.length) : null;
  const screenFirst = facts.period === 'morning' ? shiftDay(today, -1) : first;
  const tracked = measured.filter(day => day.day >= screenFirst && day.screen !== null);
  const paired = facts.period === 'morning' ? tracked.slice(-1) : tracked;
  const comparison = paired.length ? {
    days: paired.length, through: paired[paired.length - 1].day,
    screen: paired.reduce((total, day) => total + (day.screen ?? 0), 0),
    study: paired.reduce((total, day) => total + day.study, 0),
  } : null;
  const blocks = visibleBlocks(facts.blocks, range);
  const calendar = facts.period === 'weekly' ? blocks : blocks.filter(block => Date.parse(block.endsAt) > facts.now.getTime());
  const activity = facts.rows.filter(row => {
    if (row.schedule_precision === 'date' && row.schedule_date) return row.schedule_date >= first && row.schedule_date < activityEndDay;
    const at = Date.parse(row.occurred_at);
    return at >= Date.parse(range.start) && at < Date.parse(activityEnd);
  });
  const civilDay = (row: ActivityItem) => row.schedule_date ?? dayKey(new Date(row.occurred_at), facts.zone);
  const listOrder = (a: ActivityItem, b: ActivityItem) => civilDay(a).localeCompare(civilDay(b)) ||
    Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || a.id.localeCompare(b.id);
  const deliveries = activity.filter(row => row.kind === 'delivery' || row.kind === 'order').sort((a, b) => listOrder(b, a));
  const events = activity.filter(isCalendarItem).sort(listOrder);
  const current = facts.now.getTime();
  return {
    period: facts.period, first, today, daily, logged: daily.reduce((sum, day) => sum + day.study, 0),
    due: Math.max(0, facts.due),
    usualSleep, averageSleep, averageStudyOnSleepDays, sleepDays: sleep.length, sleepThrough: sleep.at(-1)?.day ?? null, comparison, calendar, deliveries,
    // Date-only rows already passed the civil-day range check. Their stored time is a placeholder.
    events: facts.period === 'morning' ? events.filter(row => row.schedule_precision === 'unknown' ||
      row.schedule_precision === 'date' || Date.parse(row.occurred_at) >= current) : events,
  };
}

export type Brief = ReturnType<typeof briefRules>;

// Match contracts/v1/life-context.schema.json $defs.Result. Copy aggregates
// only: provider-supplied text and private schedule titles stay in the workspace.
export function lifeContext(brief: Brief) {
  const comparisons = brief.comparison
    ? `${formatDuration(brief.comparison.screen)} screen time and ${formatDuration(brief.comparison.study)} study across ${brief.comparison.days} tracked days through ${brief.comparison.through}`
    : 'Screen time unavailable';
  const sleep = brief.averageSleep === null || brief.averageStudyOnSleepDays === null ? 'Sleep unavailable' :
    brief.period === 'morning' && brief.sleepThrough ?
      `${formatDuration(brief.averageSleep)} sleep and ${formatDuration(brief.averageStudyOnSleepDays)} study on ${brief.sleepThrough}` :
      `${formatDuration(brief.averageSleep)} average sleep and ${formatDuration(brief.averageStudyOnSleepDays)} average study across ${brief.sleepDays} tracked days`;
  return {sections: [
    {section: 'agenda', summary: `${brief.first} through ${brief.today}. ${brief.calendar.length} calendar blocks in this brief.`},
    {section: 'deadlines', summary: `${brief.events.filter(row => row.kind === 'deadline').length} deadlines and ${brief.events.filter(row => row.kind === 'seminar').length} seminars in this brief.`},
    {section: 'goals', summary: `${formatDuration(brief.logged)} logged study. ${brief.due} cards currently due.`},
    {section: 'notes', summary: [
      `${brief.deliveries.length} delivery updates`,
      sleep,
      comparisons,
    ].join('. ') + '.'},
  ]};
}

export function narrativePrompt(brief: Brief) {
  return 'Write a short, factual ' + (brief.period === 'morning' ? 'morning brief' : 'weekly review') +
    ' from the life_context result below. State where coverage is missing and avoid inferring causation.\n\n' +
    JSON.stringify(lifeContext(brief), null, 2);
}
