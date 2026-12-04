import type { ProofOption, TravelProof } from '../../data/money/contract';
import { Button } from '../../ui/v7/components';
import { Amount, Grade, MoneyRow, PrivateText } from './components';

const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });

export function travelClock(minutes: number): string {
  const total = Math.round(minutes);
  const dayOffset = Math.floor(total / 1440);
  const minute = total % 1440;
  const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  return dayOffset === 0 ? clock : `${clock} ${dayOffset === 1 ? 'next day' : `${dayOffset} days later`}`;
}

export function validTravelProof(travel?: TravelProof): travel is TravelProof {
  return !!travel && [travel.departureMinute, travel.arrival05, travel.arrival50, travel.arrival95].every(value => Number.isFinite(value) && value >= 0) &&
    travel.departureMinute <= travel.arrival05 && travel.arrival05 <= travel.arrival50 && travel.arrival50 <= travel.arrival95 &&
    (travel.deadlineMinute === null || Number.isFinite(travel.deadlineMinute) && travel.deadlineMinute >= 0) &&
    (travel.probabilityLate === null || Number.isFinite(travel.probabilityLate) && travel.probabilityLate >= 0 && travel.probabilityLate <= 1);
}

function lateChance(travel: TravelProof): string {
  if (travel.probabilityLate === null) return travel.basis === 'buffer' ? 'Quote plus your delay buffer' : 'Travel-time quote';
  if (travel.probabilityLate === 0) return 'No late arrivals in the simulation';
  return travel.probabilityLate < .01 ? 'Under 1% chance of arriving late' : `About ${percent.format(travel.probabilityLate)} chance of arriving late`;
}

function ArrivalStrip({ travel, from, to }: { travel: TravelProof; from: number; to: number }) {
  const at = (minute: number) => `${100 * (minute - from) / (to - from)}%`;
  const start = at(travel.arrival05);
  const width = `${100 * (travel.arrival95 - travel.arrival05) / (to - from)}%`;
  return <figure className="money-arrival">
    <div className="money-arrival-track" aria-hidden="true">
      <span className="money-arrival-range" style={{ insetInlineStart: start, inlineSize: width }}/>
      <span className="money-arrival-median" style={{ insetInlineStart: at(travel.arrival50) }}/>
      {travel.deadlineMinute !== null && <span className="money-arrival-deadline" style={{ insetInlineStart: at(travel.deadlineMinute) }}/>}
    </div>
    <figcaption className="money-meta">
      Leave {travelClock(travel.departureMinute)} · {travel.basis === 'modelled' && travel.arrival05 < travel.arrival95
        ? `90% arrival range ${travelClock(travel.arrival05)}–${travelClock(travel.arrival95)}, typical ${travelClock(travel.arrival50)}`
        : `Estimated arrival ${travelClock(travel.arrival50)}`}
      {travel.deadlineMinute !== null && ` · Deadline ${travelClock(travel.deadlineMinute)}`}<br/>
      {lateChance(travel)}
      {travel.earlierStartMinute !== undefined && <> · Try leaving at {travelClock(travel.earlierStartMinute)}</>}
    </figcaption>
  </figure>;
}

export function TravelOptions({ options, busy, onEarlier }: { options: ProofOption[]; busy?: boolean; onEarlier?: (minute: number) => void }) {
  const scheduled = options.flatMap(option => validTravelProof(option.travel) ? [{ option, travel: option.travel }] : []);
  const times = scheduled.flatMap(({ travel }) => [travel.departureMinute, travel.arrival95, ...(travel.deadlineMinute === null ? [] : [travel.deadlineMinute])]);
  const from = times.length ? Math.min(...times) : 0;
  const to = times.length ? Math.max(from + 1, ...times) : 1;
  return <div className="money-list">
    {options.map(option => {
      const earlier = option.travel?.earlierStartMinute;
      return <div className="money-travel-option" key={option.key}>
        <MoneyRow title={<PrivateText>{option.label}</PrivateText>} meta={<PrivateText>{option.reasons.join(' ') || 'Fits your constraints'}</PrivateText>}
          trailing={<><Amount minor={option.amountMinor}/><Grade grade="reported"/></>}/>
        {validTravelProof(option.travel) && <ArrivalStrip travel={option.travel} from={from} to={to}/>}
        {onEarlier && earlier !== undefined && <Button variant="ghost" disabled={busy} onClick={() => onEarlier(earlier)}>Check leaving at {travelClock(earlier)}</Button>}
      </div>;
    })}
    {scheduled.length > 0 && <details className="money-chart-table">
      <summary>Show arrival times as a table</summary>
      <div className="money-scroll-table"><table><caption>Travel options</caption><thead><tr>
        {['Option', 'Leave', '90% range', 'Typical arrival', 'Deadline', 'Lateness'].map(label => <th key={label} scope="col">{label}</th>)}
      </tr></thead><tbody>{scheduled.map(({ option, travel }) => <tr key={option.key}>
        <th scope="row"><PrivateText>{option.label}</PrivateText></th><td>{travelClock(travel.departureMinute)}</td>
        <td>{travel.basis === 'modelled' ? `${travelClock(travel.arrival05)}–${travelClock(travel.arrival95)}` : '—'}</td>
        <td>{travelClock(travel.arrival50)}</td><td>{travel.deadlineMinute === null ? '—' : travelClock(travel.deadlineMinute)}</td><td>{lateChance(travel)}</td>
      </tr>)}</tbody></table></div>
    </details>}
  </div>;
}
