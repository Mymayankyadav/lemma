import {liveClient} from '../../../data/live/client';
import {mapTopic} from '../../../data/practice-topics/live';
import {mapBlock, mapStudy} from '../../../data/study/live';
import {mapTask} from '../../../data/tasks/live';
import {isOverdue} from '../../tasks/v7/tasksModel';

export async function readLifeTodayDay(day: string, zone: string, now = new Date()) {
  const {data, error} = await liveClient().rpc('life_today_day', {p_day: day, p_zone: zone});
  if (error) throw new Error('Today’s schedule could not be loaded.');
  if (!data) throw new Error('A signed-in Life owner is required.');
  const tasks = (data.tasks as Record<string, unknown>[]).map(mapTask);
  const topics = (data.topics as Record<string, unknown>[]).map(mapTopic);
  return {
    blocks: (data.blocks as Record<string, unknown>[]).map(mapBlock),
    entries: (data.entries as Record<string, unknown>[]).map(mapStudy),
    active: data.active ? mapStudy(data.active) : null,
    tasks,
    topics,
    closed: data.closed === true,
    overdue: Number(data.lateDeadlines) + tasks.filter(task => isOverdue(task, now, zone)).length +
      topics.filter(topic => topic.nextDueDate !== null && topic.nextDueDate < day).length,
    answered: 0,
  };
}
