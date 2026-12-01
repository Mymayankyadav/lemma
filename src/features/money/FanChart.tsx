import { ChartSpline } from 'lucide-react';
import { scaleLinear } from 'd3-scale';
import { area, line } from 'd3-shape';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Amount, useMoneyPrivacy } from './components';
import { moneyDate, moneyText } from './format';
import type { CashChart, CashEventItem, CashPoint } from './forecastPresentation';
import './forecast.css';

export type { CashChart, CashPoint } from './forecastPresentation';

const monthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
const plotDate = (date: string) => `${moneyDate(date, true)} ${monthDay.format(new Date(`${date}T00:00:00Z`))}`;
const exactMoney = (minor: number | undefined) => moneyText(minor, { detail: minor != null && minor % 100 !== 0 });

function visibleDateTicks(positions: number[], widths: number[]) {
  const last = positions.length - 1;
  const ticks = new Set([0, last]);
  const gap = 8;
  let end = positions[0] + widths[0];
  const lastStart = positions[last] - widths[last];
  for (let index = 1; index < last; index++) {
    const half = widths[index] / 2;
    if (positions[index] - half < end + gap || positions[index] + half > lastStart - gap) continue;
    ticks.add(index);
    end = positions[index] + half;
  }
  return ticks;
}

type ScaleEdge = 'up' | 'down';

function arrowPath(x: number, y: number, edge: ScaleEdge) {
  const direction = edge === 'up' ? 1 : -1;
  return `M${x - 4},${y + 2 * direction}l4,${-4 * direction}l4,${4 * direction}M${x},${y - 2 * direction}v${6 * direction}`;
}

function groupedEvents(events: CashEventItem[]) {
  const days = new Map<string, CashEventItem[]>();
  for (const event of events) {
    const day = days.get(event.date);
    if (day) day.push(event);
    else days.set(event.date, [event]);
  }
  return days;
}

function DailyCashTable({ chart }: { chart: CashChart }) {
  const { points, certainty } = chart;
  const expected = points.some(point => point.expected !== undefined);
  const delayed = points.some(point => point.delayed !== undefined);
  const range = points.some(point => point.range !== undefined);
  const delayedRange = points.some(point => point.delayedRange !== undefined);
  return <details className="money-chart-table">
    <summary>Show as table</summary>
    <div className="money-scroll-table">
      <table>
        <caption>Daily cash forecast</caption>
        <thead><tr><th scope="col">End of day</th>
          {expected && <th scope="col">{delayed ? 'Income on time' : 'Projected cash'}</th>}
          {range && <th scope="col">{certainty}% range{delayed ? ', on time' : ''}</th>}
          {delayed && <th scope="col">Income delayed</th>}
          {delayedRange && <th scope="col">{certainty}% range, delayed</th>}
        </tr></thead>
        <tbody>{points.map(point => <tr key={point.date}>
          <th scope="row">{moneyDate(point.date)}</th>
          {expected && <td>{exactMoney(point.expected)}</td>}
          {range && <td>{point.range ? `${exactMoney(point.range.lowMinor)} to ${exactMoney(point.range.highMinor)}` : '—'}</td>}
          {delayed && <td>{exactMoney(point.delayed)}</td>}
          {delayedRange && <td>{point.delayedRange ? `${exactMoney(point.delayedRange.lowMinor)} to ${exactMoney(point.delayedRange.highMinor)}` : '—'}</td>}
        </tr>)}</tbody>
        <tfoot>
          {chart.openingMinor !== undefined && <tr><th scope="row">Opening balance</th><td>{exactMoney(chart.openingMinor)}</td></tr>}
          <tr><th scope="row">Protected reserve</th><td>{exactMoney(chart.reserveMinor)}</td></tr>
          {chart.decision && <>
            <tr><th scope="row">Cash low on {moneyDate(chart.decision.date)}</th><td>{exactMoney(chart.decision.minimumMinor)}</td></tr>
            <tr><th scope="row">Safe to spend</th><td>{exactMoney(chart.decision.amountMinor)}</td></tr>
          </>}
        </tfoot>
      </table>
    </div>
  </details>;
}

