import type { Holding, MoneySnapshot } from './contract';
import type { InvestmentImportPreview, InvestmentImportRequest, InvestmentReport } from './investment-report';
import { proveCasFolio, proveDepositoryCas, proveEpfPassbook, proveTradebookTrade } from '../../../supabase/functions/_shared/money/investment-evidence';
import type { CasFolio, EpfMonth, TradebookRow } from '../../../supabase/functions/_shared/money/investment-evidence';
import { civilDate, cleanMoneyText, minor, moneyToday } from './value';
import { decimalText, investmentDecimal } from './demo-investments';

type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : [];
const numeric = (value: unknown) => { const number = Number(value); if (!Number.isFinite(number)) throw new Error('Missing or invalid investment number.'); return number; };
const priceText = (minorPrice: unknown) => (numeric(minorPrice) / 100).toFixed(10).replace(/\.?0+$/, '');
export interface DemoInvestmentImport { request: InvestmentImportRequest; preview: InvestmentImportPreview }
export interface DemoInvestmentImportStore { batches: DemoInvestmentImport[]; sourceKeys: string[] }

function casFolios(request: InvestmentImportRequest): CasFolio[] {
  return rows(request.payload.folios).map((folio, index) => ({ isin: String(folio.isin), scheme: cleanMoneyText(folio.label, 160), folio: `demo-section-${index}`,
    openingUnits: numeric(folio.openingUnits), closingUnits: numeric(folio.closingUnits), navMinor: numeric(folio.navMinor), valuationMinor: minor(folio.valuationMinor),
    transactions: rows(folio.transactions).map(transaction => ({ on: civilDate(String(transaction.on)), kind: transaction.kind as CasFolio['transactions'][number]['kind'],
      amountMinor: minor(transaction.amountMinor), units: numeric(transaction.units), navMinor: numeric(transaction.navMinor),
      ...(transaction.balanceUnits != null ? { balanceUnits: numeric(transaction.balanceUnits) } : {}), stampDutyMinor: minor(transaction.stampDutyMinor ?? 0) })) }));
}
function tradebook(request: InvestmentImportRequest): TradebookRow[] {
  return rows(request.payload.trades).map(row => ({ id: String(row.id), on: civilDate(String(row.on)), isin: String(row.isin), symbol: cleanMoneyText(row.symbol, 80),
    exchange: cleanMoneyText(row.exchange, 12), side: row.side as 'BUY' | 'SELL', units: numeric(row.units), priceMinor: numeric(row.priceMinor), feeMinor: minor(row.feeMinor), netMinor: minor(row.netMinor) }));
}
export function previewDemoInvestmentImport(request: InvestmentImportRequest, snapshot: MoneySnapshot, store: DemoInvestmentImportStore, now: string) {
  civilDate(request.asOfOn);
  if (request.asOfOn > moneyToday(snapshot.settings.timeZone) || !/^[a-f0-9]{64}$/.test(request.fileHash) || JSON.stringify(request).length > 600_000) throw new Error('Choose bounded evidence with a completed statement date.');
  const account = snapshot.accounts.find(account => account.id === request.accountId && !account.archived);
  if (!account || !['investment', 'epf', 'ppf', 'fd', 'rd', 'nps', 'sgb'].includes(account.kind) || request.kind === 'epf' && account.kind !== 'epf') throw new Error('Choose the account holding these investments.');
  if (request.kind === 'tradebook' && !snapshot.accounts.some(account => account.id === request.cashAccountId && !account.archived && ['bank', 'cash', 'wallet', 'upi_lite'].includes(account.kind))) throw new Error('Choose a settlement account.');
  const previous = store.batches.find(batch => batch.request.fileHash === request.fileHash);
  if (previous) {
    if (previous.request.accountId !== request.accountId || previous.request.kind !== request.kind ||
      previous.request.cashAccountId !== request.cashAccountId) throw new Error('This file was previewed for a different account or type.');
    return structuredClone(previous.preview);
  }
  const payload = request.payload;
  let proofs: InvestmentImportPreview['proofs'];
  if (request.kind === 'cas') {
    const folios = casFolios(request);
    if (!folios.length || folios.length > 250 || folios.some(folio => folio.transactions.length > 250 || folio.transactions.some(transaction => transaction.on > request.asOfOn))) throw new Error('Use up to 250 completed folios and transactions per folio.');
    proofs = folios.flatMap(proveCasFolio);
  } else if (request.kind === 'tradebook') {
    const trades = tradebook(request);
    if (!trades.length || trades.length > 250 || new Set(trades.map(trade => trade.id)).size !== trades.length || trades.some(trade => trade.on > request.asOfOn || !['BUY', 'SELL'].includes(trade.side))) throw new Error('Use up to 250 completed trades with distinct IDs.');
    proofs = trades.map(proveTradebookTrade);
  } else if (request.kind === 'depository') {
    const holdings = rows(payload.holdings).map(holding => ({ isin: String(holding.isin), units: numeric(holding.units), priceMinor: numeric(holding.priceMinor), valueMinor: minor(holding.valueMinor) }));
    if (!holdings.length || holdings.length > 250 || new Set(holdings.map(holding => holding.isin)).size !== holdings.length) throw new Error('Use up to 250 distinct holdings.');
    proofs = [proveDepositoryCas(holdings, minor(payload.totalMinor))];
  } else if (request.kind === 'epf') {
    const months = rows(payload.months);
    if (!months.length || months.length > 250 || months.some(month => `${month.month}-01` > request.asOfOn)) throw new Error('Use completed EPF months.');
    proofs = proveEpfPassbook({ openingEmployeeMinor: minor(payload.openingEmployeeMinor), openingEmployerMinor: minor(payload.openingEmployerMinor), months: months as unknown as EpfMonth[] }).proofs;
  } else throw new Error('Choose a supported investment import.');
  const preview: InvestmentImportPreview = { id: crypto.randomUUID(), version: 1, kind: request.kind, status: proofs.every(proof => proof.ok) ? 'parsed' : 'failed',
    proofs, createdAt: now, summary: { checkCount: proofs.length, fromBrowser: true, recordsLedgerCash: request.kind === 'tradebook' } };
  store.batches.push({ request: structuredClone(request), preview });
  return structuredClone(preview);
}

