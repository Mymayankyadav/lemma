import {getTaskApi,type TaskRecord} from '../../../data/tasks';
import {dayBounds} from '../../../lib/effort';
import {todayActionScope} from '../v7/todayNeedsYouActions';

export async function readFinished(day: string, zone: string) {
  const current = todayActionScope(), tasks: TaskRecord[] = [];
  const completedSince = dayBounds(day, zone).start;
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page = await getTaskApi().listTasks({status:['completed'], completedSince, limit:50, cursor});
    if (!current() || (page.nextCursor && seen.has(page.nextCursor))) throw Error('Reopen Today.');
    tasks.push(...page.items);
    cursor = page.nextCursor;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return tasks;
}
