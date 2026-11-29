import type { Account, Category, Entry, Holding, MoneySettings, MoneySnapshot, Posting } from './contract';
import { moneyFact } from './value';

export const MONEY_PERSONA_AS_OF = '2026-11-28T12:25:00.000Z';
export const moneyId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const DEFAULT_MONEY_SETTINGS: MoneySettings = {
  version: 1, currency: 'INR', timeZone: 'Asia/Kolkata', reserveMinor: 1_000_000,
  certainty: 95, horizonDays: 5, countExpectedIncome: true, blurAmounts: true,
  hideOnToday: false, retentionYears: 8, engine: 'simple', intakeEnabled: false,
};
export const DEFAULT_MONEY_CATEGORIES: Category[] = [
  ['Food & groceries', true], ['Chai & eating out', false], ['Transport', true], ['Rent', true],
  ['Utilities', true], ['Health', true], ['Stationery', false], ['Shopping', false],
  ['Subscriptions', false], ['Gifts', false], ['Salary', false], ['Other', false],
].map(([label, essential], index) => ({ id: moneyId(100 + index), label: String(label), essential: Boolean(essential) }));

export function emptyMoneySnapshot(mode: 'demo' | 'live', asOf = new Date().toISOString()): MoneySnapshot {
  return { asOf, watermark: `${mode}:0`, mode, settings: { ...DEFAULT_MONEY_SETTINGS },
    availableNow: moneyFact(0, asOf, 'missing'), investmentValue: moneyFact(0, asOf, 'missing'), safeToSpend: null,
    accounts: [], entries: [], categories: structuredClone(DEFAULT_MONEY_CATEGORIES), evidence: [],
    obligations: [], series: [], envelopes: [], policies: [], reservations: [], wishlist: [],
    supplies: [], holdings: [], goals: [], decisions: [], proposals: [], connections: [], imports: [],
    forecast: null, notices: [],
  };
}
export function buildMoneyPersona(): MoneySnapshot {
  const at = MONEY_PERSONA_AS_OF, snapshot = emptyMoneySnapshot('demo', at);
  const account = (n: number, label: string, kind: Account['kind'], amount: number, mask: string | null, coverage: string): Account => ({
    id: moneyId(n), version: 1, label, kind, balanceMinor: amount, availableMinor: kind === 'credit_card' ? null : amount,
    mask, currency: 'INR', liquidity: 'instant', includeInAvailable: true,
    grade: kind === 'cash' || kind === 'upi_lite' ? 'reported' : 'confirmed', asOf: at, coverage, archived: false,
    ...(kind === 'credit_card' ? { statementDay: 18, dueDay: 5 } : {}),
  });
  snapshot.accounts = [account(1, 'HDFC Savings', 'bank', 2_148_000, '42', 'Statement to 27 Nov · bank alerts'),
    account(2, 'ICICI card', 'credit_card', -621_000, '07', 'Statement + manual unbilled entries'),
    account(3, 'Cash', 'cash', 115_000, null, 'Your entries'), account(4, 'UPI Lite', 'upi_lite', 78_000, null, 'Your entries')];
  const spends = [
    { n: 21, account: 1, amount: -56_000, on: '2026-11-26', merchant: 'Campus stationery', category: 106 },
    { n: 22, account: 1, amount: -68_000, on: '2026-11-20', merchant: 'Notebooks', category: 106 },
    { n: 23, account: 1, amount: -154_500, on: '2026-11-27', merchant: 'Groceries', category: 100 },
    { n: 24, account: 3, amount: -12_000, on: '2026-11-28', merchant: 'Chai', category: 101 },
  ];
  const entry = (n: number, accountId: string, valueOn: string, amountMinor: number, kind: Entry['kind'], merchantText: string, categoryId: string | null): Entry => {
    const id = moneyId(n);
    const postings: Posting[] = [
      { id: moneyId(n * 10), entryId: id, accountId, bucket: null, amountMinor, currency: 'INR' },
      { id: moneyId(n * 10 + 1), entryId: id, accountId: null, bucket: kind === 'opening' ? 'opening_equity' : 'expense', amountMinor: -amountMinor, currency: 'INR' },
    ];
    return { id, version: 1, accountId, valueOn, amountMinor, kind, merchantText, noteText: '', categoryId,
      currency: 'INR', status: 'posted', grade: kind === 'opening' ? 'confirmed' : 'reported', createdAt: at, reversesEntryId: null, postings, splits: [] };
  };
  snapshot.entries = snapshot.accounts.map((row, index) => entry(10 + index, row.id, '2026-11-01',
    row.balanceMinor - spends.filter(spend => moneyId(spend.account) === row.id).reduce((sum, spend) => sum + spend.amount, 0), 'opening', 'Opening balance', null));
  snapshot.entries.push(...spends.map(row => entry(row.n, moneyId(row.account), row.on, row.amount, 'expense', row.merchant, moneyId(row.category))));
  snapshot.obligations = [
    { id: moneyId(301), version: 1, label: 'Electricity', amountMinor: 124_000, dueOn: '2026-11-30', kind: 'bill', autopay: true },
    { id: moneyId(302), version: 1, label: 'Mobile', amountMinor: 34_900, dueOn: '2026-12-02', kind: 'bill', autopay: false },
    { id: moneyId(303), version: 1, label: 'Rent', amountMinor: 1_400_000, dueOn: '2026-12-03', kind: 'bill', autopay: true },
    { id: moneyId(304), version: 1, label: 'Monthly SIP', amountMinor: 500_000, dueOn: '2026-12-05', kind: 'sip', autopay: true },
    { id: moneyId(305), version: 1, label: 'Salary', amountMinor: 6_200_000, dueOn: '2026-12-01', kind: 'income', autopay: false },
  ].map(row => ({ ...row, accountId: moneyId(1), status: 'scheduled', seriesId: null, grade: 'reported' })) as MoneySnapshot['obligations'];
  snapshot.series = [{ id: moneyId(310), version: 1, label: 'Salary', kind: 'income', amountMinor: 6_200_000, cadence: 'monthly', nextOn: '2026-12-01', status: 'active', accountId: moneyId(1) }];
  snapshot.envelopes = [{ id: moneyId(320), version: 1, label: 'Stationery', period: '2026-11', categoryId: moneyId(106), budgetMinor: 100_000, spentMinor: 124_000, hard: false }];
  snapshot.policies = [{ id: moneyId(330), version: 1, label: 'Protect my reserve', enabled: true, effect: 'block', kind: 'reserve', limitMinor: 1_000_000, categoryId: null, days: null }];
  snapshot.supplies = [
    { id: moneyId(401), version: 1, label: 'Pens', area: 'Study', unit: 'usable', quantity: '6', observedOn: '2026-11-12', estimatedQuantity: '4', dailyRate: 0.125, reorderAt: 2, expiresOn: null, status: 'enough', grade: 'estimated', archived: false },
    { id: moneyId(402), version: 1, label: 'Milk', area: 'Kitchen', unit: 'litres', quantity: '1', observedOn: '2026-11-28', estimatedQuantity: '1', dailyRate: 0.5, reorderAt: 0.5, expiresOn: '2026-11-30', status: 'check', grade: 'reported', archived: false },
    { id: moneyId(403), version: 1, label: 'Rice', area: 'Kitchen', unit: 'kg', quantity: '3', observedOn: '2026-11-25', estimatedQuantity: '2.7', dailyRate: 0.1, reorderAt: 1, expiresOn: null, status: 'enough', grade: 'estimated', archived: false },
  ];
  const holding = (n: number, label: string, kind: Holding['kind'], assetClass: Holding['assetClass'], valueMinor: number, costMinor: number): Holding => ({
    id: moneyId(n), version: 1, accountId: moneyId(500), instrumentId: moneyId(n + 100), label, kind, assetClass,
    units: '1', price: (valueMinor / 100).toFixed(2), costMinor, valueMinor, grade: 'confirmed', asOf: at,
  });
  snapshot.holdings = [holding(501, 'Nifty 50 index fund', 'mutual_fund', 'equity', 12_720_000, 11_000_000),
    holding(502, 'Flexi cap fund', 'mutual_fund', 'equity', 8_153_000, 7_500_000),
    holding(503, 'Shares & equity ETFs', 'stock', 'equity', 9_385_000, 8_300_000),
    holding(504, 'Gold ETF', 'etf', 'gold', 1_860_000, 1_650_000),
    holding(505, 'EPF', 'epf', 'debt', 38_690_000, 35_000_000),
    holding(506, 'PPF', 'ppf', 'debt', 24_130_000, 22_000_000),
    holding(507, 'Fixed deposit', 'fd', 'debt', 5_000_000, 5_000_000)];
  snapshot.goals = [{ id: moneyId(701), version: 1, label: 'Emergency fund', targetMinor: 18_000_000, targetOn: '2027-11-28', allocatedMinor: 5_000_000, monthlyMinor: 1_000_000, probability: null, priority: 1 }];
  snapshot.availableNow = moneyFact(1_720_000, at, 'derived', snapshot.accounts.map(row => `account:${row.id}@1`));
  snapshot.investmentValue = moneyFact(99_938_000, at, 'derived', snapshot.holdings.map(row => `holding:${row.id}@1`));
  snapshot.committed = moneyFact(2_058_900, at, 'derived', snapshot.obligations.filter(row => row.kind !== 'income').map(row => `obligation:${row.id}@1`));
  snapshot.netWorth = moneyFact(101_658_000, at, 'derived', ['demo:available', 'demo:investments']);
  snapshot.lockedValue = moneyFact(62_820_000, at, 'derived', ['demo:epf', 'demo:ppf']);
  snapshot.todayAllowance = { ...moneyFact(56_000, at, 'estimated', ['demo:persona-daily-allowance']), note: 'Synthetic daily allowance from the supplied persona' };
  snapshot.safeToSpend = { ...moneyFact(334_000, at, 'estimated', ['demo:persona-forecast-v1']), note: 'Synthetic persona · 95% certainty until 3 Dec' };
  snapshot.forecast = { asOf: at, watermark: 'demo:persona:1', engine: 'simple', seed: 1000, horizonOn: '2026-12-03', grade: 'estimated',
    points: [
      ['2026-11-28', 1_720_000, 1_720_000, 1_720_000], ['2026-11-29', 1_580_000, 1_635_000, 1_680_000],
      ['2026-11-30', 1_334_000, 1_435_000, 1_510_000], ['2026-12-01', 1_200_000, 7_530_000, 7_600_000],
      ['2026-12-02', 1_100_000, 7_410_000, 7_500_000], ['2026-12-03', 4_920_000, 5_920_000, 6_080_000],
    ].map(([date, p05, p50, p95]) => ({ date: String(date), p05: Number(p05), p50: Number(p50), p95: Number(p95), reserveMinor: 1_000_000 })),
    safeToSpend: [{ certainty: 90, amountMinor: 375_000 }, { certainty: 95, amountMinor: 334_000 }, { certainty: 99, amountMinor: 0 }],
    calibration: { periods: 0, breaches: 0, status: 'learning', note: 'Illustrative synthetic fixture; no live calibration evidence.' },
    assumptions: ['Salary ₹62,000 expected 1 Dec; delay remains possible.', 'Reserve ₹10,000.', 'Synthetic demo scenario; these are not promises of available cash.'] };
  snapshot.notices = [{ id: 'stationery', label: 'Stationery is over its envelope', detail: '₹1,240 spent of ₹1,000 this month.', href: '/money/spend/envelopes', severity: 'warning' }];
  snapshot.watermark = 'demo:persona:1';
  return snapshot;
}
