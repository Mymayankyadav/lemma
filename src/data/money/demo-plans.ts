import type { InvestmentLeg, InvestmentPlan, InvestmentPlanBasis } from './investment-report';
import { civilDate, cleanMoneyText, minor } from './value';

type Row = Record<string, unknown>;
function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Provide an investment plan object.');
  return value as Row;
}
function keys(row: Row, allowed: readonly string[]) {
  if (Object.keys(row).some(key => !allowed.includes(key))) throw new Error('The investment plan contains an unsupported field.');
}
function nonnegative(value: unknown) {
  const amount = minor(value);
  if (amount < 0) throw new Error('Plan costs must be nonnegative.');
  return amount;
}

/** Preserve the owner's estimates as reported assumptions, never as broker evidence. */
export function demoPlanDraft(patch: Row, today: string): Pick<InvestmentPlan, 'kind' | 'legs' | 'basis' | 'scheduledRebuyOn'> {
  keys(patch, ['kind', 'legs', 'basis', 'scheduledRebuyOn']);
  if (!['rebalance', 'harvest_gain', 'harvest_loss', 'deploy'].includes(String(patch.kind)) ||
    !Array.isArray(patch.legs) || patch.legs.length < 1 || patch.legs.length > 50) throw new Error('Provide a supported plan with 1–50 legs.');
  const kind = patch.kind as InvestmentPlan['kind'];
  let exchange: boolean | undefined;
  const orderKeys = new Set<string>();
  const legs: InvestmentLeg[] = patch.legs.map(value => {
    const leg = object(value), isExchange = 'symbol' in leg;
    if (exchange !== undefined && exchange !== isExchange) throw new Error('Review exchange orders and allocation amounts as separate plans.');
    exchange = isExchange;
    if (!isExchange) {
      keys(leg, ['assetClass', 'amountMinor']);
      const amountMinor = nonnegative(leg.amountMinor);
      if (!amountMinor || !['equity', 'debt', 'gold', 'cash'].includes(String(leg.assetClass))) throw new Error('Choose an asset class and positive amount.');
      return { assetClass: leg.assetClass as 'equity' | 'debt' | 'gold' | 'cash', amountMinor };
    }
    keys(leg, ['symbol', 'exchange', 'side', 'quantity', 'priceMinor']);
    const quantity = minor(leg.quantity), priceMinor = minor(leg.priceMinor);
    if (typeof leg.symbol !== 'string' || !/^[A-Z0-9&.-]{1,30}$/.test(leg.symbol) || !['NSE', 'BSE'].includes(String(leg.exchange)) ||
      !['BUY', 'SELL'].includes(String(leg.side)) || quantity < 1 || quantity > 1_000_000 || priceMinor <= 0) throw new Error('Enter a priced delivery order.');
    minor(quantity * priceMinor);
    const key = `${leg.exchange}:${leg.symbol}:${leg.side}`;
    if (orderKeys.has(key)) throw new Error('Combine duplicate symbol, exchange and side orders into one reviewed leg.');
    orderKeys.add(key);
    return { symbol: leg.symbol, exchange: leg.exchange as 'NSE' | 'BSE', side: leg.side as 'BUY' | 'SELL', quantity, priceMinor };
  });
  const harvesting = kind === 'harvest_gain' || kind === 'harvest_loss';
  if (harvesting && legs.some(leg => !('side' in leg) || leg.side !== 'SELL')) throw new Error('A harvesting plan may contain only reviewed sell legs.');
  let scheduledRebuyOn: string | undefined;
  if ('scheduledRebuyOn' in patch) {
    scheduledRebuyOn = civilDate(String(patch.scheduledRebuyOn));
    const days = (Date.parse(scheduledRebuyOn) - Date.parse(today)) / 86_400_000;
    if (!harvesting || days < 1 || days > 30) throw new Error('Choose a rebuy review date from tomorrow through 30 days.');
  }
  let basis: InvestmentPlanBasis | undefined;
  if ('basis' in patch) {
    const input = object(patch.basis);
    keys(input, ['calculatedOn', 'legs', 'estimatedRebuyChargeMinor', 'calendarSource']);
    const calculatedOn = civilDate(String(input.calculatedOn));
    if (calculatedOn > today || !Array.isArray(input.legs) || input.legs.length !== legs.length) throw new Error('Provide dated estimates for each plan leg.');
    const estimates = input.legs.map(value => {
      const leg = object(value);
      keys(leg, ['estimatedGainMinor', 'estimatedTaxMinor', 'chargesMinor', 'exitLoadMinor', 'source']);
      const source = cleanMoneyText(leg.source, 180);
      if (!source) throw new Error('Describe the source of each estimate.');
      return { estimatedGainMinor: leg.estimatedGainMinor == null ? null : minor(leg.estimatedGainMinor),
        estimatedTaxMinor: leg.estimatedTaxMinor == null ? null : nonnegative(leg.estimatedTaxMinor),
        chargesMinor: nonnegative(leg.chargesMinor), exitLoadMinor: nonnegative(leg.exitLoadMinor), source };
    });
    basis = { calculatedOn, legs: estimates,
      ...(input.estimatedRebuyChargeMinor == null ? {} : { estimatedRebuyChargeMinor: nonnegative(input.estimatedRebuyChargeMinor) }),
      ...(input.calendarSource == null ? {} : { calendarSource: cleanMoneyText(input.calendarSource, 180) }) };
  }
  return { kind, legs, ...(basis ? { basis } : {}), ...(scheduledRebuyOn ? { scheduledRebuyOn } : {}) };
}
