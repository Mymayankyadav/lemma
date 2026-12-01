import { ChevronRight, Hourglass, Landmark, Package, Plus, ReceiptText } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { dayNumber } from '../../../supabase/functions/_shared/money/stats';
import type { MoneySnapshot, Obligation } from '../../data/money/contract';
import { Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyEmpty, MoneyLink, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { FanChart } from './FanChart';
import { ForecastBreakdown } from './ForecastBreakdown';
import { moneyViewDate, moneyDate } from './format';
import { chartFromSnapshot, currentForecast, forecastCommitments, forecastDates, forecastDuration, roundMoney } from './forecastPresentation';

export { chartFromSnapshot } from './forecastPresentation';

export function ObligationRow({ row, to, onClick }: { row: Obligation; to?: string; onClick?: () => void }) {
  const incoming = row.kind === 'income';
  return <MoneyRow leading={<span className="money-meta">{moneyDate(row.dueOn)}</span>} leadingLabel={moneyDate(row.dueOn)} to={to} onClick={onClick}
    title={<PrivateText>{row.label}</PrivateText>} meta={row.status !== 'scheduled' ? row.status === 'paid' ? 'Paid' : 'Skipped' : row.autopay ? 'Autopay' : undefined}
    trailing={<><Amount minor={Math.abs(row.amountMinor) * (incoming ? 1 : -1)} signed/>{row.grade !== 'confirmed' && <Grade grade={row.grade}/>}</>}/>;
}


function MetricLink({ to, title, children, caption }: { to: string; title: string; children?: ReactNode; caption?: ReactNode }) {
  return <Link to={to} className="v7-card money-overview-metric" data-v7-state="card">
    <span className="money-overview-metric-title">{title}<ChevronRight size={16} aria-hidden="true"/></span>
    {children && <strong className="money-overview-metric-value">{children}</strong>}
    {caption && <span className="money-meta">{caption}</span>}
  </Link>;
}

const relativeDay = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });

