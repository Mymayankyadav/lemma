import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Info } from 'lucide-react';
import { Link } from 'react-router';
import { dayNumber } from '../../../../supabase/functions/_shared/money/stats';
import { authOwner } from '../../../data/authBoundary';
import { getMoneyApi } from '../../../data/money';
import { getDemoProfile } from '../../../data/mode';
import { datedEstimate, estimateInput, readTerms } from '../../../data/money/terms';
import type { Account, MoneySnapshot } from '../../../data/money/contract';
import { civilDay, deposits, investments, weeklyCash } from '../../../data/money/workspace-projections';
import { isFlagOn } from '../../../flags';
import { useMoneyPrivacy } from '../components';
import { moneyDate, moneyText, moneyViewDate } from '../format';
import { amountText, names } from './widgets';

export type Explanation = 'available' | 'investments' | 'deposits';
type Cash = ReturnType<typeof weeklyCash>;
type Portion = { name: string; minor: number };

function safeName(name: string) { return name.replace(/\d{3,}/g, '••'); }
const accountName = (a: Account) => safeName(a.label) + (a.mask ? ' ••' + a.mask.slice(-2) : '');
function sourceTime(snapshot: MoneySnapshot, stamp: string, stale = false) {
  const zone = snapshot.settings.timeZone, day = civilDay(stamp, zone);
  if (!day) return 'Check inputs';
  const time = stamp.includes('T') ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(stamp)) : '';
  return (stale || day < moneyViewDate(snapshot) ? 'as of ' : 'updated ') + moneyDate(day) + (time ? ' · ' + time : '');
}

function Allocation({ title, total, parts }: { title: string; total: number; parts: Portion[] }) {
  if (total <= 0 || parts.some(item => item.minor < 0) || parts.reduce((sum, row) => sum + row.minor, 0) !== total) return null;
  const labels = parts.map(item => item.name + ' ' + amountText(item.minor));
  return <span className="mw-allocation">
    <span role="img" aria-label={title + ' ' + amountText(total) + '. ' + labels.join(', ')} className="mw-track">
      {parts.map((item, index) => <span aria-hidden="true" key={index} style={{ flexGrow: item.minor / total }}/>)}
    </span>
    <span className="mw-legend">{labels.map((text, i) => <span key={i}>{text}</span>)}</span>
  </span>;
}

export function CashBar({ cash }: { cash: Cash }) {
  const { hidden } = useMoneyPrivacy();
  if (hidden || cash.spendable === null || cash.unpaid === null || cash.reserve === null || cash.remaining === null) return null;
  return <Allocation title="Spendable accounts" total={cash.spendable} parts={[
    { name: 'Unpaid bills', minor: cash.unpaid }, { name: 'Your buffer', minor: cash.reserve }, { name: 'Remaining', minor: cash.remaining },
  ]}/>;
}

function MoneySource({ snapshot, name, stamp, to, stale }: {
  snapshot: MoneySnapshot; name: string; stamp: string; to: string; stale?: boolean;
}) {
  const text = sourceTime(snapshot, stamp, stale);
  return <Link className="mw-source" to={to}>{name} · {text}{text.startsWith('as of') && ' · Update'}</Link>;
}

function Available({ snapshot, cash }: { snapshot: MoneySnapshot; cash: Cash }) {
  const rows = [
    ['Spendable accounts', cash.spendable, '/money/accounts', 'accounts'],
    ['Unpaid bills', cash.unpaid, '/money/bills', 'bills'],
    ['Your buffer', cash.reserve, '/money/settings', 'buffer'],
    ['Remaining', cash.remaining, '/money/forecast', 'remaining'],
  ] as const;
  return <section className="mw-explanation">
    <p>Through Sunday · {moneyDate(cash.through).replace(/^\S+ /, '')}</p>
    <strong className="mw-total">{cash.accounts.length ? amountText(cash.remaining) : 'Add an account'}</strong>
    <CashBar cash={cash}/>
    <div className="v7-card money-stack">{rows.map(([name, value, route, id]) =>
      <Link key={id} className="mw-line" to={!cash.accounts.length && id === 'accounts' ? '/money/accounts/new' : route}>
        <span>{name} {cash.cause === id && <em>Causes shortfall</em>}</span>
        <strong>{amountText(value)}</strong>
      </Link>)}</div>
    <h2>Balance sources</h2>
    {cash.accounts.map(({ account, availableMinor }) =>
      <MoneySource key={account.id} snapshot={snapshot} name={accountName(account) + ' · ' + amountText(availableMinor)}
        stamp={account.asOf} stale={account.grade === 'stale'} to={'/money/accounts/' + account.id}/>)}
    {cash.holds.map(row => <Link key={row.id} to="/money/decisions">Held · {amountText(row.amountMinor)} · {moneyDate(row.dueOn)}</Link>)}
    {cash.bills.map(({ bill, uncoveredMinor }) => <Link key={bill.id} to="/money/bills">
      {safeName(bill.label)} · {amountText(uncoveredMinor)} · due {moneyDate(bill.dueOn)}</Link>)}
    <MoneySource snapshot={snapshot} name="Bills and buffer" to="/money/settings" stamp={snapshot.asOf}/>
    <p className="mw-fact"><CheckCircle2 aria-hidden="true"/> Each payment is counted once, including payments already in a balance.</p>
    <Link className="mw-line" to="/money?view=deposits">Kept separate — Deposits and investments</Link>
    {isFlagOn('moneyInvest') && <Link className="mw-link" to="/money?view=investments">Investments</Link>}
  </section>;
}

