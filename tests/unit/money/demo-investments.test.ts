import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { investmentValue } from '../../../src/data/money/demo-investments';
import { makeMoneyCommand } from '../../../src/data/money/value';

describe('Money demo investment journal', () => {
  afterEach(() => vi.useRealTimers());
  it('uses exact decimal half-even pricing', () => {
    expect(investmentValue('1', '10.005')).toBe(1000);
    expect(investmentValue('1', '10.015')).toBe(1002);
    expect(investmentValue('3.007', '100.005')).toBe(30072);
    expect(() => investmentValue('10000000000000', '10000000000000')).toThrow();
  });
  it('posts cash once, allocates FIFO charges and rolls back an oversell atomically', async () => {
    vi.useFakeTimers(); vi.setSystemTime('2026-11-29T12:00:00Z');
    const api = createDemoMoneyApi({ firstUse: true });
    const bank = makeMoneyCommand('money_accounts', 'create', { kind: 'bank', label: 'Cash settlement', openingBalanceMinor: 1_000_000, openingOn: '2026-11-01' });
    const broker = makeMoneyCommand('money_accounts', 'create', { kind: 'investment', label: 'Broker', openingBalanceMinor: 0 });
    expect((await api.command(bank)).status).toBe('applied'); expect((await api.command(broker)).status).toBe('applied');
    const holding = makeMoneyCommand('invest_holdings', 'create', { accountId: broker.target.id, instrumentId: crypto.randomUUID(), label: 'Example holding', kind: 'stock', assetClass: 'equity', units: '0', price: '100', costMinor: 0, valueMinor: 0 });
    expect((await api.command(holding)).status).toBe('applied');
    const buy = makeMoneyCommand('invest_trades', 'record_trade', { holdingId: holding.target.id, cashAccountId: bank.target.id, tradeOn: '2026-11-28', side: 'buy', units: '3', price: '100', feeMinor: 3 });
    expect((await api.command(buy)).status).toBe('applied');
    await api.command(buy);
    expect((await api.snapshot()).accounts.find(row => row.id === bank.target.id)?.balanceMinor).toBe(969997);
    const sell = makeMoneyCommand('invest_trades', 'record_trade', { holdingId: holding.target.id, cashAccountId: bank.target.id, tradeOn: '2026-11-29', side: 'sell', units: '1', price: '150', feeMinor: 1 });
    expect((await api.command(sell)).status).toBe('applied');
    const report = await api.investReport(holding.target.id);
    expect(report.complete).toBe(true); expect(report.trades).toHaveLength(2);
    expect(report.lots[0]).toMatchObject({ unitsRemaining: '2', costMinor: 20002 });
    expect(report.disposals[0]).toMatchObject({ units: '1', costMinor: 10001, proceedsMinor: 14999, gainMinor: 4998 });
    const before = await api.snapshot();
    const rejected = await api.command(makeMoneyCommand('invest_trades', 'record_trade', { ...sell.patch, units: '3' }));
    expect(rejected.status).toBe('rejected'); expect(await api.snapshot()).toEqual(before);
    expect((await api.investReport(holding.target.id)).disposals).toEqual(report.disposals);
    for (const entry of before.entries) expect(entry.postings.reduce((sum, posting) => sum + posting.amountMinor, 0)).toBe(0);
  });
  it('values a first historical trade at the actual trade date and preserves the report range', async () => {
    vi.useFakeTimers(); vi.setSystemTime('2026-11-29T12:00:00Z');
    const api = createDemoMoneyApi({ firstUse: true });
    const bank = makeMoneyCommand('money_accounts', 'create', { kind: 'bank', label: 'Cash settlement', openingBalanceMinor: 1_000_000, openingOn: '2026-11-01' });
    const broker = makeMoneyCommand('money_accounts', 'create', { kind: 'investment', label: 'Broker', openingBalanceMinor: 0 });
    await api.command(bank); await api.command(broker);
    const preview = await api.previewInvestmentImport({
      kind: 'tradebook', accountId: broker.target.id, cashAccountId: bank.target.id, asOfOn: '2026-11-20', fileHash: 'd'.repeat(64),
      payload: { trades: [{ id: 'history-1', isin: 'INE002A01018', symbol: 'RELIANCE', exchange: 'NSE', side: 'BUY', on: '2026-11-08',
        units: 3, priceMinor: 10000, feeMinor: 3, netMinor: 30003 }] },
    });
    expect(preview.status).toBe('parsed');
    expect((await api.command(makeMoneyCommand('invest_import_batches', 'commit', {}, preview.id, preview.version))).status).toBe('applied');
    const [holding] = (await api.snapshot()).holdings;
    expect(holding).toMatchObject({ assetClass: 'equity', units: '3', price: '100', valueMinor: 30000, asOf: '2026-11-08T12:00:00.000Z' });
    const report = await api.investReport(holding.id);
    expect(report.toOn).toBe('2026-11-29');
    expect(report.trades).toHaveLength(1);
  });
  it('keeps dividends and matched switches as cash-flow evidence without reposting bank cash', async () => {
    vi.useFakeTimers(); vi.setSystemTime('2026-11-29T12:00:00Z');
    const api = createDemoMoneyApi({ firstUse: true });
    const account = makeMoneyCommand('money_accounts', 'create', { kind: 'investment', label: 'CAS account', openingBalanceMinor: 0 });
    await api.command(account);
    const before = await api.snapshot();
    const preview = await api.previewInvestmentImport({ kind: 'cas', accountId: account.target.id, fileHash: 'e'.repeat(64), asOfOn: '2026-11-28',
      payload: { folios: [
        { isin: 'INF000000001', label: 'Fund A', openingUnits: 0, closingUnits: 9, navMinor: 1000, valuationMinor: 9000, transactions: [
          { on: '2026-10-01', kind: 'buy', amountMinor: 10000, units: 10, navMinor: 1000 },
          { on: '2026-11-01', kind: 'dividend', amountMinor: 1000, units: 0, navMinor: 1000 },
          { on: '2026-11-01', kind: 'reinvest', amountMinor: 1000, units: 1, navMinor: 1000 },
          { on: '2026-11-10', kind: 'dividend', amountMinor: 200, units: 0, navMinor: 1000 },
          { on: '2026-11-14', kind: 'switch_out', amountMinor: -2000, units: -2, navMinor: 1000 },
        ] },
        { isin: 'INF000000002', label: 'Fund B', openingUnits: 0, closingUnits: 2, navMinor: 1000, valuationMinor: 2000, transactions: [
          { on: '2026-11-14', kind: 'switch_in', amountMinor: 2000, units: 2, navMinor: 1000 },
        ] },
      ] } });
    expect(preview.status).toBe('parsed');
    const commit = makeMoneyCommand('invest_import_batches', 'commit', {}, preview.id, preview.version);
    expect((await api.command(commit)).status).toBe('applied');
    await api.command(commit);
    const report = await api.investReport();
    expect(report.complete).toBe(true);
    expect(report.cashFlows).toHaveLength(6);
    expect(report.coverage.portfolioCashflowsComplete).toBe(true);
    expect(report.cashFlows?.filter(flow => flow.kind.startsWith('switch')).map(flow => flow.portfolioFlowMinor)).toEqual([0, 0]);
    expect(report.cashFlows?.find(flow => flow.kind === 'reinvest')).toMatchObject({ unitsDelta: '1', holdingFlowMinor: 0, portfolioFlowMinor: 0 });
    expect(report.cashFlows?.find(flow => flow.on === '2026-11-10')).toMatchObject({ holdingFlowMinor: -200, portfolioFlowMinor: -200 });
    expect((await api.snapshot()).entries).toEqual(before.entries);
  });
});

