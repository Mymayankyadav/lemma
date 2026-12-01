import type { Holding, MoneySnapshot } from '../../data/money/contract';
import { moneyViewDate } from './format';

export type PortfolioClass = Holding['assetClass'];
export const portfolioClasses = ['equity', 'debt', 'gold', 'cash'] satisfies PortfolioClass[];
export const portfolioClassNames: Record<PortfolioClass, string> = { equity: 'Equity', debt: 'Debt', gold: 'Gold', cash: 'Cash' };
const demoTargets = { equity: .45, debt: .50, gold: .05, cash: 0 };

export function validPortfolioBand(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(bound => typeof bound === 'number' && bound >= 0 && bound <= 1)
    && value[0] <= value[1];
}

export function allocationInput(snapshot: MoneySnapshot) {
  const targets = snapshot.investTargets?.targets ?? (snapshot.mode === 'demo' ? demoTargets : null);
  const priced = snapshot.holdings.filter(row => row.grade !== 'missing' && Number.isSafeInteger(row.valueMinor) && row.valueMinor >= 0);
  const today = moneyViewDate(snapshot);
  const data = portfolioClasses.map(asset => {
    const holdings = priced.filter(row => row.assetClass === asset);
    const valueMinor = holdings.reduce((sum, row) => sum + row.valueMinor, 0);
    const lockedMinor = holdings.filter(row => row.kind === 'epf' || row.kind === 'ppf' || (row.lockedUntil && row.lockedUntil > today))
      .reduce((sum, row) => sum + row.valueMinor, 0);
    return { asset, valueMinor, target: targets?.[asset] ?? 0, lockedMinor };
  });
  const totalMinor = data.reduce((sum, row) => sum + row.valueMinor, 0);
  const empty = snapshot.holdings.length === 0 && !snapshot.investmentValue.value;
  const complete = empty || (snapshot.investmentValue.grade !== 'missing' && snapshot.investmentValue.value === totalMinor && priced.length === snapshot.holdings.length);
  return { targets, complete, data, totalMinor, includeLocked: snapshot.investTargets?.includeLocked !== false };
}

/** Largest remainders in exact tenths of a percent, with stable ties in asset order. */
export function portfolioShares(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + BigInt(value), 0n);
  if (!total) return values.map(() => 0);
  const rows = values.map((value, index) => {
    const scaled = BigInt(value) * 1000n;
    return { index, tenths: Number(scaled / total), remainder: scaled % total };
  });
  const missing = 1000 - rows.reduce((sum, row) => sum + row.tenths, 0);
  const priority = [...rows].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const row of priority.slice(0, missing)) row.tenths++;
  return rows.map(row => row.tenths / 10);
}
