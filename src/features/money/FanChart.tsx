import { ChartSpline } from 'lucide-react';
import { scaleLinear } from 'd3-scale';
import { area, line } from 'd3-shape';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useMotionReduced } from '../../ui/v7/effects';
import { durations } from '../../ui/v7/motion';
import { ShowAmounts, useMoneyPrivacy } from './components';
import { moneyDate, moneyText } from './format';

export type CashPoint = { date: string; q05: number; q25?: number; q50: number; q75?: number; q95: number };
export type CashChart = {
  points: readonly CashPoint[];
  reserveMinor: number;
  lowest?: { date: string; amountMinor: number } | null;
  income?: { date: string; amountMinor: number; label: string } | null;
};

function cashAxis(points: readonly CashPoint[], reserve: number, low: number | undefined, top: number, bottom: number) {
  const min = Math.min(0, reserve, low ?? Infinity, ...points.map(point => point.q05));
  const max = Math.max(min + 1, reserve, low ?? -Infinity, ...points.map(point => point.q95));
  const jump = points.reduce((largest, point, index) => index > 0 && point.q50 - points[index - 1].q50 > largest.amount
    ? { at: index, amount: point.q50 - points[index - 1].q50 } : largest, { at: 0, amount: 0 });
  const lower = Math.max(reserve, ...points.slice(0, jump.at).map(point => point.q95));
  const upper = Math.min(...points.slice(jump.at).map(point => point.q50));
  const broken = jump.at > 0 && upper > lower && jump.amount > 3 * Math.max(lower - min, max - upper);
  if (!broken) {
    const y = scaleLinear().domain([min, max]).range([bottom, top]);
    return { y, ticks: [min, max], broken: false, lower, upper };
  }
  const middle = top + (bottom - top) * .36;
  const y = scaleLinear().domain([min, lower, upper, max]).range([bottom, middle + 5, middle - 5, top]);
  return { y, ticks: [min, lower, upper, max], broken: true, lower, upper };
}

function axisAmount(minor: number): string {
  const rupees = Math.abs(minor) / 100;
  return rupees >= 1000 && rupees < 100_000
    ? `${minor < 0 ? '−' : ''}₹${Math.round(rupees / 1000)}k`
    : moneyText(minor, { compact: true });
}

const pathNumber = /-?\d+(?:\.\d+)?/g;
const bandNames = ['outer', 'inner', 'median'] as const;
type Band = typeof bandNames[number];
type BandPaths = Partial<Record<Band, string>>;

function CashBands({ alignment, outer, inner, median }: BandPaths & { alignment: string }) {
  const reduced = useMotionReduced();
  const plot = useRef<SVGGElement>(null);
  const lastDrawn = useRef<{ alignment: string; paths: BandPaths } | null>(null);
  useLayoutEffect(() => {
    const paths = { outer, inner, median };
    const prior = lastDrawn.current;
    const node = plot.current;
    if (!node) return;
    const draw = (frame: BandPaths) => {
      lastDrawn.current = { alignment, paths: frame };
      for (const band of bandNames) if (frame[band]) node.querySelector(`[data-cash-band="${band}"]`)?.setAttribute('d', frame[band]!);
    };
    if (reduced || typeof requestAnimationFrame !== 'function' || prior?.alignment !== alignment ||
        bandNames.every(band => paths[band] === prior.paths[band])) { draw(paths); return; }
    const tweens = bandNames.flatMap(band => {
      const start = prior.paths[band], end = paths[band];
      if (!start || !end || start === end) return [];
      const from = [...start.matchAll(pathNumber)].map(match => Number(match[0]));
      const to = [...end.matchAll(pathNumber)].map(match => Number(match[0]));
      return from.length === to.length ? [{ band, end, from, to }] : [];
    });
    if (!tweens.length) { draw(paths); return; }
    const duration = durations.base * 1000;
    let started: number | undefined;
    let animation = 0;
    draw({ ...paths, ...Object.fromEntries(tweens.map(({ band }) => [band, prior.paths[band]])) });
    function step(now: number) {
      started ??= now;
      const progress = duration > 0 ? Math.min(1, (now - started) / duration) : 1;
      if (progress === 1) { draw(paths); return; }
      const ease = 1 - (1 - progress) ** 3;
      const frame: BandPaths = { ...paths };
      for (const tween of tweens) {
        let index = 0;
        frame[tween.band] = tween.end.replace(pathNumber, () => {
          const value = tween.from[index] + (tween.to[index] - tween.from[index]) * ease;
          index++;
          return String(Math.round(value * 1000) / 1000);
        });
      }
      draw(frame);
      animation = requestAnimationFrame(step);
    }
    animation = requestAnimationFrame(step);
    return () => cancelAnimationFrame(animation);
  }, [alignment, outer, inner, median, reduced]);
  return <g ref={plot}>
    {outer && <path d={outer} data-cash-band="outer" className="money-fan-outer"/>}
    {inner && <path d={inner} data-cash-band="inner" className="money-fan-inner"/>}
    <path d={median} data-cash-band="median" fill="none" className="money-fan-median"/>
  </g>;
}