it('keeps failed receipt proofs uncommittable and never treats a receipt as a second expense', async () => {
  const api = createDemoMoneyApi();
  const before = await api.snapshot();
  const expense = before.entries.find(entry => entry.kind === 'expense')!;
  const good = await api.previewReceipt({ fileHash: 'a'.repeat(64), merchantText: 'Example merchant', issuedOn: expense.valueOn,
    totalMinor: -expense.amountMinor, lines: [{ nameText: 'Goods', lineMinor: -expense.amountMinor }] });
  expect(good.proofs[0].passed).toBe(true);
  const commit = makeMoneyCommand('money_receipts', 'commit', { entryId: expense.id }, good.id, good.version);
  expect((await api.command(commit)).status).toBe('applied'); await api.command(commit);
  expect((await api.snapshot()).entries).toHaveLength(before.entries.length);
  const bad = await api.previewReceipt({ fileHash: 'b'.repeat(64), merchantText: 'Example merchant', issuedOn: expense.valueOn,
    totalMinor: 10000, lines: [{ nameText: 'Goods', lineMinor: 9000 }] });
  expect(bad.status).toBe('failed');
  expect((await api.command(makeMoneyCommand('money_receipts', 'commit', {}, bad.id, bad.version))).status).toBe('rejected');
});
