import { ChartSpline } from 'lucide-react';
import { scaleLinear } from 'd3-scale';
import { area, line } from 'd3-shape';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Amount, useMoneyPrivacy } from './components';
import { forecastEstimateText, moneyDate, moneyText, spendingCeilingText } from './format';
import type { CashChart, CashEventItem, CashPoint } from './forecastPresentation';
import './forecast.css';

export type { CashChart, CashPoint } from './forecastPresentation';

const monthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
const plotDate = (date: string) => `${moneyDate(date, true)} ${monthDay.format(new Date(`${date}T00:00:00Z`))}`;
const exactMoney = (minor: number | undefined) => moneyText(minor, { detail: minor != null && minor % 100 !== 0 });
const plotAmount = (minor: number) => Math.abs(minor) < 1_000_000 ? forecastEstimateText(minor) :
  `${minor < 0 ? '−' : ''}₹${Math.round(Math.abs(minor) / 100_000).toLocaleString('en-IN')}k`;

type ScaleEdge = 'up' | 'down';
type CashPathKey = 'expected' | 'delayed';
type IndexedCash = { date: string; index: number; value: number };

/** The dates kept when every label cannot fit: the first, the last and every `step`-th one between them. */
export function thinnedDates(count: number, step: number): number[] {
  const shown: number[] = [];
  for (let index = 0; index < count - 1; index += step) shown.push(index);
  // A label less than a step before the last one would crowd it; let the last date take its place.
  if (shown.length > 1 && count - 1 - shown[shown.length - 1] < step) shown.pop();
  if (count > 0) shown.push(count - 1);
  return shown;
}

/** N302: the plot always fits its card. A phone with large text no longer scrolls the chart sideways (the bar that
 *  appeared under it); the dates take a second row and then thin out, keeping the first and last. */
export function layoutDates(available: number, labels: number[]) {
  const count = labels.length;
  const left = Math.ceil(Math.max(10, labels[0] / 2 + 4));
  const rightInset = Math.ceil(Math.max(12, labels[count - 1] / 2 + 4));
  const fits = (spacing: number) => Math.ceil(left + spacing * (count - 1) + rightInset) <= available;
  function spacingFor(stride: 1 | 2) {
    return labels.slice(stride).reduce((max, label, index) =>
      Math.max(max, ((labels[index] + label) / 2 + 3) / stride), 0);
  }
  const layout = (stagger: boolean, hidden: ReadonlySet<number> = new Set()) =>
    ({ width: available, left, right: Math.max(left + 1, available - rightInset), stagger, hidden });
  if (fits(spacingFor(1))) return layout(false);
  // At large text sizes use a second row if it keeps every date in view.
  if (fits(spacingFor(2))) return layout(true);
  for (let step = 2; step < count; step++) {
    const shown = thinnedDates(count, step);
    const spacing = shown.slice(1).reduce((max, index, at) => {
      const previous = shown[at];
      return Math.max(max, ((labels[previous] + labels[index]) / 2 + 3) / (index - previous));
    }, 0);
    if (fits(spacing) || step === count - 1) return layout(false, new Set(labels.map((_, index) => index).filter(index => !shown.includes(index))));
  }
  return layout(false);
}

function markerOffset(coordinate: number, extent: number, size = 'var(--v7-touch)') {
  return `clamp(0px, calc(${100 * coordinate / extent}% - ${size} / 2), calc(100% - ${size}))`;
}

/** N306: a marker's tap area is as wide as a touch target, or as the gap to the next marker when days sit closer, so
 * neighbouring markers never cover each other. */
function markerWidths(xs: number[], extent: number) {
  return xs.map((x, index) => {
    const gap = Math.min(...xs.filter((_, other) => other !== index).map(other => Math.abs(other - x)), Infinity);
    return Number.isFinite(gap) ? `min(var(--v7-touch), ${(100 * gap / extent).toFixed(3)}%)` : 'var(--v7-touch)';
  });
}

