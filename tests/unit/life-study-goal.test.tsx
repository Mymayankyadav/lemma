import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {readLifeWeeklyGoal} from '../../src/data/life/weeklyGoal';
import {emptyGoalApi, type GoalRecord} from '../../src/data/study-goals/contract';
import {setGoalApiForTests} from '../../src/data/study-goals';
import {emptyStudyApi, type StudyEntryRecord} from '../../src/data/study/contract';
import {setStudyApiForTests} from '../../src/data/study';
import {LifeWeekChart, lifeChartExtremes} from '../../src/features/life/WeekChart';
import {briefRules} from '../../src/features/life/brief/rules';
const goal: GoalRecord = {id: 'weekly', period: 'week', startDate: '2026-12-07', endDate: '2026-12-13', timeZone: 'UTC',
  targetMinutes: 360, subjectId: null, projectId: null, archivedAt: null, version: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z'};
function entry(id: string, start: string, end: string): StudyEntryRecord {
  return {id, intent: 'Study', source: 'manual', status: 'saved', reflection: null, rating: null, version: 1,
    createdAt: start, updatedAt: end, savedAt: end, intervals: [{id: id + '-focus', kind: 'focus', start, end}]};
}
let listGoals: ReturnType<typeof vi.fn>;
let listStudyEntries: ReturnType<typeof vi.fn>;
beforeEach(() => {
  history.replaceState(null, '', '/?demo=1');
  listGoals = vi.fn().mockResolvedValue({items: [goal], total: 1, nextCursor: null});
  listStudyEntries = vi.fn().mockResolvedValue([]);
  setGoalApiForTests({...emptyGoalApi('demo'), listGoals});
  setStudyApiForTests({...emptyStudyApi('demo'), listStudyEntries});
});
afterEach(() => {setGoalApiForTests(null); setStudyApiForTests(null); sessionStorage.clear(); history.replaceState(null, '', '/');});

describe('Life weekly study goals', () => {
  it('keeps the rolling report total separate from the saved weekly goal window', async () => {
    const now = new Date('2026-12-08T08:00:00Z');
    const entries = [entry('earlier', '2026-12-03T04:00:00Z', '2026-12-03T06:00:00Z'),
      entry('monday', '2026-12-07T05:00:00Z', '2026-12-07T05:30:00Z'), entry('tuesday', '2026-12-08T05:00:00Z', '2026-12-08T05:30:00Z')];
    listStudyEntries.mockResolvedValue(entries);
    const result = await readLifeWeeklyGoal(now);
    const report = briefRules({period: 'weekly', now, zone: 'UTC', due: 0, entries, daily: [], blocks: [], rows: []});
    expect(report.logged).toBe(180);
    expect(result?.loggedMinutes).toBe(60);
    expect(Math.round(result!.loggedMinutes / result!.goal.targetMinutes * 100)).toBe(17);
    expect(listStudyEntries).toHaveBeenCalledWith({start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z'});
    expect(result?.paceMinutes).toBeCloseTo(360 / 7);
  });

  it('paginates scoped/archived/inactive goals and uses the goal’s own zone when the report is in another zone', async () => {
    const active = {...goal, timeZone: 'America/New_York', startDate: '2026-12-06', endDate: '2026-12-12', targetMinutes: 210};
    listGoals.mockResolvedValueOnce({items: [{...goal, subjectId: 'scoped'}, {...goal, archivedAt: '2026-12-01'},
      {...goal, period: 'month'}, {...goal, startDate: '2027-01-01', endDate: '2027-01-07'}], nextCursor: 'next', total: 5})
      .mockResolvedValueOnce({items: [active], total: 5, nextCursor: null});
    listStudyEntries.mockResolvedValue([entry('sunday', '2026-12-06T15:00:00Z', '2026-12-06T16:00:00Z'),
      entry('monday', '2026-12-07T15:00:00Z', '2026-12-07T15:45:00Z')]);
    const result = await readLifeWeeklyGoal(new Date('2026-12-13T03:00:00Z'));
    expect(result?.loggedMinutes).toBe(105);
    expect(result?.window).toEqual({start: '2026-12-06T05:00:00.000Z', end: '2026-12-13T05:00:00.000Z'});
    expect(listGoals).toHaveBeenLastCalledWith({subjectId: null, projectId: null, limit: 50, cursor: 'next'});
  });

  it('divides daily pace by civil days across a 169-hour week and reports an explicit zero', async () => {
    listGoals.mockResolvedValue({items: [{...goal, timeZone: 'America/New_York', startDate: '2026-11-01', endDate: '2026-11-07', targetMinutes: 420}], nextCursor: null, total: 1});
    const result = await readLifeWeeklyGoal(new Date('2026-11-03T15:00:00Z'));
    expect(result?.paceMinutes).toBe(60);
    expect(result?.loggedMinutes).toBe(0);
    expect(result?.window).toEqual({start: '2026-11-01T04:00:00.000Z', end: '2026-11-08T05:00:00.000Z'});
  });

  it('does not invent a target or fetch goal study when no active weekly goal exists', async () => {
    listGoals.mockResolvedValue({items: [], total: 0, nextCursor: null});
    expect(await readLifeWeeklyGoal(new Date('2026-12-08T08:00:00Z'))).toBeNull();
    expect(listStudyEntries).not.toHaveBeenCalled();
  });

  it('marks measured zero and ties, skips missing days and includes the goal in chart scale', () => {
    const days = [null, 0, 90, 90].map((minutes, index) => ({day: '2026-12-0' + (index + 5), minutes}));
    expect(lifeChartExtremes(days)).toEqual({low: 0, high: 90});
    const html = renderToStaticMarkup(<LifeWeekChart label="Study" days={days} goal={{minutes: 180, label: 'Goal pace',
      window: {start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z'}}}/>);
    expect((html.match(/data-extreme="Highest"/g) ?? [])).toHaveLength(2);
    expect((html.match(/data-extreme="Lowest"/g) ?? [])).toHaveLength(1);
    expect(html).toContain('<small>High</small>');
    expect(html).toContain('<small>Low</small>');
    expect((html.match(/class="life-week-chart-goal"/g) ?? [])).toHaveLength(2);
    expect(html).toContain('block-size:50%');
    expect(html).toContain('aria-label="No data"');
    expect(lifeChartExtremes([{day: '2026-12-08', minutes: 0}])).toBeNull();
  });
});
