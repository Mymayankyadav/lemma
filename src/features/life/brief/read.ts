import {lineOn} from '../../../ui/line/flag';
import {shiftDay} from '../../calendar/model';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {useHome, useSettings} from '../../../data/hooks';
import {readDailyLife} from '../../../data/life/daily';
import {activityWindow, exampleActivity, type ActivityItem} from '../../../data/life/feed';
import {demoRowVisible} from '../../../data/life/rowActions';
import {getMode} from '../../../data/mode';
import {getStudyApi} from '../../../data/study';
import {ownerZone} from '../../../lib/format';
import {waitForLifeSnoozeCheck} from '../LifeQueries';
import {briefDates, briefRules, type BriefPeriod} from './rules';

async function activity(demo: boolean, start: string, end: string, firstDay: string, endDay: string, triage: boolean): Promise<ActivityItem[]> {
  if (demo) {
    const rows = exampleActivity();
    const now = new Date();
    return triage ? rows.filter(row => demoRowVisible({kind: 'activity', id: row.id}, now)) : rows;
  }
  const db = (await import('../../../data/live/client')).liveClient();
  const items: ActivityItem[] = [];
  for (let offset = 0; ; offset += 100) {
    let query = db.from(triage ? 'life_activity_triage_v' : 'life_activity_index_v')
      .select('id,kind,title,summary,occurred_at,schedule_precision,schedule_date,source_kind,source_label')
      .in('kind', ['delivery','order','seminar','deadline']);
    if (!triage) query = query.eq('dismissed', false);
    const {data, error} = await query
      .or(activityWindow(start, end, firstDay, endDay)).order('occurred_at').order('id')
      .range(offset, offset + 99);
    if (error) throw new Error('Life activity could not be loaded.');
    const page: ActivityItem[] = (data ?? []).map(row => ({
      id: row.id, kind: row.kind, title: row.title, summary: row.summary, occurred_at: row.occurred_at,
      source: row.source_label ? {label: row.source_label, kind: row.source_kind} : null,
      schedule_precision: row.schedule_precision, schedule_date: row.schedule_date,
    }));
    items.push(...page);
    if (page.length < 100) return items;
  }
}

export function useLifeBrief(period: BriefPeriod, triage = false, enabled = true) {
  const client = useQueryClient();
  const settings = useSettings();
  const home = useHome();
  const demo = getMode() === 'demo';
  const zone = ownerZone(settings.data);
  const now = new Date();
  const {today, first, studyFirst, studyDays, range, studyRange, activityEnd, activityEndDay} = briefDates(now, zone, period);
  const result = useQuery({
    queryKey: [triage ? 'life-brief-v8' : 'life-brief', demo, authOwner(), authGeneration(), period, today, zone],
    enabled: enabled && (demo || settings.isSuccess),
    queryFn: async () => {
      const study = getStudyApi();
      const readActivity = () => activity(demo, range.start, activityEnd, first, activityEndDay, triage);
      const [entries, blocks, rows, daily, earlier] = await Promise.all([
        study.listStudyEntries(studyRange), study.listCalendarBlocks(range),
        triage ? waitForLifeSnoozeCheck(client, demo).then(readActivity) : readActivity(),
        readDailyLife(demo, studyFirst, studyDays),
        lineOn() && period === 'morning' ? readDailyLife(demo, shiftDay(studyFirst, -1), 1).catch(() => []) : [],
      ]);
      return {period, zone, entries, blocks, rows,
        daily: [...earlier, ...(demo && period === 'morning' ? daily.map(row => row.day === today ? {...row, screen: null} : row) : daily)]};
    },
  });
  return {
    brief: result.data && home.data ? briefRules({...result.data, now, due: home.data.due}) : null,
    failed: result.isError || home.isError || settings.isError,
    zone,
    reload: () => {
      if (home.isError) void home.refetch();
      if (settings.isError) void settings.refetch();
      else void result.refetch();
    },
  };
}