function offScale(points: CashPoint[], key: CashPathKey, cap: number) {
  const days = points.flatMap((point, index) => {
    const value = point[key];
    return value === undefined ? [] : [{ index, value, date: point.date }];
  });
  const high = days.filter(point => point.value > cap), low = days.filter(point => point.value < 0);
  const lowest = low.reduce<IndexedCash | undefined>((worst, point) => !worst || point.value < worst.value ? point : worst, undefined);
  return { key, firstHigh: high[0], lastHigh: high.at(-1), firstLow: low[0], lowest };
}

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

export function cashBelowReserve(point: CashPoint, reserveMinor: number) {
  return (point.expected !== undefined && point.expected < reserveMinor) ||
    (point.delayed !== undefined && point.delayed < reserveMinor);
}

function DailyCashTable({ chart, onDay }: { chart: CashChart; onDay?: (date: string) => void }) {
  const { points, certainty } = chart;
  const expected = points.some(point => point.expected !== undefined);
  const delayed = points.some(point => point.delayed !== undefined);
  const range = !onDay && points.some(point => point.range !== undefined);
  const delayedRange = !onDay && points.some(point => point.delayedRange !== undefined);
  return <details className={onDay ? 'money-chart-table money-cash-day-table' : 'money-chart-table'}>
    <summary>{onDay ? 'Daily balances' : 'Show as table'}</summary>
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
          <th scope="row">{onDay ? <button type="button" aria-haspopup="dialog" onClick={() => onDay(point.date)}>
            {moneyDate(point.date)}{cashBelowReserve(point, chart.reserveMinor) && <span>Below reserve</span>}
          </button> : moneyDate(point.date)}</th>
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

export function CashForecastSummary({ chart, hasConfidence, onDay }: { chart: CashChart; hasConfidence: boolean; onDay?: (date: string) => void }) {
  const { hidden } = useMoneyPrivacy();
  if (hidden || !chart.points.length) return null;
  const { points, openingMinor, certainty, decision, expectedIncome } = chart;
  const first = points[0], last = points[points.length - 1];
  const afterIncome = points.find(point => point.date === expectedIncome?.date);
  const expectedLastLabel = last.delayed === undefined ? plotDate(last.date) : `${plotDate(last.date)} · income on time`;
  return <div className="v7-card money-cash-summary">
    <dl>
      {openingMinor !== undefined ? <div><dt>Now</dt><dd>{moneyText(openingMinor)}</dd></div> :
        first !== last && <div><dt>{plotDate(first.date)}</dt><dd>{forecastEstimateText(first.expected ?? first.delayed)}</dd></div>}
      {decision && <div><dt>Cash low{hasConfidence && !decision.simpleLimit ? ` (${certainty}%)` : ''} · {plotDate(decision.date)}</dt>
        <dd>{forecastEstimateText(decision.minimumMinor)}</dd></div>}
      {afterIncome && afterIncome !== last && afterIncome.expected !== undefined && <div>
        <dt>After {expectedIncome?.label} · {plotDate(afterIncome.date)}</dt><dd>{forecastEstimateText(afterIncome.expected)}</dd>
      </div>}
      {last.expected !== undefined && <div><dt>{expectedLastLabel}</dt><dd>{forecastEstimateText(last.expected)}</dd></div>}
      {last.delayed !== undefined && <div><dt>{plotDate(last.date)} · income delayed</dt>
        <dd className={last.delayed < 0 ? 'money-cash-negative' : undefined}>{forecastEstimateText(last.delayed)}</dd></div>}
    </dl>
    <DailyCashTable chart={chart} onDay={onDay}/>
  </div>;
}

export function FanChart({ chart, preview = false, onEvent, onDay }: { chart: CashChart; preview?: boolean; onEvent?: (date: string) => void; onDay?: (date: string) => void }) {
  const { hidden } = useMoneyPrivacy();
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const plot = useRef<SVGSVGElement>(null);
  const dayTargets = useRef<HTMLDivElement>(null);
  const [activeDay, setActiveDay] = useState<string>();
  const [{ available, labelWidths, labelHeight }, setLayout] = useState({ available: 300, labelWidths: [] as number[], labelHeight: 16 });
  const { points, openingMinor, reserveMinor, certainty, expectedIncome, decision } = chart;
  const tickLabels = points.map((point, index) => points.length > 7 || index === points.length - 1 ||
    point.date === expectedIncome?.date || /-(?:01|30|31)$/.test(point.date) ? plotDate(point.date) : moneyDate(point.date, true));
  const firstIndex = openingMinor !== undefined ? 1 : 0;
  const dateLabels = firstIndex ? ['Today', ...tickLabels] : tickLabels;
  const dateKey = dateLabels.join('|');
  const visible = !hidden && chart.points.length > 0;
  useLayoutEffect(() => {
    const container = scroller.current, node = plot.current;
    if (!visible || !container || !node) return;
    const measure = () => {
      const available = container.clientWidth;
      const ticks = [...node.querySelectorAll<SVGTextElement>('[data-cash-date]')];
      const labelWidths = ticks.map(tick => tick.getComputedTextLength?.() ?? 0);
      const labelHeight = ticks[0]?.getBBox?.().height || 16;
      if (available > 0) setLayout(prior => available === prior.available && labelHeight === prior.labelHeight &&
        labelWidths.length === prior.labelWidths.length && labelWidths.every((value, index) => value === prior.labelWidths[index])
        ? prior : { available, labelWidths, labelHeight });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(container);
    const firstTick = node.querySelector('[data-cash-date]');
    if (firstTick) observer?.observe(firstTick);
    document.fonts?.addEventListener('loadingdone', measure);
    return () => { observer?.disconnect(); document.fonts?.removeEventListener('loadingdone', measure); };
  }, [dateKey, visible]);
  if (!visible) return <div className="money-cash-empty">
    <ChartSpline size={24} aria-hidden="true"/><p>{hidden ? 'Amounts hidden' : 'Cash forecast unavailable'}</p>
  </div>;

  const first = points[0], last = points[points.length - 1];
  const widths = dateLabels.map((label, index) => labelWidths[index] || label.length * 7);
  const { width, left, right, stagger, hidden: thinned } = layoutDates(available, widths);
  const start = openingMinor ?? first.expected ?? first.delayed ?? 0;
  const cap = Math.max(100, 1.5 * Math.max(start, reserveMinor));
  const overflow = (['expected', 'delayed'] as const).map(key => offScale(points, key, cap));
  const above = overflow.flatMap(({ key, firstHigh, lastHigh }) => firstHigh ? [{ key, firstHigh, lastHigh }] : []);
  const below = overflow.flatMap(({ key, firstLow, lowest }) => firstLow && lowest ? [{ key, firstLow, lowest }] : []);
  const rowHeight = Math.ceil(labelHeight + 3);
  const top = 6 + above.length * rowHeight;
  const bottom = top + Math.max(preview ? 88 : 148, 4 * rowHeight);
  const negativeOpening = Number(openingMinor !== undefined && openingMinor < 0);
  const dateY = bottom + (below.length + negativeOpening + 1) * rowHeight + 3;
  const hasDelayedEnd = Boolean(onDay) && last.delayed !== undefined;
  const height = dateY + (Number(stagger) + Number(hasDelayedEnd)) * rowHeight + 4;
  const y = scaleLinear().domain([0, cap]).range([bottom, top]);
  const yMarker = (value: number) => Math.min(bottom, Math.max(top, y(value)));
  const outsideScale = (value: number): ScaleEdge | undefined => value > cap ? 'up' : value < 0 ? 'down' : undefined;
  const lastIndex = points.length - 1;
  const x = scaleLinear().domain([0, Math.max(1, lastIndex + firstIndex)]).range([left, right]);
  const xPoint = (index: number) => x(index + firstIndex);
  const activeIndex = Math.max(0, points.findIndex(point => point.date === activeDay));
  const dayBounds = onDay ? points.map((_, index) => ({
    start: index === 0 ? left : (xPoint(index - 1) + xPoint(index)) / 2,
    end: index === lastIndex ? right : (xPoint(index + 1) + xPoint(index)) / 2,
  })) : [];
  const daysBelowReserve = dayBounds.map((_, index) => cashBelowReserve(points[index], reserveMinor));
  function moveDay(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(lastIndex, index + 1), Home: 0, End: lastIndex,
    }[event.key as 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'];
    if (next === undefined) return;
    event.preventDefault();
    setActiveDay(points[next].date);
    dayTargets.current?.querySelectorAll('button')[next]?.focus();
  }
  const edgeX = (point: IndexedCash, key: CashPathKey, edge: ScaleEdge) => {
    const previous = point.index === 0 ? openingMinor : points[point.index - 1][key];
    const boundary = edge === 'up' ? cap : 0;
    if (previous === undefined || outsideScale(previous) === edge) return xPoint(point.index);
    const fraction = (boundary - previous) / (point.value - previous);
    return x(point.index + firstIndex - 1 + fraction);
  };
  const center = (key: CashPathKey) => line<CashPoint>().defined(point => point[key] !== undefined)
    .x((_, index) => xPoint(index)).y(point => y(point[key]!))(points) ?? undefined;
  const band = (key: 'range' | 'delayedRange') => area<CashPoint>().defined(point => point[key] !== undefined)
    .x((_, index) => xPoint(index)).y0(point => y(point[key]!.lowMinor)).y1(point => y(point[key]!.highMinor))(points) ?? undefined;
  const expectedCenter = center('expected'), delayedCenter = center('delayed');
  const expectedRange = band('range'), delayedRange = band('delayedRange');
  const lowIndex = decision ? points.findIndex(point => point.date === decision.date) : -1;
  const lowEdge = decision ? outsideScale(decision.minimumMinor) : undefined;
  const endValue = last.expected ?? last.delayed;
  const reserveY = y(reserveMinor);
  const reserveLabelY = reserveMinor === 0 ? bottom - 5 : reserveY > bottom - 2 * rowHeight ? bottom - rowHeight - 4 : reserveY + 15;
  const bracketX = lowIndex < 0 ? left : xPoint(lowIndex);
  const bracketNearStart = bracketX - left < 100;
  const bracketMidY = decision ? (yMarker(decision.minimumMinor) + reserveY) / 2 + 4 : reserveY;
  const bracketBaseline = lowEdge === 'down' ? bottom - 7 : bracketMidY;
  const bracketLabelY = Math.abs(bracketBaseline - reserveLabelY) < rowHeight ? reserveLabelY - rowHeight : bracketBaseline;
  const reserveGap = decision ? decision.minimumMinor - reserveMinor : 0;
  const gapText = forecastEstimateText(Math.abs(reserveGap));
  const bracketLabel = reserveGap > 0 ? gapText : reserveGap === 0 ? 'At reserve' :
    Number.isSafeInteger(reserveGap) ? `${gapText} below reserve` : 'Below reserve';
  const bracketDescription = reserveGap > 0 ? `${gapText} above reserve` : bracketLabel;
  const groups = groupedEvents(chart.events);
  const eventPositions = points.flatMap((point, index) => {
    const group = groups.get(point.date);
    const value = point.expected ?? point.delayed;
    if (!group || value === undefined) return [];
    const edge = outsideScale(value);
    return [{ group, date: point.date, x: edge ? edgeX({ date: point.date, index, value }, point.expected === undefined ? 'delayed' : 'expected', edge) : xPoint(index),
      y: yMarker(value), edge }];
  });
  const markerWidth = markerWidths(eventPositions.map(point => point.x), width);
  const overflowsInCaption = above.map(({ key, firstHigh, lastHigh }) =>
    `${key === 'delayed' ? 'Delayed cash' : 'Projected cash'} above the scale on ${moneyDate(firstHigh.date)} at ${forecastEstimateText(firstHigh.value)}` +
    (lastHigh && lastHigh.index !== firstHigh.index ? ` and ${moneyDate(lastHigh.date)} at ${forecastEstimateText(lastHigh.value)}.` : '.'));
  const lowsInCaption = below.map(({ key, lowest }) => `${key === 'delayed' ? 'Delayed cash' : 'Projected cash'} below zero on ${moneyDate(lowest.date)} at ${forecastEstimateText(lowest.value)}.`);
  const caption = `Cash through ${moneyDate(last.date)}. Reserve ${moneyText(reserveMinor)}.` +
    (decision ? ` Cash low used for the allowance ${forecastEstimateText(decision.minimumMinor)} on ${moneyDate(decision.date)}, ${bracketDescription.toLowerCase()}. Safe to spend ${spendingCeilingText(decision.amountMinor)}.` : '') +
    [...overflowsInCaption, ...lowsInCaption].map(value => ' ' + value).join('');

  return <figure className="money-cash-figure">
    <div className="money-cash-scroll" ref={scroller} role={width > available ? 'region' : undefined}
      aria-label={width > available ? 'Scrollable cash forecast' : undefined} tabIndex={width > available ? 0 : undefined}>
      <div className="money-cash-plot" style={{ width }}>
        <svg ref={plot} className="money-cash-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}
          role="img" aria-labelledby={`${id}-title`}>
          <title id={`${id}-title`}>{caption}</title>
          <defs><clipPath id={`${id}-clip`}><rect x={left} y={top} width={right - left} height={bottom - top}/></clipPath></defs>
          <path d={`M${left},${top}V${bottom}H${right}${dateLabels.map((_, index) => `M${x(index)},${bottom}v3`).join('')}`} className="money-cash-axis"/>
          <g clipPath={`url(#${id}-clip)`}>
            {onDay && reserveY < bottom && <rect className="money-cash-reserve-zone" x={left} y={reserveY} width={right - left} height={bottom - reserveY}/>}
            {dayBounds.map(({ start, end }, index) => daysBelowReserve[index] &&
              <rect key={points[index].date} className="money-cash-reserve-day" data-below-reserve={points[index].date}
                x={start} y={top} width={end - start} height={bottom - top}/>)}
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
          {reserveMinor !== 0 && <text x={left + 5} y={bottom - 4} className="money-cash-axis-label">₹0</text>}
          <text x={left + 6} y={reserveLabelY} className="money-cash-reserve-label">Reserve {moneyText(reserveMinor)}</text>
          {openingMinor !== undefined && (openingMinor < 0 ? <g className="money-cash-negative">
            <path d={arrowPath(left, bottom + 3, 'down')} className="money-cash-clip-arrow"/>
            <text x={left + 7} y={bottom + rowHeight} className="money-cash-clip-label">{forecastEstimateText(openingMinor)} now</text>
          </g> : <circle cx={left} cy={y(openingMinor)} r="3" className="money-cash-marker"/>)}
          {!preview && endValue !== undefined && !outsideScale(endValue) && <circle cx={xPoint(lastIndex)} cy={y(endValue)} r="3" className="money-cash-marker"/>}
          {eventPositions.map(point => <g key={point.date}>
            <title>{point.group.map(event => `${event.label} ${eventAmountText(event)}`).join(', ')}</title>
            {!point.edge && <circle cx={point.x} cy={point.y} r={point.group.every(event => event.cardDue) ? 3 : 4} className="money-cash-marker"/>}
          </g>)}
          {decision && lowIndex >= 0 && <g>
            <path data-cash-bracket={decision.date} d={`M${bracketX - 3},${yMarker(decision.minimumMinor)}H${bracketX + 3}M${bracketX},${yMarker(decision.minimumMinor)}V${reserveY}M${bracketX - 3},${reserveY}H${bracketX + 3}`} className="money-cash-bracket"/>
            {lowEdge === undefined && <circle cx={bracketX} cy={y(decision.minimumMinor)} r="4.5" className="money-cash-decision"/>}
            {lowEdge && !below.some(({ lowest }) => lowEdge === 'down' && lowest.date === decision.date) &&
              !above.some(({ firstHigh }) => lowEdge === 'up' && firstHigh.date === decision.date) &&
              <path className={`money-cash-clip-arrow ${lowEdge === 'down' ? 'money-cash-negative' : 'money-cash-overflow-up'}`}
                d={arrowPath(bracketX, yMarker(decision.minimumMinor), lowEdge)}/>}
            <text x={bracketX + (bracketNearStart ? 7 : -7)} y={bracketLabelY}
              textAnchor={bracketNearStart ? 'start' : 'end'} className="money-cash-bracket-label">{bracketLabel}</text>
          </g>}
          {above.map(({ key, firstHigh, lastHigh }, index) => <g key={`above-${key}`} className="money-cash-overflow-up">
            <path className="money-cash-clip-arrow" d={arrowPath(edgeX(firstHigh, key, 'up'), top, 'up')}/>
            <text x={right} y={(index + 1) * rowHeight} textAnchor="end" className="money-cash-clip-label">
              ↑ {plotAmount(firstHigh.value)} {moneyDate(firstHigh.date, true)}
              {lastHigh && lastHigh.index !== firstHigh.index && ` · ${plotAmount(lastHigh.value)} ${moneyDate(lastHigh.date, true)}`}
              {key === 'delayed' && ' if late'}
            </text>
          </g>)}
          {below.map(({ key, firstLow, lowest }, index) => <g key={`below-${key}`} className="money-cash-overflow-down money-cash-negative">
            <path className="money-cash-clip-arrow" d={arrowPath(edgeX(firstLow, key, 'down'), bottom + 3, 'down')}/>
            <text x={right} y={bottom + (index + 1 + negativeOpening) * rowHeight}
              textAnchor="end" className="money-cash-clip-label">↓ {forecastEstimateText(lowest.value)} {key === 'delayed' ? 'if late' : plotDate(lowest.date)}</text>
          </g>)}
          {dateLabels.map((label, index) => <text key={index === 0 && firstIndex ? 'opening' : points[index - firstIndex].date}
            data-cash-date={index === 0 && firstIndex ? 'opening' : points[index - firstIndex].date}
            x={x(index)} y={dateY + (stagger && index % 2 ? rowHeight : 0)} textAnchor="middle"
            visibility={thinned.has(index) ? 'hidden' : undefined} className="money-cash-axis-label">{label}</text>)}
          {hasDelayedEnd && <text x={right} y={height - 4} textAnchor="end" className="money-cash-delayed-end">
            Delayed {forecastEstimateText(last.delayed)} on {moneyDate(last.date)}
          </text>}
        </svg>
        {onDay && <div ref={dayTargets} className="money-cash-day-targets" role="group" aria-label="Inspect a forecast day">
          {dayBounds.map(({ start, end }, index) => {
            const point = points[index];
            return <button key={point.date} type="button" className="money-cash-day-target" aria-haspopup="dialog"
              aria-label={`Cash on ${moneyDate(point.date)}${daysBelowReserve[index] ? ', below reserve' : ''}`}
              style={{ left: start, width: end - start, top, height: bottom - top }} tabIndex={index === activeIndex ? 0 : -1}
              onKeyDown={event => moveDay(event, index)} onClick={() => { setActiveDay(point.date); onDay(point.date); }}/>;
          })}
        </div>}
        {onEvent && eventPositions.map((point, index) => <button key={point.date} type="button" className="money-cash-marker-button"
          style={{ width: markerWidth[index], left: markerOffset(point.x, width, markerWidth[index]), top: markerOffset(point.y, height) }}
          aria-description={point.edge === 'up' ? 'Above the plotted range' : point.edge === 'down' ? 'Below the plotted range' : undefined}
          aria-label={`Cash events on ${moneyDate(point.date)}`} aria-haspopup="dialog" onClick={() => onEvent(point.date)}/>)}
      </div>
    </div>
    {(delayedCenter || expectedRange || delayedRange || daysBelowReserve.some(Boolean)) && <figcaption className="money-cash-legend">
        {expectedCenter && <span className="money-cash-key">{expectedIncome ? 'Income on time' : 'Projected cash'}</span>}
        {delayedCenter && <span className="money-cash-key money-cash-key-delayed">Income delayed</span>}
        {(expectedRange || delayedRange) && <span className="money-cash-key money-cash-key-range">{certainty}% range<span className="v7-sr-only"> within each scenario</span></span>}
        {daysBelowReserve.some(Boolean) &&
          <span className="money-cash-key money-cash-key-below">Below reserve</span>}
    </figcaption>}
  </figure>;
}

function eventAmountText(event: CashEventItem) {
  if (!event.estimated) return moneyText(event.amountMinor, { signed: true });
  const text = forecastEstimateText(event.amountMinor, true);
  return text.startsWith('≈ ') || text === '—' ? text : `≈ ${text}`;
}

export function CashEventTotal({ event }: { event: CashEventItem }) {
  const { hidden } = useMoneyPrivacy();
  return hidden ? <Amount minor={event.amountMinor}/> : <span className="money-number">{eventAmountText(event)}</span>;
}
