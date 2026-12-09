import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router';
import {readLifeWeeklyGoal, type LifeStudyGoal} from '../../data/life/weeklyGoal';
import {useCalendarIdentity} from '../../data/study/calendarRange';
import {formatDuration, formatShortDate} from '../../lib/format';
import {Banner} from '../../ui/v8';

export function useLifeStudyGoal(day: string, enabled = true) {
  const identity = useCalendarIdentity();
  return useQuery({queryKey: ['life-study-goal', identity, day], queryFn: () => readLifeWeeklyGoal(),
    enabled, refetchOnMount: 'always'});
}

export function lifeGoalLine(value: LifeStudyGoal | null | undefined) {
  return value ? {minutes: value.paceMinutes, window: value.window,
    label: `Daily goal pace · ${formatDuration(value.paceMinutes)} · ${formatShortDate(value.goal.startDate)}–${formatShortDate(value.goal.endDate)}`} : undefined;
}

export function LifeStudyGoalSummary({query}: {query: ReturnType<typeof useLifeStudyGoal>}) {
  if (query.isError) return <Banner kind="error" title="Study goal could not be loaded" onRetry={() => {void query.refetch();}}/>;
  if (query.isPending) return <p role="status">Loading study goal…</p>;
  const value = query.data;
  return value ? <div className="life-study-goal" aria-label="Weekly study goal">
    <strong>{Math.round(value.loggedMinutes / value.goal.targetMinutes * 100)}% of study goal</strong>
    <p>{formatDuration(value.loggedMinutes)} of {formatDuration(value.goal.targetMinutes)} · {formatShortDate(value.goal.startDate)}–{formatShortDate(value.goal.endDate)} · {value.goal.timeZone}</p>
  </div> : <p>No weekly study goal. <Link to="/insights">Set a study goal</Link></p>;
}
