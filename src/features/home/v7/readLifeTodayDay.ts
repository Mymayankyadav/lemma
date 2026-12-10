import {getApi} from '../../../data';
import {LemmaError} from '../../../data/api';
import {authGeneration, authOwner, authSignedOut} from '../../../data/authBoundary';
import {ownerZone} from '../../../lib/format';
import {dayBounds,loggedMinutes} from '../../../lib/effort';
import {liveClient} from '../../../data/live/client';
import {normalizeMoneyTodayCard} from '../../../data/money/api';
import {mapTopic} from '../../../data/practice-topics/live';
import {mapBlock, mapStudy} from '../../../data/study/live';
import {mapTask} from '../../../data/tasks/live';
import type {HomeSummary} from '../../../data/types';
import {isFlagOn} from '../../../flags';
import {isOverdue} from '../../tasks/v7/tasksModel';
import type {CheckpointSources} from './scheduledCheckpoint';
import {adaptTodayNeedsYou, withTodayNeedsYou} from './todayNeedsYouRequest';

type Row = Record<string, unknown>;
type WireSnapshot = {
  day: string; zone: string; blocks: Row[]; entries: Row[]; tasks: Row[]; topics: Row[];
  active: Row | null; closed: boolean; lateDeadlines: number; subjects: {id: string; name: string}[];
  planReleased: boolean; reviewOpen: boolean; reviewProjects: string[]; weekdaysConfigured: boolean; checkpointSources: CheckpointSources;
};

function adaptDay(data: WireSnapshot, now: Date) {
  const {day, zone, subjects, planReleased, reviewOpen, reviewProjects, weekdaysConfigured, checkpointSources} = data;
  const tasks = data.tasks.map(mapTask), topics = data.topics.map(mapTopic), entries = data.entries.map(mapStudy);
  const range = dayBounds(day, ownerZone({timeZone:zone}));
  const saved = entries.filter(item => item.status === 'saved').map(item => ({
    id: item.id, status: 'saved' as const, subjectId: item.subjectId, excludedIntervals: item.excludedIntervals,
    intervals: item.intervals.flatMap(interval => interval.end === null ? [] :
      [{start: interval.start, end: interval.end, kind: interval.kind}]),
  }));
  return {
    day, zone, subjects, planReleased, reviewOpen, reviewProjects, weekdaysConfigured, checkpointSources,
    blocks: data.blocks.map(mapBlock), entries, active: data.active ? mapStudy(data.active) : null,
    tasks, topics, closed: data.closed === true, answered: 0,
    logged: Math.max(0,loggedMinutes(saved,range,zone,now.toISOString()).minutes),
    overdue: Number(data.lateDeadlines) + tasks.filter(task => isOverdue(task, now, zone)).length +
      topics.filter(topic => topic.nextDueDate !== null && topic.nextDueDate < day).length,
  };
}

export type LifeTodayWorkspace = ReturnType<typeof adaptDay>;

export function adaptLifeWorkspaceHome(data: unknown, includeMoney: boolean): HomeSummary {
  if (!data || typeof data !== 'object' || !Array.isArray((data as HomeSummary).projects)) {
    throw new Error('Today’s workspace could not be loaded.');
  }
  const {todayWorkspace, ...home} = data as Omit<HomeSummary, 'todayWorkspace'> & {todayWorkspace: WireSnapshot | null};
  return adaptTodayNeedsYou({...home, money: includeMoney ? normalizeMoneyTodayCard(home.money) : undefined,
    todayWorkspace: todayWorkspace ? adaptDay(todayWorkspace, new Date()) : null});
}

export async function readLifeWorkspaceHome(): Promise<HomeSummary> {
  const owner = authOwner(), generation = authGeneration();
  const args = {p_include_money: isFlagOn('money'), p_include_exam: isFlagOn('examMode')};
  const {data, error} = await withTodayNeedsYou(liveClient().rpc('life_workspace_home', args));
  if (authSignedOut() || authOwner() !== owner || authGeneration() !== generation) {
    throw new LemmaError('auth', 'Reopen Today for this account.');
  }
  if ((error && ['PGRST202','42883'].includes(error.code)) || (!error && Array.isArray(data))) {
    return {...await getApi().getHome(), todayWorkspace: null};
  }
  if (error) throw new Error('Today’s workspace could not be loaded.');
  return adaptLifeWorkspaceHome(data, args.p_include_money);
}