export function commitDemoInvestmentImport(batch: DemoInvestmentImport, snapshot: MoneySnapshot, report: InvestmentReport, store: DemoInvestmentImportStore, now: string,
  recordTrade: (holding: Holding, row: TradebookRow) => void) {
  if (batch.preview.status !== 'parsed' || batch.preview.proofs.some(proof => !proof.ok)) throw new Error('Resolve the document proofs before committing.');
  const request = batch.request;
  function holding(isin: string | null, label: string, kind: Holding['kind'], units: string, price: string, valueMinor: number,
    valuationOn = request.asOfOn): Holding {
    let found = snapshot.holdings.find(holding => holding.accountId === request.accountId && (isin ? holding.isin === isin : holding.kind === kind));
    if (!found) {
      found = { id: crypto.randomUUID(), version: 1, accountId: request.accountId, instrumentId: crypto.randomUUID(), label: cleanMoneyText(label, 160), kind,
        assetClass: kind === 'stock' ? 'equity' : kind === 'epf' ? 'debt' : 'cash',
        units, price, valueMinor, costMinor: 0, costKnown: false, grade: 'reported', asOf: `${valuationOn}T12:00:00.000Z`, isin };
      snapshot.holdings.push(found);
    } else if (found.units !== units && report.lots.some(lot => lot.holdingId === found!.id)) {
      snapshot.notices.push({ id: crypto.randomUUID(), label: 'Check investment units', detail: 'The document differs from recorded purchase lots. Reconcile trades before replacing the holding.', href: `/money/invest/h/${found.id}`, severity: 'warning' });
    } else if (valuationOn >= found.asOf.slice(0, 10)) {
      Object.assign(found, { units, price, valueMinor, grade: 'reported', asOf: `${valuationOn}T12:00:00.000Z`, version: found.version + 1 });
    }
    return found;
  }
  let recorded = 0, reused = 0;
  if (request.kind === 'tradebook') {
    for (const trade of tradebook(request).sort((a, b) => a.on.localeCompare(b.on))) {
      const key = `trade:${request.accountId}:${trade.id}`;
      if (store.sourceKeys.includes(key)) { reused++; continue; }
      const existing = snapshot.holdings.find(item => item.accountId === request.accountId && item.isin === trade.isin);
      const selected = existing ?? holding(trade.isin, trade.symbol, 'stock', '0', priceText(trade.priceMinor), 0, trade.on);
      if (selected.units === '0') selected.costKnown = true;
      recordTrade(selected, trade); store.sourceKeys.push(key); recorded++;
    }
  } else if (request.kind === 'cas') {
    const folios = casFolios(request), grouped = new Map<string, CasFolio[]>();
    for (const folio of folios) grouped.set(folio.isin, [...(grouped.get(folio.isin) ?? []), folio]);
    const allTransactions = folios.flatMap(folio => folio.transactions);
    report.cashFlows ??= [];
    for (const [isin, parts] of grouped) {
      const units = parts.reduce((sum, part) => sum + investmentDecimal(part.closingUnits), 0n), value = parts.reduce((sum, part) => minor(sum + part.valuationMinor), 0);
      const selected = holding(isin, parts[0].scheme, 'mutual_fund', decimalText(units), priceText(parts[0].navMinor), value);
      const counts = new Map<string, number>();
      for (const transaction of parts.flatMap(part => part.transactions).sort((a, b) => a.on.localeCompare(b.on))) {
        const semantic = JSON.stringify([request.accountId, isin, transaction.on, transaction.kind, transaction.units, transaction.amountMinor]);
        const ordinal = (counts.get(semantic) ?? 0) + 1; counts.set(semantic, ordinal);
        const key = `${semantic}:${ordinal}`;
        if (store.sourceKeys.includes(key)) { reused++; continue; }
        const feeMinor = transaction.stampDutyMinor ?? 0, netMinor = Math.abs(transaction.amountMinor), id = crypto.randomUUID();
        const sameAmountDay = (row: CasFolio['transactions'][number]) => row.on === transaction.on && Math.abs(row.amountMinor) === netMinor;
        const pairedSwitch = allTransactions.filter(row => sameAmountDay(row) && row.kind === 'switch_in').length === 1 &&
          allTransactions.filter(row => sameAmountDay(row) && row.kind === 'switch_out').length === 1;
        const holdingTransactions = parts.flatMap(part => part.transactions);
        const pairedReinvest = holdingTransactions.filter(row => sameAmountDay(row) && row.kind === 'dividend').length === 1 &&
          holdingTransactions.filter(row => sameAmountDay(row) && row.kind === 'reinvest').length === 1;
        const holdingFlowMinor = ['buy', 'switch_in'].includes(transaction.kind) ? netMinor :
          ['sell', 'switch_out'].includes(transaction.kind) ? -netMinor :
            transaction.kind === 'reinvest' || transaction.kind === 'dividend' && pairedReinvest ? 0 :
              transaction.kind === 'dividend' ? -netMinor : null;
        const portfolioFlowMinor = ['switch_in', 'switch_out'].includes(transaction.kind) ? pairedSwitch ? 0 : null : holdingFlowMinor;
        report.cashFlows.push({ id, holdingId: selected.id, on: transaction.on, kind: transaction.kind,
          unitsDelta: String(transaction.units), holdingFlowMinor, portfolioFlowMinor, source: 'reported_cas' });
        if (['buy', 'sell', 'switch_in', 'switch_out'].includes(transaction.kind)) {
          const side = transaction.units > 0 ? 'buy' : 'sell';
          report.trades.push({ id, holdingId: selected.id, on: transaction.on, side, units: String(Math.abs(transaction.units)),
            price: priceText(transaction.navMinor), feeMinor, grossMinor: minor(netMinor + (side === 'buy' ? -feeMinor : feeMinor)), netMinor });
        }
        store.sourceKeys.push(key); recorded++;
      }
    }
  } else if (request.kind === 'depository') {
    for (const row of rows(request.payload.holdings)) holding(String(row.isin), String(row.label), 'stock', String(row.units), priceText(row.priceMinor), minor(row.valueMinor));
  } else {
    const last = rows(request.payload.months).at(-1)!;
    const total = minor(minor(last.employeeClosingMinor) + minor(last.employerClosingMinor));
    holding(null, 'EPF balance', 'epf', String(total / 100), '1', total);
  }
  batch.preview.status = 'committed'; batch.preview.version++;
  batch.preview.summary = { ...batch.preview.summary, recorded, reused };
  report.asOf = now;
  const ownerToday = moneyToday(snapshot.settings.timeZone);
  if (report.toOn < ownerToday) report.toOn = ownerToday;
}
