import { Clock3, Package, ShoppingBasket } from 'lucide-react';
import { scaleLinear } from 'd3-scale';
import { line } from 'd3-shape';
import { useId } from 'react';
import type { SupplyItem, SupplyObservation } from '../../data/money/contract';
import { useMoneySupplyHistory } from '../../data/money/queries';
import { Grade, MoneyError, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { moneyDate, moneyText } from './format';

const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const levelNames = { enough: 'Enough', low: 'Low', out: 'Out' };
const sources = { reported: 'You reported', receipt: 'Receipt', sync: 'Sync' };
const quantity = (value: string) => value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const reading = (row: SupplyObservation) => row.kind === 'count' || row.kind === 'level';

function observationTitle(row: SupplyObservation, unit: string): string {
  if (row.levelState) return levelNames[row.levelState];
  const value = quantity(row.quantity);
  if (value === null) return 'Quantity unknown';
  const amount = `${format.format(value)} ${unit}`;
  if (row.kind === 'purchase') return `${amount} bought`;
  if (row.kind === 'use') return `${amount} used`;
  if (row.kind === 'waste') return `${amount} discarded`;
  return amount;
}

function StockChart({ item, today, history }: { item: SupplyItem; today: string; history: SupplyObservation[] }) {
  const { hidden } = useMoneyPrivacy();
  const titleId = useId();
  const readings = new Map<string, { on: string; amount: number; estimated: boolean }>();
  for (const row of [...history].reverse()) {
    if (!reading(row) || !Number.isFinite(Date.parse(row.on))) continue;
    const amount = row.levelState === 'out' ? 0 : !row.levelState ? quantity(row.quantity) : null;
    if (amount !== null) readings.set(row.on, { on: row.on, amount, estimated: false });
  }
  const current = quantity(item.estimatedQuantity);
  const currentEstimate = current !== null && item.grade === 'estimated';
  const range = currentEstimate ? item.levelEstimate : undefined;
  if (currentEstimate) readings.set(today, { on: today, amount: current, estimated: true });
  const points = [...readings.values()].sort((first, second) => first.on.localeCompare(second.on));
  if (points.length < 2 && !range) return null;
  if (hidden) return <ShowAmounts>Show stock history chart</ShowAmounts>;
  const first = Date.parse(points[0].on), last = Date.parse(points[points.length - 1].on);
  const x = scaleLinear().domain(first === last ? [first - 86_400_000, last + 86_400_000] : [first, last]).range([12, 308]);
  const y = scaleLinear().domain([0, Math.max(1, range?.high ?? 0, ...points.map(point => point.amount))]).range([65, 8]);
  const path = line<typeof points[number]>().x(point => x(Date.parse(point.on))).y(point => y(point.amount));
  const rangeX = x(Date.parse(today));
  const summary = `${item.label} stock, ${moneyDate(points[0].on)} to ${moneyDate(points[points.length - 1].on)}.` +
    (currentEstimate ? ` Estimated now ${format.format(current)} ${item.unit}.` : '') +
    (range ? ` Estimated range ${format.format(range.low)} to ${format.format(range.high)} ${item.unit}.` : '');
  return <figure className="money-chart">
    <svg className="money-fan" width="100%" viewBox="0 0 320 74" role="img" aria-labelledby={titleId}>
      <title id={titleId}>{summary}</title>
      {range && <rect className="money-fan-outer" x={rangeX - 5} y={y(range.high)} width="10" height={Math.max(2, y(range.low) - y(range.high))}/>}
      <path className="money-fan-median" fill="none" d={path(points) ?? undefined}/>
      {points.map(point => <circle key={point.on} className={point.estimated ? 'money-chart-low' : 'money-chart-income'}
        cx={x(Date.parse(point.on))} cy={y(point.amount)} r={point.estimated ? 3.5 : 2.5}/>) }
    </svg>
    <figcaption className="money-meta">Recorded quantities{currentEstimate ? ' and today’s estimate' : ''}{range ? ' with its range' : ''}</figcaption>
  </figure>;
}

export function SupplyHistory({ item, today }: { item: SupplyItem; today: string }) {
  const query = useMoneySupplyHistory(item.id);
  const history = query.data ?? [];
  const latest = history.find(row => reading(row) && row.on === item.observedOn);
  const rest = history.filter(row => row.id !== latest?.id);
  const last = item.levelState ? levelNames[item.levelState] : item.quantity === '' ? 'Quantity unknown' : `${format.format(Number(item.quantity))} ${item.unit}`;
  const discarded = item.expiresOn ? history.reduce((total, row) => row.kind === 'waste' && row.on <= today &&
    (Date.parse(today) - Date.parse(row.on)) / 86_400_000 < 30 ? total + (quantity(row.quantity) ?? 0) : total, 0) : 0;
  return <>
    <MoneySection title="Last observation"><div className="v7-card money-list">
      <MoneyRow title={<PrivateText>{latest ? observationTitle(latest, item.unit) : last}</PrivateText>}
        meta={latest ? `${moneyDate(latest.on)} · ${sources[latest.source]}` : moneyDate(item.observedOn)} leading={<Package/>}
        trailing={(!latest || latest.source === 'reported') && <Grade grade="reported"/>}/>
    </div></MoneySection>
    <MoneySection title="Stock history">
      {query.isLoading && <p role="status" className="money-meta">Loading observations…</p>}
      {query.isError && <MoneyError>Could not load stock history.</MoneyError>}
      <StockChart item={item} today={today} history={history}/>
      {discarded > 0 && <p className="money-meta"><PrivateText>{`${format.format(discarded)} ${item.unit} discarded among recent observations`}</PrivateText></p>}
      {!!rest.length && <div className="v7-card money-list">{rest.map(row => <MoneyRow key={row.id}
        title={<PrivateText>{observationTitle(row, item.unit)}</PrivateText>}
        meta={<>{moneyDate(row.on)} · {sources[row.source]}{row.unitPriceMinor !== undefined && row.unitPriceMinor !== null &&
          <> · <PrivateText>{`${moneyText(row.unitPriceMinor)} per ${item.unit}`}</PrivateText></>}</>}
        leading={row.kind === 'purchase' ? <ShoppingBasket/> : <Clock3/>}
        to={row.entryId ? `/money/spend/e/${row.entryId}` : undefined}/>)}</div>}
      {!query.isLoading && !query.isError && !rest.length && <p className="money-meta">No earlier stock observations.</p>}
    </MoneySection>
  </>;
}
