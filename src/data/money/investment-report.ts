import type { Holding, MoneyMinor } from './contract';
import { minor } from './value';

export type TaxClass = 'equity_stt' | 'specified_debt' | 'listed_other' | 'unlisted_other' | 'slab';
export interface InvestmentTrade {
  id: string; holdingId: string; on: string; side: 'buy' | 'sell'; units: string; price: string;
  grossMinor: MoneyMinor; feeMinor: MoneyMinor; netMinor: MoneyMinor;
}
export interface InvestmentLot {
  id: string; holdingId: string; acquiredOn: string; unitsRemaining: string; costMinor: MoneyMinor;
}
export interface InvestmentDisposal {
  id: string; holdingId: string; on: string; acquiredOn: string; units: string;
  costMinor: MoneyMinor; proceedsMinor: MoneyMinor; gainMinor: MoneyMinor; taxClass?: TaxClass;
}
export interface InvestmentPrice {
  instrumentId: string; on: string; price: string; source: 'amfi' | 'exchange' | 'index' | 'broker' | 'statement';
}
export interface InvestmentBenchmark {
  instrumentId: string; label: string; points: { on: string; level: number }[];
}
export interface InvestmentDisclosure {
  instrumentId: string; on: string; stocks: { stockId: string; label?: string; weight: number; sector?: string; size?: string }[];
}
export interface InvestmentHistory {
  assetClasses: Holding['assetClass'][];
  rows: { on: string; returns: number[]; cpi: number }[];
}
export interface InvestmentReport {
  asOf: string; fromOn: string | null; toOn: string; complete: boolean;
  trades: InvestmentTrade[]; lots: InvestmentLot[]; disposals: InvestmentDisposal[]; prices: InvestmentPrice[];
  benchmarks: InvestmentBenchmark[]; exposures: InvestmentDisclosure[]; history: InvestmentHistory | null;
  coverage: { truncated: boolean; includedHoldings: string[]; disclosureMonth: string | null };
}

type Row = Record<string, unknown>;
const object = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const array = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown) => typeof value === 'string' ? value : '';
const nullable = (value: unknown) => text(value) || null;
const money = (value: unknown) => minor(value);

export function emptyInvestmentReport(asOf: string): InvestmentReport {
  return { asOf, fromOn: null, toOn: asOf.slice(0, 10), complete: false, trades: [], lots: [], disposals: [], prices: [],
    benchmarks: [], exposures: [], history: null, coverage: { truncated: false, includedHoldings: [], disclosureMonth: null } };
}

export function normalizeInvestmentReport(value: unknown): InvestmentReport {
  const row = object(value), coverage = object(row.coverage);
  const asOf = text(row.asOf) || new Date().toISOString();
  const complete = (row.complete === true || coverage.tradesComplete === true || coverage.complete === true) && coverage.truncated !== true;
  const tradeRows = array(row.trades);
  const trades: InvestmentTrade[] = tradeRows.flatMap(trade => {
    if ((trade.side !== 'buy' && trade.side !== 'sell') || !trade.id || !trade.holdingId || !trade.on) return [];
    const grossMinor = money(trade.grossMinor), feeMinor = money(trade.feeMinor);
    return [{ id: String(trade.id), holdingId: String(trade.holdingId), on: String(trade.on), side: trade.side, units: String(trade.units), price: String(trade.price),
      grossMinor, feeMinor, netMinor: money(trade.netMinor ?? (trade.side === 'buy' ? grossMinor + feeMinor : grossMinor - feeMinor)) }];
  });
  const lots = array(row.lots).map(lot => ({ id: text(lot.id), holdingId: text(lot.holdingId), acquiredOn: text(lot.acquiredOn),
    unitsRemaining: String(lot.unitsRemaining ?? lot.quantityOpen ?? ''), costMinor: money(lot.costMinor) }));
  const legalClasses = new Set<string>(['equity_stt', 'specified_debt', 'listed_other', 'unlisted_other', 'slab']);
  const disposals = array(row.disposals).map(item => {
    const costMinor = money(item.costMinor), proceedsMinor = money(item.proceedsMinor);
    const taxClass = typeof item.taxClass === 'string' && legalClasses.has(item.taxClass) ? item.taxClass as TaxClass : undefined;
    return { id: text(item.id), holdingId: text(item.holdingId), on: text(item.on), acquiredOn: text(item.acquiredOn), units: String(item.units),
      costMinor, proceedsMinor, gainMinor: money(item.gainMinor ?? proceedsMinor - costMinor), taxClass };
  });
  const prices = array(row.prices).flatMap(quote => ['amfi', 'exchange', 'index', 'broker', 'statement'].includes(String(quote.source))
    ? [{ instrumentId: text(quote.instrumentId), on: text(quote.on ?? quote.priceOn), price: String(quote.price), source: quote.source as InvestmentPrice['source'] }]
    : []);
  const benchmarks = array(row.benchmarks).flatMap(benchmark => benchmark.instrumentId && benchmark.label ? [{ instrumentId: text(benchmark.instrumentId), label: text(benchmark.label),
    points: array(benchmark.points).map(point => ({ on: text(point.on), level: Number(point.level) })).filter(point => point.on && Number.isFinite(point.level) && point.level > 0) }] : []);
  const exposures = array(row.exposures).flatMap(exposure => {
    const instrumentId = text(exposure.instrumentId), on = text(exposure.on ?? exposure.disclosureOn);
    const stocks = array(exposure.stocks ?? exposure.exposures).map(stock => ({ stockId: text(stock.stockId), weight: Number(stock.weight),
      label: text(stock.label) || undefined, sector: text(stock.sector) || undefined, size: text(stock.size) || undefined }))
      .filter(stock => stock.stockId && Number.isFinite(stock.weight) && stock.weight > 0 && stock.weight <= 1);
    return instrumentId && on && stocks.length ? [{ instrumentId, on, stocks }] : [];
  });
  const historyRow = object(row.history);
  const allowedClasses = new Set(['equity', 'debt', 'gold', 'cash']);
  const assetClasses = Array.isArray(historyRow.assetClasses) ? historyRow.assetClasses.filter((item): item is Holding['assetClass'] => allowedClasses.has(item)) : [];
  const history = assetClasses.length ? { assetClasses, rows: array(historyRow.rows).filter(item => Array.isArray(item.returns) && item.returns.length === assetClasses.length)
    .map(item => ({ on: text(item.on), returns: (item.returns as unknown[]).map(Number), cpi: Number(item.cpi) })) } : null;
  return { asOf, fromOn: nullable(row.fromOn), toOn: text(row.toOn) || asOf.slice(0, 10), complete: complete && trades.length === tradeRows.length,
    trades, lots, disposals, prices, benchmarks, exposures, history,
    coverage: { truncated: coverage.truncated === true, includedHoldings: Array.isArray(coverage.includedHoldings) ? coverage.includedHoldings.filter((id): id is string => typeof id === 'string') : [],
      disclosureMonth: nullable(coverage.disclosureMonth) } };
}
