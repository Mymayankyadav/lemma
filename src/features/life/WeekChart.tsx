import {formatDuration, formatShortDate} from '../../lib/format';

type DayValue = {day: string; minutes: number | null};

export function LifeWeekChart({label, days}: {label: string; days: DayValue[]}) {
  const max = Math.max(1, ...days.map(({minutes}) => minutes ?? 0));
  return <ol className="life-week-chart" aria-label={label}>
    {days.map(({day, minutes}) => {
      const date = formatShortDate(day);
      return <li key={day}>
        <span className="life-week-chart-track" aria-hidden="true">
          {minutes !== null && <span className="life-week-chart-bar" data-zero={minutes === 0 || undefined}
            style={{blockSize: `${minutes / max * 100}%`}}/>}
        </span>
        <time dateTime={day} aria-label={date}>{date.split(' ')[0]}</time>
        <span aria-label={minutes === null ? 'No data' : undefined}>{minutes === null ? '—' : formatDuration(minutes)}</span>
      </li>;
    })}
  </ol>;
}