export function FanChart({ chart, preview = false, onEvent }: { chart: CashChart; preview?: boolean; onEvent?: (date: string) => void }) {
  const { hidden } = useMoneyPrivacy();
  const id = useId();
  const plot = useRef<SVGSVGElement>(null);
  const [{ width, labelWidths }, setLayout] = useState<{ width: number; labelWidths: number[] }>({ width: 360, labelWidths: [] });
  const dateLabels = chart.points.map((point, index) => index === 0 ? 'Today' : plotDate(point.date));
  const dateKey = dateLabels.join('|');
  const visible = !hidden && chart.points.length > 0;
  useLayoutEffect(() => {
    const node = plot.current;
    if (!visible || !node) return;
    const measure = () => {
      const measured = Math.round(node.getBoundingClientRect().width);
      const labelWidths = Array.from(node.querySelectorAll<SVGTextElement>('[data-cash-date]'), text => text.getComputedTextLength?.() ?? 0);
      setLayout(prior => {
        const nextWidth = measured > 0 ? Math.max(165, measured) : prior.width;
        return nextWidth === prior.width && labelWidths.length === prior.labelWidths.length &&
          labelWidths.every((value, index) => value === prior.labelWidths[index]) ? prior : { width: nextWidth, labelWidths };
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    const firstTick = node.querySelector('[data-cash-date]');
    if (firstTick) observer?.observe(firstTick);
    document.fonts?.addEventListener('loadingdone', measure);
    return () => { observer?.disconnect(); document.fonts?.removeEventListener('loadingdone', measure); };
  }, [dateKey, visible]);
  if (!visible) return <div className="money-cash-empty">
    <ChartSpline size={24} aria-hidden="true"/><p>{hidden ? 'Amounts hidden' : 'Cash forecast unavailable'}</p>
  </div>;

  const { points, openingMinor, reserveMinor, certainty, expectedIncome, decision } = chart;
  const first = points[0], last = points[points.length - 1];
  const height = preview ? 153 : 227;
  const left = 10, right = width - 12, top = 16, bottom = height - 36;
  const start = openingMinor ?? first.expected ?? first.delayed ?? 0;
  const cap = Math.max(100, 1.5 * Math.max(start, reserveMinor));
  const y = scaleLinear().domain([0, cap]).range([bottom, top]);
  const yMarker = (value: number) => Math.min(bottom, Math.max(top, y(value)));
  const outsideScale = (value: number): ScaleEdge | undefined => value > cap ? 'up' : value < 0 ? 'down' : undefined;
  const edgeY = (edge: ScaleEdge) => edge === 'up' ? top - 8 : bottom + 7;
  const firstIndex = openingMinor !== undefined ? 1 : 0;
  const lastIndex = points.length - 1;
  const x = scaleLinear().domain([0, Math.max(1, lastIndex + firstIndex)]).range([left, right]);
  const xPoint = (index: number) => x(index + firstIndex);
  const center = (key: 'expected' | 'delayed') => line<CashPoint>().defined(point => point[key] !== undefined)
    .x((_, index) => xPoint(index)).y(point => y(point[key]!))(points) ?? undefined;
  const band = (key: 'range' | 'delayedRange') => area<CashPoint>().defined(point => point[key] !== undefined)
    .x((_, index) => xPoint(index)).y0(point => y(point[key]!.lowMinor)).y1(point => y(point[key]!.highMinor))(points) ?? undefined;
  const expectedCenter = center('expected'), delayedCenter = center('delayed');
  const expectedRange = band('range'), delayedRange = band('delayedRange');
  const lowIndex = decision ? points.findIndex(point => point.date === decision.date) : -1;
  const lowEdge = decision ? outsideScale(decision.minimumMinor) : undefined;
  const endValue = last.expected ?? last.delayed;
  const reserveY = y(reserveMinor);
  const bracketX = lowIndex < 0 ? left : Math.min(right - 7, xPoint(lowIndex) + 11);
  const tickPositions = points.map((_, index) => index === 0 ? left : xPoint(index));
  const ticks = visibleDateTicks(tickPositions, dateLabels.map((label, index) => labelWidths[index] || label.length * 8));
  const groups = groupedEvents(chart.events);
  const incomeEvent = expectedIncome && chart.events.find(event => event.date === expectedIncome.date && event.label === expectedIncome.label && event.amountMinor > 0);
  const eventPositions = points.flatMap((point, index) => {
    const group = groups.get(point.date);
    const value = point.expected ?? point.delayed;
    if (!group || value === undefined) return [];
    const edge = outsideScale(value);
    return [{ group, date: point.date, x: xPoint(index), y: edge ? edgeY(edge) : y(value), edge }];
  });
  const clipped = (key: 'expected' | 'delayed', above: boolean) => {
    const amounts = points.flatMap((point, index) => {
      const value = point[key];
      return value !== undefined && (above ? value > cap : value < 0) ? [{ date: point.date, value, x: xPoint(index) }] : [];
    });
    return above ? amounts[0] : amounts.reduce<typeof amounts[number] | undefined>((lowest, point) =>
      !lowest || point.value < lowest.value ? point : lowest, undefined);
  };
  const clippedHigh = clipped('expected', true), clippedLow = clipped('expected', false);
  const clippedDelayedHigh = clipped('delayed', true), clippedDelayedLow = clipped('delayed', false);
  const overflow = [clippedHigh && { ...clippedHigh, direction: 'up' as const, delayed: false },
    clippedLow && { ...clippedLow, direction: 'down' as const, delayed: false },
    clippedDelayedHigh && { ...clippedDelayedHigh, direction: 'up' as const, delayed: true },
    clippedDelayedLow && { ...clippedDelayedLow, direction: 'down' as const, delayed: true }].filter((row): row is NonNullable<typeof row> => Boolean(row));
  const hasEventArrow = (date: string, edge: ScaleEdge) => eventPositions.some(point => point.date === date && point.edge === edge);
  const caption = `Cash through ${moneyDate(last.date)}. Reserve ${exactMoney(reserveMinor)}.` +
    (decision ? ` Cash low used for the allowance ${exactMoney(decision.minimumMinor)} on ${moneyDate(decision.date)}. Safe to spend ${exactMoney(decision.amountMinor)}.` : '');

  return <figure className={preview ? 'money-cash-figure' : 'v7-card money-cash-figure money-cash-detail'}>
    <div className="money-cash-plot">
      <svg ref={plot} className="money-cash-svg" viewBox={`0 0 ${width} ${height}`} width="100%" height={height}
        role="img" aria-labelledby={`${id}-title`}>
        <title id={`${id}-title`}>{caption}</title>
        <defs><clipPath id={`${id}-clip`}><rect x={left} y={top} width={right - left} height={bottom - top}/></clipPath></defs>
        <path d={`M${left},${top}V${bottom}H${right}`} className="money-cash-axis"/>
        <g clipPath={`url(#${id}-clip)`}>
          {expectedRange && <path d={expectedRange} className="money-cash-band"/>}
          {delayedRange && <path d={delayedRange} className="money-cash-band money-cash-band-delayed"/>}
          <line x1={left} x2={right} y1={reserveY} y2={reserveY} className="money-cash-reserve"/>
          {openingMinor !== undefined && first.expected !== undefined &&
            <line x1={left} x2={xPoint(0)} y1={y(openingMinor)} y2={y(first.expected)} className="money-cash-line"/>}
          {openingMinor !== undefined && first.delayed !== undefined && (!expectedCenter || first.expected !== first.delayed) &&
            <line x1={left} x2={xPoint(0)} y1={y(openingMinor)} y2={y(first.delayed)} className="money-cash-line money-cash-line-delayed"/>}
          {expectedCenter && <path d={expectedCenter} className="money-cash-line"/>}
          {delayedCenter && <path d={delayedCenter} className="money-cash-line money-cash-line-delayed"/>}
        </g>
        <text x={left + 5} y={bottom + 15} className="money-cash-axis-label">₹0</text>
        <text x={left + 6} y={reserveY > bottom - 20 ? reserveY - 7 : reserveY + 15} className="money-cash-reserve-label">Reserve {moneyText(reserveMinor)}</text>
        {openingMinor !== undefined && (openingMinor < 0 ? <path d={arrowPath(left, edgeY('down'), 'down')} className="money-cash-clip-arrow"/> :
          <circle cx={left} cy={y(openingMinor)} r="3" className="money-cash-marker"/>)}
        {!preview && endValue !== undefined && !outsideScale(endValue) && <circle cx={right} cy={y(endValue)} r="3" className="money-cash-marker"/>}
        {overflow.map(point => !hasEventArrow(point.date, point.direction) &&
          (point.date !== decision?.date || point.direction !== lowEdge) && <path key={`${point.direction}-${point.delayed}`}
            className="money-cash-clip-arrow" d={arrowPath(point.x, edgeY(point.direction), point.direction)}/>)}
        {eventPositions.map(point => <g key={point.date}>
          <title>{point.group.map(event => `${event.label} ${moneyText(event.amountMinor, { signed: true, detail: event.amountMinor % 100 !== 0 })}`).join(', ')}</title>
          {point.edge ? <path className="money-cash-clip-arrow" d={arrowPath(point.x, point.y, point.edge)}/> :
            <circle cx={point.x} cy={point.y} r={point.group.every(event => event.cardDue) ? 3 : 4} className="money-cash-marker"/>}
        </g>)}
        {decision && lowIndex >= 0 && <g>
          <path d={`M${bracketX - 3},${yMarker(decision.minimumMinor)}H${bracketX + 3}M${bracketX},${yMarker(decision.minimumMinor)}V${reserveY}M${bracketX - 3},${reserveY}H${bracketX + 3}`} className="money-cash-bracket"/>
          {lowEdge ? !hasEventArrow(decision.date, lowEdge) && <path className="money-cash-clip-arrow" d={arrowPath(xPoint(lowIndex), edgeY(lowEdge), lowEdge)}/> :
            <circle cx={xPoint(lowIndex)} cy={y(decision.minimumMinor)} r="4.5" className="money-cash-decision"/>}
        </g>}
        {points.map((point, index) => <text key={point.date} data-cash-date={point.date}
          x={tickPositions[index]} y={height - 4} visibility={ticks.has(index) ? undefined : 'hidden'}
          textAnchor={index === 0 ? 'start' : index === lastIndex ? 'end' : 'middle'} className="money-cash-axis-label">
          {dateLabels[index]}
        </text>)}
      </svg>
      {onEvent && eventPositions.map(point => <button key={point.date} type="button" className="money-cash-marker-button"
        style={{ left: `${100 * point.x / width}%`, top: `${100 * point.y / height}%` }}
        aria-description={point.edge === 'up' ? 'Above the plotted range' : point.edge === 'down' ? 'Below the plotted range' : undefined}
        aria-label={`Cash events on ${moneyDate(point.date)}`} aria-haspopup="dialog" onClick={() => onEvent(point.date)}/>)}
    </div>
    <figcaption className="money-cash-caption">
      <div className="money-cash-endpoints"><span>{openingMinor === undefined ? 'First day' : 'Today'} <strong>{exactMoney(start)}</strong></span>
        <span>{plotDate(last.date)} <strong>{exactMoney(last.expected ?? last.delayed)}</strong></span></div>
      {decision && <p className="money-cash-low-caption">Cash low on {plotDate(decision.date)} <strong>{exactMoney(decision.minimumMinor)}</strong>
        {decision.amountMinor > 0 ? <> · <strong>{exactMoney(decision.amountMinor)}</strong> above reserve</> :
          <> · <strong>{exactMoney(decision.amountMinor)}</strong> safe to spend</>}</p>}
      {overflow.length > 0 && <ul className="money-cash-overflow">
        {overflow.map(point => <li key={`${point.direction}-${point.delayed ?? false}`}>
          <span aria-hidden="true">{point.direction === 'up' ? '↑ ' : '↓ '}</span>
          <strong>{exactMoney(point.value)}</strong> {plotDate(point.date)}{point.delayed ? ' if income is late' : ''}
          {!point.delayed && expectedIncome?.date === point.date ? ` after ${expectedIncome.label}` : ''}
          {!point.delayed && incomeEvent?.date === point.date && <> <span>(<CashEventTotal event={incomeEvent}/>)</span></>}
        </li>)}
      </ul>}
      {(delayedCenter || expectedRange) && <div className="money-cash-legend">
        {expectedCenter && <span className="money-cash-key">{expectedIncome ? 'Income on time' : 'Projected cash'}</span>}
        {delayedCenter && <span className="money-cash-key money-cash-key-delayed">Income delayed</span>}
        {(expectedRange || delayedRange) && <span className="money-cash-key money-cash-key-range">{certainty}% within each scenario</span>}
      </div>}
    </figcaption>
    {!preview && <DailyCashTable chart={chart}/>}
  </figure>;
}

export function CashEventTotal({ event }: { event: CashEventItem }) {
  const { hidden } = useMoneyPrivacy();
  return <>{!hidden && event.estimated && '≈ '}<Amount minor={event.amountMinor} signed detail={event.amountMinor % 100 !== 0}/></>;
}