export function Overview({ snapshot, invest, supplies, proposals }: { snapshot: MoneySnapshot; invest: boolean; supplies: boolean; proposals: boolean }) {
  const [estimateOpen, setEstimateOpen] = useState(false);
  const { hidden } = useMoneyPrivacy();
  const accounts = snapshot.accounts.filter(account => !account.archived);
  if (!accounts.length) return <MoneyEmpty title="Add your first account" action={<MoneyLink to="/money/accounts/new" primary><Plus aria-hidden="true"/>Add account</MoneyLink>}>
    Start with cash, a bank account or a card. You can also <Link to="/money/import">import a statement</Link> to see the evidence behind your balance.
  </MoneyEmpty>;

  const chart = chartFromSnapshot(snapshot);
  const forecast = currentForecast(snapshot);
  const { startOn, horizonOn } = forecastDates(snapshot);
  const amount = snapshot.safeToSpend?.grade === 'missing' ? null : snapshot.safeToSpend?.value;
  const modelConfidence = forecast?.engine === 'advanced' && !snapshot.safeToSpend?.cashBreakdown;
  const learning = amount != null && (forecast?.calibration.status !== 'calibrated' || !!snapshot.safeToSpend?.cashBreakdown);
  const days = forecastDuration(startOn, horizonOn);
  const committed = forecastCommitments(snapshot);
  const today = moneyViewDate(snapshot);
  const sevenDays = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const upcoming = snapshot.obligations.filter(row => row.status === 'scheduled' && row.dueOn >= today && row.dueOn <= sevenDays)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const reviewCount = snapshot.entries.filter(entry => entry.status === 'draft' || (entry.kind === 'expense' && entry.status === 'posted' && !entry.categoryId)).length;
  const mostUrgentWishlist = snapshot.wishlist.filter(item => item.status === 'waiting').sort((a, b) => a.checkOn.localeCompare(b.checkOn))[0];
  const usedAccounts = accounts.filter(account => snapshot.availableNow.basis.some(basis =>
    basis === `account:${account.id}` || basis.startsWith(`account:${account.id}@`)));
  const included = usedAccounts.length ? usedAccounts : accounts.filter(account => account.includeInAvailable);
  const cardDebt = usedAccounts.filter(account => account.kind === 'credit_card').reduce((total, account) =>
    total + Math.max(0, -(account.availableMinor ?? account.balanceMinor)), 0);
  const needsBalance = [...accounts].filter(account => account.grade === 'missing' || account.grade === 'stale')
    .sort((a, b) => Number(b.grade === 'missing') - Number(a.grade === 'missing') || a.asOf.localeCompare(b.asOf))[0];
  const balanceAge = needsBalance && dayNumber(needsBalance.asOf.slice(0, 10)) - dayNumber(today);
  const needs = [
    ...snapshot.notices.filter(notice => proposals || !notice.href.includes('inbox')).map(notice => ({ ...notice, icon: <Landmark/> })),
    ...(reviewCount ? [{ id: 'review', label: `${reviewCount} ${reviewCount === 1 ? 'entry' : 'entries'} to review`, detail: 'Check the evidence and categories', href: '/money/review', icon: <ReceiptText/> }] : []),
    ...(mostUrgentWishlist ? [{ id: mostUrgentWishlist.id, label: `${mostUrgentWishlist.title} · review ${moneyDate(mostUrgentWishlist.checkOn)}`, detail: 'On your wishlist', href: '/money/wishlist', icon: <Hourglass/> }] : []),
  ];
  const urgentSupplies = snapshot.supplies.filter(item => !item.archived && (item.status === 'low' || item.status === 'out' || (item.expiresOn && item.expiresOn <= sevenDays))).slice(0, 3);

  return <div className="money-overview">
    <div className="money-stack">
      <section className="money-stack money-hero">
        <h2 className="money-overview-heading">{horizonOn ? `Safe to spend until ${moneyDate(horizonOn)}` : 'Safe to spend'}</h2>
        <div className="money-wrap">
          <strong className="money-overview-amount">
            {learning && !hidden && <span aria-hidden="true">≈ </span>}<Amount minor={learning ? roundMoney(amount!, 10_000) : amount}/>
          </strong>
          {learning && <button type="button" data-v7-state="button" className="money-quiet-action money-forecast-estimate"
            aria-haspopup="dialog" onClick={() => setEstimateOpen(true)}>Estimate</button>}
        </div>
        {amount != null && <div className="money-stack money-overview-context">
          {days && (hidden || amount > 0) && <p>About <Amount minor={roundMoney(Math.floor(amount / days), 5_000)}/> a day for {days} {days === 1 ? 'day' : 'days'}</p>}
          <div className="money-wrap">
            <p>{modelConfidence ? `At ${snapshot.settings.certainty}% confidence` : 'Conservative estimate'}</p>
            {forecast && <Link to="/money/forecast#forecast-confidence" className="money-action">{modelConfidence ? 'Change' : 'Forecast details'}</Link>}
          </div>
          <ForecastBreakdown snapshot={snapshot} certainty={snapshot.settings.certainty} amountMinor={amount}/>
        </div>}
        <div className="money-actions">
          <MoneyLink to="/money/log" primary><Plus aria-hidden="true"/>Log spend</MoneyLink>
          <MoneyLink to="/money/ask">Ask Lemma</MoneyLink>
        </div>
        {chart ? <Link className="v7-card money-overview-chart" to="/money/forecast" data-v7-state="card" aria-label="Open cash forecast">
          <span className="money-overview-metric-title">Cash forecast <ChevronRight size={18} aria-hidden="true"/></span>
          <FanChart chart={chart} preview/>
        </Link> : <p className="money-meta">{amount != null ? 'The chart will appear when the next forecast is ready.' :
          'Confirm balances and upcoming bills to see a forecast.'}</p>}
      </section>
      <div className="money-figures">
        <MetricLink title="Available now" to="/money/accounts" caption={cardDebt > 0 ?
          <>After <Amount minor={cardDebt}/> card debt</> : `From ${included.length} ${included.length === 1 ? 'account' : 'accounts'}`}>
          <Amount minor={snapshot.availableNow.value}/>
        </MetricLink>
        <MetricLink title="Bills & dues" to="/money/bills" caption={committed?.next ?
          <><span>{committed.count} {committed.count === 1 ? 'payment' : 'payments'} by {moneyDate(horizonOn)}</span>
            <span className="money-overview-next">Next <PrivateText>{committed.next.label}</PrivateText> · {moneyDate(committed.next.date)}</span></> :
          horizonOn ? `By ${moneyDate(horizonOn)}` : 'Upcoming payments'}>
          <Amount minor={committed?.amount}/>
        </MetricLink>
        {snapshot.netWorth && <MetricLink title="Net worth" to="/money/accounts"
          caption={snapshot.lockedValue && <><Amount minor={snapshot.lockedValue.value} compact/> locked</>}>
          <Amount minor={snapshot.netWorth.value} compact/>
        </MetricLink>}
        <MetricLink to={needsBalance ? `/money/accounts/${needsBalance.id}` : '/money/accounts'} title={needsBalance ? 'Update balance' : 'Account balances'}
          caption={needsBalance ? <><PrivateText>{needsBalance.label}</PrivateText> {needsBalance.grade === 'missing' ?
            'needs a balance' : `last updated ${Number.isFinite(balanceAge) ? relativeDay.format(balanceAge!, 'day') : moneyDate(needsBalance.asOf)}`}</> :
            accounts.length === 1 ? 'Your account is up to date' : `All ${accounts.length} accounts up to date`}/>
      </div>
    </div>
    <div className="money-stack">
      {!!needs.length && <MoneySection title="Needs you"><div className="v7-card money-list">
        {needs.slice(0, 4).map(row => <MoneyRow key={row.id} leading={row.icon} title={<PrivateText>{row.label}</PrivateText>} meta={<PrivateText>{row.detail}</PrivateText>} to={row.href}/>)}
        {needs.length > 4 && <MoneyRow title="Show all" to="/money/review"/>}
      </div></MoneySection>}
      {!!upcoming.length && <MoneySection title="Next 7 days"><div className="v7-card money-list">{upcoming.slice(0, 7).map(row => <ObligationRow key={row.id} row={row} to="/money/bills"/>)}</div></MoneySection>}
      {invest && snapshot.investmentValue.grade !== 'missing' && snapshot.holdings.length > 0 && <MoneySection title="Investments">
        <div className="v7-card money-list"><MoneyRow title={<span className="money-figure-value"><Amount minor={snapshot.investmentValue.value}/></span>} to="/money/invest" meta={<Grade grade={snapshot.investmentValue.grade} asOf={snapshot.investmentValue.asOf}/>}/></div>
      </MoneySection>}
      {supplies && !!urgentSupplies.length && <MoneySection title="Supplies"><div className="money-wrap">
        {urgentSupplies.map(item => <Link className="money-chip money-chip-link" data-tone="warning" data-v7-state="chip" key={item.id} to={`/money/supplies/${item.id}`}>
          <Package aria-hidden="true"/><PrivateText>{`${item.label} · ${item.status === 'enough' || item.status === 'check' ? 'use soon' : item.status}`}</PrivateText>
        </Link>)}
      </div></MoneySection>}
    </div>
    {estimateOpen && <Sheet open title="About this estimate" onClose={() => setEstimateOpen(false)} className="money-sheet">
      <div className="money-stack">
        <p>{snapshot.mode === 'demo' ? 'This example uses simulated spending and salary dates.' : modelConfidence ?
          'The forecast uses your recorded balances, bills and spending to work out how much room is left above your reserve.' :
          'Lemma uses a conservative estimate based on your balances, upcoming bills and usual spending.'}</p>
        <p>{snapshot.mode === 'demo' ? 'The breakdown shows the exact allowance used in this example.' :
          'Lemma checks forecasts against what happened each week. Using a calibrated forecast requires at least 26 completed weeks and enough evidence that the estimates are reliable.'}</p>
      </div>
    </Sheet>}
  </div>;
}
