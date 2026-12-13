import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { Amount, MoneySection } from './components';

/** Canonical area destinations, shared with the Life rail. Flags still govern availability. */
export const moneyAreas = [
  { to: '/money/spend', label: 'Spending' },
  { to: '/money/budgets', label: 'Budgets' },
  { to: '/money/bills', label: 'Bills' },
  { to: '/money/invest', label: 'Investments', flag: 'moneyInvest' },
  { to: '/money/decisions', label: 'Decisions' },
  { to: '/money/supplies', label: 'Stock', flag: 'moneySupplies' },
  { to: '/money/accounts', label: 'Accounts' },
] as const;

const investmentTools = [
  { to: '/money/invest/look', label: 'What you own' },
  { to: '/money/invest/goals', label: 'Goals' },
  { to: '/money/invest/rebalance', label: 'Rebalance', sub: 'Investment plans' },
  { to: '/money/invest/tax', label: 'Tax' },
];

export function MoneyAreaRows({ invest, supplies, netWorth, investmentValue }: {
  invest: boolean; supplies: boolean; netWorth?: number | null; investmentValue?: number | null;
}) {
  return <ul className="v12-rows" aria-label="Money areas">{moneyAreas.filter(area =>
    !('flag' in area) || (area.flag === 'moneyInvest' ? invest : supplies)).map(area =>
    <li key={area.to}><Link className="v12-row" to={area.to}>
      <span className="v12-row-copy"><span className="v12-row-title">{area.label}</span></span>
      <span className="v12-row-end">{area.to === '/money/accounts' && <Amount minor={netWorth}/>}
        {area.to === '/money/invest' && <Amount minor={investmentValue}/>}<ChevronRight aria-hidden="true"/></span>
    </Link></li>)}</ul>;
}

export function InvestmentTools() {
  return <MoneySection title="Tools"><ul className="v12-rows">{investmentTools.map(tool =>
    <li key={tool.to}><Link className="v12-row" to={tool.to}>
      <span className="v12-row-copy"><span className="v12-row-title">{tool.label}</span>{tool.sub && <span className="v12-row-sub">{tool.sub}</span>}</span>
      <span className="v12-row-end"><ChevronRight aria-hidden="true"/></span>
    </Link></li>)}</ul></MoneySection>;
}
