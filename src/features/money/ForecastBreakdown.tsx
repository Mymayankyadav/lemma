import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { CashConfidence } from '../../../supabase/functions/_shared/money/forecast';
import type { MoneySnapshot } from '../../data/money/contract';
import { Amount, PrivateText, useMoneyPrivacy } from './components';
import { ForecastCeiling } from './ForecastCeiling';
import { moneyDate, spendingCeilingMinor } from './format';
import { forecastReserveRisks, reserveDecision, type CashChart } from './forecastPresentation';

export function ForecastBreakdown({ snapshot, certainty, amountMinor, chart }: {
  snapshot: MoneySnapshot; certainty: CashConfidence; amountMinor: number; chart: CashChart | null;
}) {
  const { hidden } = useMoneyPrivacy();
  const calculation = reserveDecision(snapshot, certainty, amountMinor);
  const income = forecastReserveRisks(chart).some(risk => risk.path === 'delayed') ? chart?.expectedIncome : undefined;
  return <details className="money-forecast-breakdown">
    <summary>How we got this <ChevronRight size={16} aria-hidden="true"/></summary>
    {hidden ? <p className="money-meta">Show amounts to read the calculation.</p> : calculation ? <BreakdownRows calculation={calculation} income={income}/> : <p className="money-meta">
      The cash totals are available. A new forecast will include the calculation here.
    </p>}
  </details>;
}

function BreakdownRows({ calculation, income }: { calculation: NonNullable<ReturnType<typeof reserveDecision>>; income?: CashChart['expectedIncome'] }) {
  const { basis, decision, reserveMinor, fallback } = calculation;
  const adjustment = BigInt(decision.minimumMinor) - BigInt(basis.minimumMinor);
  const floor = BigInt(decision.amountMinor) - BigInt(decision.minimumMinor) + BigInt(reserveMinor);
  const withPaise = [basis.startingMinor, basis.incomeMinor, basis.scheduledMinor, basis.essentialsMinor, basis.uncoveredMinor,
    reserveMinor, adjustment, floor, decision.amountMinor].some(amount => BigInt(amount) % 100n !== 0n);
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
      {adjustment < 0n && <div><dt>{decision.reason === 'timing' ? 'Safety margin in the delayed income scenario' : 'Safety margin from simulated cash paths'}</dt>
        <dd><CashAdjustment minor={adjustment} detail={withPaise}/></dd></div>}
      {floor > 0n && <div><dt>Adjustment to a zero allowance</dt><dd><CashAdjustment minor={floor} detail={withPaise}/></dd></div>}
      {income && <div><dt>{decision.reason === 'timing' ? 'Income timing' : 'Assumes'}</dt>
        <dd><PrivateText>{income.label}</PrivateText> {decision.reason === 'timing' ? 'could arrive after' : 'by'} {moneyDate(income.date)}</dd></div>}
      <div className="money-forecast-breakdown-total"><dt>Safe to spend</dt><dd><Amount minor={decision.amountMinor} detail={withPaise}/></dd></div>
    </dl>
    {spendingCeilingMinor(decision.amountMinor) !== decision.amountMinor && <p className="money-meta">Shown rounded as <ForecastCeiling minor={decision.amountMinor}/>.</p>}
    {fallback && <p className="money-meta">This estimate sets aside 120% of your median essential spending from completed months and excludes expected income.</p>}
    {decision.simpleLimit && <p className="money-meta">The conservative cash estimate sets the limit for this confidence level.</p>}
  </>;
}

const rupees = new Intl.NumberFormat('en-IN');

function CashAdjustment({ minor, detail }: { minor: bigint; detail: boolean }) {
  // A difference between two supported cash values can exceed the ledger's safe-integer limit.
  const absolute = minor < 0n ? -minor : minor;
  return <span className="money-number">{minor < 0n ? '−' : '+'}₹{rupees.format(absolute / 100n)}
    {detail && `.${String(absolute % 100n).padStart(2, '0')}`}</span>;
}
