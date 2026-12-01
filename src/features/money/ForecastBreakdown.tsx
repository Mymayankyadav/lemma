import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { CashConfidence } from '../../../supabase/functions/_shared/money/forecast';
import type { MoneySnapshot } from '../../data/money/contract';
import { Amount, useMoneyPrivacy } from './components';
import { moneyDate } from './format';
import { reserveDecision } from './forecastPresentation';

export function ForecastBreakdown({ snapshot, certainty, amountMinor }: { snapshot: MoneySnapshot; certainty: CashConfidence; amountMinor: number }) {
  const { hidden } = useMoneyPrivacy();
  const calculation = reserveDecision(snapshot, certainty, amountMinor);
  return <details className="money-forecast-breakdown">
    <summary>How we got this <ChevronRight size={16} aria-hidden="true"/></summary>
    {hidden ? <p className="money-meta">Show amounts to read the calculation.</p> : calculation ? <BreakdownRows calculation={calculation}/> : <p className="money-meta">
      The cash totals are available. A new forecast will include the calculation here.
    </p>}
  </details>;
}

function BreakdownRows({ calculation }: { calculation: NonNullable<ReturnType<typeof reserveDecision>> }) {
  const { basis, decision, reserveMinor, fallback } = calculation;
  const adjustment = decision.minimumMinor - basis.minimumMinor;
  const floor = decision.amountMinor - decision.minimumMinor + reserveMinor;
  const withPaise = [basis.startingMinor, basis.incomeMinor, basis.scheduledMinor, basis.essentialsMinor, basis.uncoveredMinor,
    reserveMinor, adjustment, floor, decision.amountMinor].some(amount => amount % 100 !== 0);
  return <>
    <p className="money-meta">{fallback ? `Estimate through ${moneyDate(basis.minimumOn)} with scheduled payments and usual spending.` :
      `The starting estimate uses the cash low on ${moneyDate(basis.minimumOn)}.`}</p>
    <dl className="money-forecast-breakdown-values">
      <div><dt><Link to="/money/accounts">Available at the start</Link></dt><dd><Amount minor={basis.startingMinor} detail={withPaise}/></dd></div>
      {basis.incomeMinor > 0 && <div><dt>Income received by the cash low</dt><dd><Amount minor={basis.incomeMinor} detail={withPaise} signed/></dd></div>}
      <div><dt><Link to="/money/bills">Bills &amp; dues by the cash low</Link></dt><dd><Amount minor={-basis.scheduledMinor} detail={withPaise}/></dd></div>
      <div><dt>Usual day-to-day spending</dt><dd><Amount minor={-basis.essentialsMinor} detail={withPaise}/></dd></div>
      {basis.uncoveredMinor > 0 && <div><dt>Allowance for activity since the last balance update</dt><dd><Amount minor={-basis.uncoveredMinor} detail={withPaise}/></dd></div>}
      <div><dt>Protected reserve</dt><dd><Amount minor={-reserveMinor} detail={withPaise}/></dd></div>
      {adjustment < 0 && <div><dt>{decision.reason === 'timing' ? 'Safety margin in the delayed income scenario' : 'Safety margin from simulated cash paths'}</dt>
        <dd><Amount minor={adjustment} detail={withPaise}/></dd></div>}
      {floor > 0 && <div><dt>Adjustment to a zero allowance</dt><dd><Amount minor={floor} detail={withPaise} signed/></dd></div>}
      <div className="money-forecast-breakdown-total"><dt>Safe to spend</dt><dd><Amount minor={decision.amountMinor} detail={withPaise}/></dd></div>
    </dl>
    {fallback && <p className="money-meta">This estimate sets aside 120% of your median essential spending from completed months and excludes expected income.</p>}
    {decision.simpleLimit && <p className="money-meta">The conservative cash estimate sets the limit for this confidence level.</p>}
  </>;
}
