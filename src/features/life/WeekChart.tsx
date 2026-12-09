import {formatDuration, formatShortDate} from '../../lib/format';
import {calendarRange} from '../calendar/model';
import type {StudyRange} from '../../data/study';

type DayValue = {day: string; minutes: number | null};

export function lifeChartExtremes(days: DayValue[]) {
  const measured = days.flatMap(day => day.minutes === null ? [] : [day.minutes]);
  const low = Math.min(...measured), high = Math.max(...measured);
  return low === high || measured.length < 2 ? null : {low, high};
}

export function LifeWeekChart({label, days, goal, zone = 'UTC'}: {
  label: string; days: DayValue[]; zone?: string; goal?: {minutes: number; label: string; window?: StudyRange};
}) {
  const max = Math.max(1, goal?.minutes ?? 0, ...days.map(({minutes}) => minutes ?? 0));
  const extremes = lifeChartExtremes(days);
  return <>
    {goal && <p className="life-chart-legend">{goal.label}</p>}
    <ol className="life-week-chart" aria-label={label}>
    {days.map(({day, minutes}) => {
      const date = formatShortDate(day);
      const range = calendarRange(day, zone);
      const showGoal = goal && (!goal.window || range.start >= goal.window.start && range.end <= goal.window.end);
      const extreme = extremes && minutes !== null ? minutes === extremes.high ? 'Highest' : minutes === extremes.low ? 'Lowest' : null : null;
      return <li key={day} data-extreme={extreme ?? undefined}>
        <span className="life-week-chart-track" aria-hidden="true">
          {minutes !== null && <span className="life-week-chart-bar" data-zero={minutes === 0 || undefined}
            style={{blockSize: `${minutes / max * 100}%`}}/>}
          {showGoal && <span className="life-week-chart-goal" style={{insetBlockEnd: `${goal.minutes / max * 100}%`}}/>}
        </span>
        <time dateTime={day} aria-label={date}>{date.split(' ')[0]}</time>
        <span aria-label={minutes === null ? 'No data' : undefined}>{minutes === null ? '—' : formatDuration(minutes)}</span>
        {extreme && <small>{extreme === 'Highest' ? 'High' : 'Low'}</small>}
      </li>;
    })}
  </ol></>;
}