function Investments({ snapshot }: { snapshot: MoneySnapshot }) {
  const { rows, count, market, change, cost, asOf } = investments(snapshot);
  return <section className="mw-explanation">
    <p>Market value · {asOf ? moneyDate(civilDay(asOf, snapshot.settings.timeZone)) : 'Check inputs'}</p>
    <strong className="mw-total">{amountText(market)}</strong>
    <Link className="mw-line" to="/money/invest">Cost basis <strong>{amountText(cost)}</strong></Link>
    <p className="mw-line">Unrealised change <strong>{cost === null ? 'Add cost to see this' : change === null ? 'Check inputs' :
      moneyText(change, { detail: change % 100 !== 0, signed: true })}</strong></p>
    {market !== null && <Allocation title="Market value" total={market}
      parts={rows.map(h => ({ name: safeName(h.label), minor: h.valueMinor }))}/>}
    {rows.map(row => <MoneySource key={row.id} snapshot={snapshot}
      name={safeName(row.label) + ' · ' + (row.grade === 'missing' ? 'Missing price' : amountText(row.valueMinor))}
      stamp={row.asOf} stale={row.grade === 'stale'} to={'/money/invest/h/' + row.id}/>)}
    {rows.length < count && <p>Showing {rows.length} of {count} holdings. The total counts all of them.</p>}
    <p className="mw-fact"><CheckCircle2 aria-hidden="true"/> Market changes stay separate from spendable cash.</p>
    <Link className="mw-line" to="/money?view=deposits">Deposits</Link>
    <Link className="mw-link" to="/money/invest">Open investments</Link>
  </section>;
}

function Deposits({ snapshot, invest }: { snapshot: MoneySnapshot; invest: boolean }) {
  const today = moneyViewDate(snapshot);
  const { rows, known, principal } = deposits(snapshot, today, invest);
  const terms = isFlagOn('moneyTerms');
  const evidence = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'accrual-inputs'],
    queryFn: () => getMoneyApi().accrualInputs(), enabled: terms && rows.some(row => row.account), retry: false });
  const versions = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo:' + getDemoProfile(), 'deposit-rules'],
    queryFn: () => readTerms(snapshot.mode), enabled: terms && rows.some(row => row.account), retry: false });
  const items = rows.map(row => {
    const recorded = row.account && evidence.data?.accounts.find(item => item.id === row.account?.id)?.terms;
    return { ...row, maturity: recorded?.maturityOn ?? row.maturity };
  });
  const next = items.map(row => row.maturity).filter((on): on is string => Boolean(known && on && on >= today)).sort()[0];
  const days = next ? dayNumber(next) - dayNumber(today) : null;
  return <section className="mw-explanation">
    <p>Next maturity · {next ? moneyDate(next) : 'Check inputs'}</p>
    <strong className="mw-total">{amountText(principal)}</strong>
    {days !== null && <p>{days === 0 ? 'Matures today.' : days + (days === 1 ? ' day' : ' days') + ' until the next maturity.'}</p>}
    {!items.length && <Link to="/money/accounts">Check deposit accounts</Link>}
    {items.map(({ account, holding, asOf, maturity, principal: value, available }) => {
      const target = account ? '/money/accounts/' + account.id : '/money/invest/h/' + holding!.id;
      const identity = account ? accountName(account) : safeName(holding!.label);
      const estimate = account && terms && versions.data?.some(v => v.accountId === account.id)
        ? datedEstimate(estimateInput(account, snapshot, today, evidence.data), versions.data) : null;
      const due = estimate && !estimate.skipped.length && !estimate.checkCredits ? estimate.outstandingMinor : null;
      return <article key={(account ?? holding)!.id} className="v7-card money-stack">
        <MoneySource snapshot={snapshot} name={identity + ' · ' + amountText(value)} stamp={asOf} to={target}
          stale={(account ?? holding)!.grade === 'stale'}/>
        {maturity && <p>Maturity · {moneyDate(maturity)}</p>}
        <Link className="mw-line" to={target}>Maturity action <span>Unknown · Check renewal instructions</span></Link>
        <Link className="mw-line" state={terms && account ? { checkTerms: true } : undefined} to={target}>
          Interest due <span>{due !== null ? 'Estimated ' + amountText(due) : terms && account ? 'Check terms' : 'Check inputs'}</span></Link>
        <Link className="mw-line" to="/money/accounts">Available now <strong>{amountText(available)}</strong></Link>
      </article>;
    })}
    <p><Info aria-hidden="true"/> Principal counts as cash only after repayment to a spendable account.</p>
    <Link className="mw-link" to="/money/accounts">Open accounts</Link>
  </section>;
}

export function ExplanationPage({ id, snapshot, cash, invest }: {
  id: Explanation; snapshot: MoneySnapshot; cash: Cash; invest: boolean;
}) {
  const { hidden } = useMoneyPrivacy();
  if (hidden) return <p aria-label={names[id]}>Amount hidden</p>;
  if (id === 'available') return <Available snapshot={snapshot} cash={cash}/>;
  if (id === 'investments') return invest ? <Investments snapshot={snapshot}/> : <p>Access removed</p>;
  return <Deposits snapshot={snapshot} invest={invest}/>;
}
