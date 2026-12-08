import {goalSavedMinutes, goalWindow} from '../../features/progress-v6/goal-model';
import {getGoalApi, type GoalRecord} from '../study-goals';
import {getStudyApi, type StudyRange} from '../study';
import {getMode, getDemoProfile} from '../mode';
import {lifeAccountGuard} from './lifeCommands';

export type LifeStudyGoal = {goal: GoalRecord; window: StudyRange; loggedMinutes: number; paceMinutes: number};

export async function readLifeWeeklyGoal(now = new Date()): Promise<LifeStudyGoal | null> {
  const mode = getMode(), profile = getDemoProfile(), verifyLive = lifeAccountGuard();
  const verify = () => {
    if (getMode() !== mode || (mode === 'demo' && getDemoProfile() !== profile)) throw new Error('The current account changed.');
    if (mode === 'live') verifyLive();
  };
  const stamp = now.toISOString();
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    verify();
    const page = await getGoalApi().listGoals({subjectId: null, projectId: null, limit: 50, cursor});
    verify();
    for (const goal of page.items) {
      if (goal.archivedAt || goal.period !== 'week' || goal.subjectId || goal.projectId) continue;
      const window = goalWindow(goal);
      if (window.start > stamp || window.end <= stamp) continue;
      const entries = await getStudyApi().listStudyEntries(window);
      verify();
      const days = (Date.parse(goal.endDate + 'T00:00:00Z') - Date.parse(goal.startDate + 'T00:00:00Z')) / 86_400_000 + 1;
      return {goal, window, loggedMinutes: goalSavedMinutes(entries, goal, stamp), paceMinutes: goal.targetMinutes / days};
    }
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error('Study goals could not be loaded.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return null;
}
