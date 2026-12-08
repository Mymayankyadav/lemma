import {useEffect, useState} from 'react';
import {ArrowRight, CalendarClock, Eye, EyeOff} from 'lucide-react';
import {Link} from 'react-router';
import type {Obligation} from '../../data/money/contract';
import {useMoneySnapshot} from '../../data/money/queries';
import {Banner, IconButton, Skeleton} from '../../ui/v8';
import {useMoneyLocked} from '../money/appLock';
import {MoneyPrivacyProvider, useMoneyPrivacy} from '../money/components';
import {hiddenAmount, maskMoney, moneyDate, moneyText, moneyViewDate} from '../money/format';
import {LifePanel} from './Layout';
import {LifeEmpty, useLifeOffline} from './LifeStates';

const billsPath = '/money/bills';
const revealMilliseconds = 10_000;

function BillGlance({bills, blur}: {bills: readonly Obligation[]; blur: boolean}) {
  const privacy = useMoneyPrivacy();
  const [peeking, setPeeking] = useState(false);
  const [concealed, setConcealed] = useState(false);
  const visible = !privacy.hidden && (peeking || (!blur && !concealed));

  useEffect(() => {
    if (!peeking || privacy.hidden) return;
    const timeout = window.setTimeout(() => {
      setPeeking(false);
      setConcealed(true);
    }, revealMilliseconds);
    return () => window.clearTimeout(timeout);
  }, [peeking, privacy.hidden]);
  useEffect(() => {
    function hideWhenLeaving() {
      if (!privacy.hidden && document.visibilityState === 'hidden') setPeeking(false);
    }
    document.addEventListener('visibilitychange', hideWhenLeaving);
    return () => document.removeEventListener('visibilitychange', hideWhenLeaving);
  }, [privacy.hidden]);

  function toggleAmounts() {
    if (visible) {
      setPeeking(false);
      setConcealed(true);
      privacy.conceal();
    } else {
      setPeeking(true);
      if (privacy.hidden) privacy.reveal();
    }
  }

  return <section className="life-v8-detail-card life-v8-bills" aria-labelledby="life-v8-bills-heading">
    <div className="life-v8-bills-heading">
      <h3 id="life-v8-bills-heading">Next due</h3>
      <IconButton label={visible ? 'Hide amounts' : 'Show amounts for 10 seconds'} onClick={toggleAmounts}>
        {visible ? <EyeOff/> : <Eye/>}
      </IconButton>
    </div>
    <ul aria-label="Upcoming bills" role="list">
      {bills.map(bill => {
        const label = visible ? bill.label : maskMoney(bill.label);
        return <li key={bill.id} className="life-v8-bill">
          <span className="life-v8-inline-icon"><CalendarClock size={18} aria-hidden="true"/></span>
          <div className="life-v8-inline-copy">
            <strong>{label}</strong>
            <time className="life-v8-muted" dateTime={bill.dueOn}>{moneyDate(bill.dueOn)}</time>
          </div>
          <span className="life-v8-bill-amount">
            {visible ? moneyText(Math.abs(bill.amountMinor)) : <>
              <span aria-hidden="true">{hiddenAmount}</span>
              <span className="v8-visually-hidden">Amount hidden</span>
            </>}
          </span>
          <Link className="v8-control v8-action-button life-v8-bill-action" to={billsPath}
            aria-label={`Mark ${label.replaceAll(hiddenAmount, 'hidden amount')} paid in Money`}>Mark paid in Money</Link>
        </li>;
      })}
    </ul>
    <div className="life-v8-detail-actions">
      <Link className="v8-control v8-action-button v8-primary" to="/money">
        <ArrowRight size={18} aria-hidden="true"/>Open Money
      </Link>
      <Link className="v8-control v8-action-button" to={billsPath}>Review bills</Link>
    </div>
  </section>;
}

export default function LifeMoney() {
  const locked = useMoneyLocked();
  const offline = useLifeOffline();
  const snapshot = useMoneySnapshot(!locked);
  const data = locked ? undefined : snapshot.data;
  const today = data ? moneyViewDate(data) : '';
  const bills = data?.obligations
    .filter(bill => bill.status === 'scheduled' && bill.kind !== 'income' && bill.dueOn >= today)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.id.localeCompare(b.id)).slice(0, 2);
  return <LifePanel page="money" label="Money">
    {locked ? <LifeEmpty title="Money is locked" action={{label: 'Open Money', to: '/money'}}/> : <>
      {offline && <Banner kind="offline" detail={data ? 'Showing bills already loaded on this device.' : 'Reconnect to load your bills.'}/>}
      {!offline && snapshot.isError && <Banner kind="error" title="Bills could not be loaded" onRetry={() => void snapshot.refetch()}/>}
      {!offline && snapshot.isPending && <Skeleton label="Loading bills" rows={2}/>}
      {bills?.length === 0 && <LifeEmpty title="No upcoming bills" action={{label: 'Review bills', to: billsPath}}/>}
      {data && !!bills?.length && <MoneyPrivacyProvider blur={data.settings.blurAmounts}>
        <BillGlance bills={bills} blur={data.settings.blurAmounts}/>
      </MoneyPrivacyProvider>}
    </>}
  </LifePanel>;
}