export function FanChart({ chart, large = false }: { chart: CashChart; large?: boolean }) {
  const { hidden } = useMoneyPrivacy();
  const descriptionId = useId();
  const { points, reserveMinor, lowest, income } = chart;
  const plot = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(360);
  const visible = !hidden && points.length > 0;
  useLayoutEffect(() => {
    const node = plot.current;
    if (!visible || !node) return;
    const measure = () => {
      const measured = Math.round(node.getBoundingClientRect().width);
      if (measured > 0) setWidth(Math.max(195, measured));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  if (!points.length) return <div className="v7-card money-chart-empty"><ChartSpline aria-hidden="true"/><p>Cash forecast unavailable.</p></div>;
  if (hidden) return <div className={`v7-card money-chart-empty${large ? ' money-chart-large' : ''}`}><ChartSpline aria-hidden="true"/><ShowAmounts>Show cash forecast</ShowAmounts></div>;

  const height = large ? 226 : 148;
  const left = 9, right = width - 52, top = 18, bottom = height - 25;
  const x = scaleLinear().domain([0, Math.max(1, points.length - 1)]).range([left, right]);
  const { y, ticks, broken, lower, upper } = cashAxis(points, reserveMinor, lowest?.amountMinor, top, bottom);
  const outer = area<CashPoint>().x((_, index) => x(index)).y0(point => y(point.q05)).y1(point => y(point.q95));
  const hasOuter = points.some(point => point.q05 !== point.q95);
  const hasInner = points.every(point => point.q25 != null && point.q75 != null);
  const inner = area<CashPoint>().x((_, index) => x(index)).y0(point => y(point.q25 ?? point.q50)).y1(point => y(point.q75 ?? point.q50));
  const median = line<CashPoint>().x((_, index) => x(index)).y(point => y(point.q50));
  const lowIndex = lowest ? points.findIndex(point => point.date === lowest.date) : -1;
  const incomeIndex = income ? points.findIndex(point => point.date === income.date) : -1;
  const reserveY = y(reserveMinor);
  const lowX = x(Math.max(0, lowIndex));
  const lowY = y(lowest?.amountMinor ?? reserveMinor);
  const lowLabelY = Math.min(bottom - 6, Math.max(reserveY, lowY) + 17);
  const leftOfLowLabel = lowX < left + (right - left) / 2 + 30;
  const lowLabelX = leftOfLowLabel ? lowX + 8 : lowX - 8;
  const tickCount = Math.min(7, Math.max(2, Math.floor((right - left) / 40)));
  const lastIndex = points.length - 1;
  const tickIndices = new Set(Array.from({ length: tickCount }, (_, index) => Math.round(index * lastIndex / (tickCount - 1))));
  const visibleDates = points.map((point, index) => ({ ...point, index })).filter(point => tickIndices.has(point.index));
  const lowestLabel = lowest ? `Lowest ${moneyDate(lowest.date, true)} · ${moneyText(lowest.amountMinor)}` : '';
  const incomeLabel = income ? `${income.label} ${moneyDate(income.date, true)} ≈ ${moneyText(income.amountMinor, { signed: true })}` : '';
  const summary = [
    `Projected cash from ${moneyDate(points[0].date)} to ${moneyDate(points[points.length - 1].date)}.`,
    !hasOuter ? 'The line shows one forecast path.' : hasInner ? 'The light band shows the 90% range and the dark band shows the 50% range around the median.' : 'The band shows the 90% range around the median.',
    `Protected reserve ${moneyText(reserveMinor)}.`, lowestLabel ? `${lowestLabel}.` : '', incomeLabel ? `${incomeLabel}.` : '',
    broken ? 'The cash axis compresses the gap around the expected increase.' : '',
  ].filter(Boolean).join(' ');

  return <figure className={`v7-card money-chart${large ? ' money-chart-large' : ''}`}>
    <svg ref={plot} className="money-fan" width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={descriptionId}>
      <title id={descriptionId}>{summary}</title>
      <line x1={left} x2={left} y1={top} y2={bottom} className="money-chart-axis"/>
      {broken && <rect x={left + 1} y={y(upper)} width={right - left - 1} height={y(lower) - y(upper)} className="money-chart-gap"/>}
      <CashBands alignment={`${width}:${height}:${points.map(point => point.date).join(',')}`}
        outer={hasOuter ? outer(points) ?? undefined : undefined} inner={hasInner ? inner(points) ?? undefined : undefined}
        median={median(points) ?? undefined}/>
      <line x1={left} x2={right} y1={reserveY} y2={reserveY} className="money-chart-reserve"/>
      <text x={left + 4} y={Math.min(bottom - 2, reserveY + 14)} className="money-chart-reserve-label">Reserve {moneyText(reserveMinor, { compact: true })}</text>
      {ticks.map((tick, index) => <text key={index} x={right + 12} y={y(tick) + (broken && tick === upper ? -1 : 4)} className="money-chart-label">{axisAmount(tick)}</text>)}
      {broken && <path d={`M${right + 2},${y(lower)}l7,-5m-7,0l7,-5`} className="money-chart-axis"/>}
      {incomeIndex >= 0 && <g>
        <line x1={x(incomeIndex)} x2={x(incomeIndex)} y1={bottom - 8} y2={bottom} className="money-chart-axis"/>
        <circle cx={x(incomeIndex)} cy={bottom - 8} r="2" className="money-chart-income"/>
      </g>}
      {lowest && lowIndex >= 0 && <g>
        <line x1={lowX} x2={lowLabelX} y1={lowY} y2={lowLabelY - 10} className="money-chart-axis"/>
        <circle cx={lowX} cy={lowY} r="4.5" className="money-chart-low"/>
        <text x={lowLabelX} y={lowLabelY} textAnchor={leftOfLowLabel ? 'start' : 'end'} className="money-chart-low-label">{lowestLabel}</text>
      </g>}
      {visibleDates.map(point => <text key={point.date} x={x(point.index)} y={height - 7} textAnchor={point.index === 0 ? 'start' : 'middle'} className="money-chart-label">{moneyDate(point.date, true)}</text>)}
    </svg>
    <figcaption className="v7-sr-only">{summary}</figcaption>
    {income && incomeIndex >= 0 && <p className="money-meta"><span aria-hidden="true">↗ </span>{incomeLabel}</p>}
    <details className="money-chart-table">
      <summary>Show as table</summary>
      <div className="money-scroll-table"><table><caption>Daily cash forecast</caption><thead><tr><th scope="col">Date</th><th scope="col">90% low</th>{hasInner && <th scope="col">50% low</th>}<th scope="col">Median</th>{hasInner && <th scope="col">50% high</th>}<th scope="col">90% high</th></tr></thead>
        <tbody>{points.map(point => <tr key={point.date}><th scope="row">{moneyDate(point.date)}</th>{(hasInner ? [point.q05, point.q25, point.q50, point.q75, point.q95] : [point.q05, point.q50, point.q95]).map((value, index) => <td key={index}>{moneyText(value)}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  </figure>;
}
