import { CalendarClock, Hourglass, Landmark, Package, Plus, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Fact, MoneySnapshot, Obligation } from '../../data/money/contract';
import { Button, Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyEmpty, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { FanChart, type CashChart } from './FanChart';
import { moneyDate } from './format';

export function chartFromSnapshot(snapshot: MoneySnapshot): CashChart | null {
  const { forecast } = snapshot;
  if (!forecast?.points.length) return null;
  const points = forecast.points.map(point => ({ date: point.date, q05: point.p05, q25: point.p25, q50: point.p50, q75: point.p75, q95: point.p95 }));
  const income = snapshot.obligations.find(row => row.kind === 'income' && row.status === 'scheduled' &&
    row.dueOn >= points[0].date && row.dueOn <= points[points.length - 1].date);
  return { points, reserveMinor: forecast.points[0].reserveMinor, lowest: forecast.lowest,
    income: income ? { date: income.dueOn, label: income.label, amountMinor: Math.abs(income.amountMinor) } : null };
}

export function ObligationRow({ row, to, onClick }: { row: Obligation; to?: string; onClick?: () => void }) {
  const incoming = row.kind === 'income';
  return <MoneyRow leading={<span className="money-meta">{moneyDate(row.dueOn)}</span>} leadingLabel={moneyDate(row.dueOn)} to={to} onClick={onClick}
    title={<PrivateText>{row.label}</PrivateText>} meta={row.status !== 'scheduled' ? row.status === 'paid' ? 'Paid' : 'Skipped' : row.autopay ? 'Autopay' : undefined}
    trailing={<><Amount minor={Math.abs(row.amountMinor) * (incoming ? 1 : -1)} signed/>{row.grade !== 'confirmed' && <Grade grade={row.grade}/>}</>}/>;
}

const emptyFact = (asOf: string, note: string): Fact<null> => ({ value: null, unit: 'INR_minor', grade: 'missing', asOf, basis: [], note });

export function Overview({ snapshot, invest, supplies, proposals }: { snapshot: MoneySnapshot; invest: boolean; supplies: boolean; proposals: boolean }) {
  const [certainty, setCertainty] = useState(false);
  const { hidden, reveal } = useMoneyPrivacy();
  const accounts = snapshot.accounts.filter(account => !account.archived);
  if (!accounts.length) return <MoneyEmpty title="Add your first account" action={<MoneyLink to="/money/accounts/new" primary><Plus aria-hidden="true"/>Add account</MoneyLink>}>
    Start with cash, a bank account or a card. You can also <Link to="/money/import">import a statement</Link> to see the evidence behind your balance.
  </MoneyEmpty>;

  const chart = chartFromSnapshot(snapshot);
  const horizon = snapshot.forecast?.horizonOn;
  const current = snapshot.safeToSpend ?? emptyFact(snapshot.asOf, 'A cash forecast becomes available after there is enough balance and commitment evidence.');
  const range = snapshot.forecast?.safeToSpend ?? [];
  const today = snapshot.asOf.slice(0, 10);
  const sevenDays = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const upcoming = snapshot.obligations.filter(row => row.status === 'scheduled' && row.dueOn >= today && row.dueOn <= sevenDays)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const reviewCount = snapshot.entries.filter(entry => entry.status === 'draft' || (entry.kind === 'expense' && entry.status === 'posted' && !entry.categoryId)).length;
  const mostUrgentWishlist = snapshot.wishlist.filter(item => item.status === 'waiting').sort((a, b) => a.checkOn.localeCompare(b.checkOn))[0];
  const fresh = accounts.filter(account => account.includeInAvailable && account.grade !== 'stale' && account.grade !== 'missing').length;
  const allLiquid = accounts.filter(account => account.includeInAvailable).length;
  const needs = [
    ...snapshot.notices.filter(notice => proposals || !notice.href.includes('inbox')).map(notice => ({ ...notice, icon: <Landmark/> })),
    ...(reviewCount ? [{ id: 'review', label: `${reviewCount} ${reviewCount === 1 ? 'entry' : 'entries'} to look at`, detail: 'Check the evidence and categories', href: '/money/review', icon: <ReceiptText/> }] : []),
    ...(mostUrgentWishlist ? [{ id: mostUrgentWishlist.id, label: `${mostUrgentWishlist.title} · review ${moneyDate(mostUrgentWishlist.checkOn)}`, detail: 'On your wishlist', href: '/money/wishlist', icon: <Hourglass/> }] : []),
  ];
  const urgentSupplies = snapshot.supplies.filter(item => !item.archived && (item.status === 'low' || item.status === 'out' || (item.expiresOn && item.expiresOn <= sevenDays))).slice(0, 3);

  return <div className="money-overview">
    <div className="money-stack">
      <div className="money-stack money-hero">
        <MoneyFigure hero label={horizon ? `Safe to spend until ${moneyDate(horizon)}` : 'Safe to spend'} fact={current}
          certainty={snapshot.settings.certainty} correction="/money/forecast" learning={snapshot.forecast?.calibration.status === 'learning'}/>
        {!!range.length && <button type="button" data-v7-state="button" className="money-quiet-action money-certainty-line" aria-haspopup={hidden ? undefined : 'dialog'}
          onClick={() => { if (hidden) reveal(); else setCertainty(true); }}>
          {snapshot.todayAllowance && <>About <Amount minor={snapshot.todayAllowance.value}/> today</>}
          {range.filter(bound => bound.certainty !== snapshot.settings.certainty).map(bound => <span key={bound.certainty}>{bound.certainty}% <Amount minor={bound.amountMinor}/></span>)}
          {hidden && <span>Tap to show</span>}
        </button>}
        {chart ? <FanChart chart={chart}/> : <p className="money-meta">Add or confirm balances and upcoming bills to see a forecast.</p>}
        {current.value === 0 && <Link className="money-action" to="/money/forecast">What would help</Link>}
      </div>
      <div className="money-actions"><MoneyLink to="/money/ask" primary>Ask Lemma</MoneyLink><MoneyLink to="/money/log"><Plus aria-hidden="true"/>Log spend</MoneyLink></div>
      <div className="money-figures">
        <MoneyFigure label="Available now" fact={snapshot.availableNow} subtitle="After card dues" correction="/money/accounts"/>
        <MoneyFigure label="Committed" fact={snapshot.committed ?? emptyFact(snapshot.asOf, 'Amounts committed inside your forecast horizon.')} subtitle={horizon ? `Until ${moneyDate(horizon)}` : 'Inside your forecast horizon'} correction="/money/bills"/>
        <MoneyFigure label="Net worth" fact={snapshot.netWorth ?? emptyFact(snapshot.asOf, 'Latest account values and debts.')} compact
          subtitle={snapshot.lockedValue ? <><Amount minor={snapshot.lockedValue.value} compact/> locked</> : undefined} correction="/money/accounts"/>
        <Link to="/money/accounts" className="v7-card money-coverage"><span className="money-label">Coverage</span><strong className="money-figure-value">{fresh} of {allLiquid} fresh</strong><span className="money-meta">{reviewCount} to look at</span></Link>
      </div>
      <Link className="money-action" to="/money/accounts"><Landmark aria-hidden="true" size={18}/> Accounts</Link>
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
    {certainty && <Sheet open title="How sure should Lemma be?" onClose={() => setCertainty(false)} className="money-sheet">
      <div className="money-stack"><p>More certainty protects against a wider range of costs and delays, leaving less to spend today.</p>
        <div className="v7-card money-list">{range.map(bound => <MoneyRow key={bound.certainty} title={`${bound.certainty}% chance`} trailing={<Amount minor={bound.amountMinor}/>}/>)}</div>
        <MoneyLink to="/money/settings">Change default certainty</MoneyLink><Button variant="ghost" onClick={() => setCertainty(false)}>Done</Button>
      </div>
    </Sheet>}
  </div>;
}
