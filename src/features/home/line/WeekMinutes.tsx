import {formatDuration} from '../../../lib/format';
import {weekBars} from './dayRows';
import type {DayFacts} from './dayThings';

export function WeekMinutes({week, subjects}: {week: NonNullable<DayFacts['week']>; subjects: DayFacts['subjects']}) {
  const bars = weekBars(week);
  const total = bars.reduce((sum, item) => sum + item.minutes, 0);
  return <section className="ln-day-week">
    <h2>{formatDuration(total)} this week</h2>
    <div>{subjects?.slice(0, 2).map(s => <span key={s.name}>{s.name + ' '}<b>{formatDuration(s.minutes).replace(/ min$/, '')}</b></span>)}</div>
    <figure role="img" aria-label={'Minutes by day: ' + bars.map(b => b.spoken).join(', ')}>
      {bars.map(({day,height,secondaryHeight,minutes,short}) => <div key={day} aria-hidden="true">
        {minutes ? <><b>{Math.round(minutes)}</b>{secondaryHeight < height && <i style={{height:height-secondaryHeight}}/>}
          {secondaryHeight > 0 && <i data-second="" style={{height:secondaryHeight}}/>}</> : <span>rest</span>}
        <span>{short}</span>
      </div>)}
    </figure>
  </section>;
}
