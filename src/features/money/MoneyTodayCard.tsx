import { useEffect, useState } from 'react';
import { CalendarClock, ChevronRight, IndianRupee } from 'lucide-react';
import { Link } from 'react-router';
import { onAccountChange } from '../../data/authBoundary';
import type { MoneyTodayCard as TodayCardModel } from '../../data/money/contract';
import { useMoneyLocked } from './appLock';
import { amountCheckName, confirmAmountPasskey, hasAmountPasskey, useAmountsRevealed } from './amountReveal';
import { toast } from '../../ui/Toast';
import { hiddenAmount, maskMoney, moneyDate, moneyText, spendingCeilingText } from './format';
import { Grade } from './components';
import './money.css';

export function MoneyTodayCard({card, embedded = false}: {card: TodayCardModel; embedded?: boolean}) {
  const locked = useMoneyLocked();
  const [revealed, setRevealed] = useState(false);
  // N302: amounts shown with the passkey stay shown here too until the app is left.
  const visit = useAmountsRevealed();
  useEffect(() => {
    const conceal = () => { if (document.visibilityState === 'hidden') setRevealed(false); };
    const unsubscribe = onAccountChange(() => setRevealed(false));
    document.addEventListener('visibilitychange', conceal);
    return () => { unsubscribe(); document.removeEventListener('visibilitychange', conceal); };
  }, []);
  if (card.hidden) return null;
  const hidden = card.blurAmounts && !revealed && !visit;
  function show() {
    if (!hasAmountPasskey()) { setRevealed(true); return; }
    const failed = () => toast(`Amounts stay hidden: the ${amountCheckName()} was not confirmed.`, { tone: 'danger' });
    void confirmAmountPasskey().then(ok => { if (!ok) failed(); }, failed);
  }
  const usable = (fact: TodayCardModel['safeToSpend'] | undefined) => fact && typeof fact.value === 'number' && fact.grade !== 'missing' ? fact : null;
  const allowance = usable(card.todayAllowance), safe = usable(card.safeToSpend);
  const fact = allowance ?? safe ?? usable(card.availableNow);
  const urgent = card.urgent;
  const Container = embedded ? 'div' : 'section';
  return <Container className={embedded ? 'money-today-card' : 'v7-card money-today-card'} aria-label={embedded ? undefined : 'Money'}>
    <Link to="/money" className="money-today-link" data-v7-state="row"><IndianRupee aria-hidden="true"/><strong>Money</strong><ChevronRight aria-hidden="true"/></Link>
    {!locked && fact && <div className="money-today-amount">
      {hidden ? <button type="button" className="money-today-reveal money-number" data-v7-state="button" onClick={show} aria-label="Amount hidden. Double-tap to show">{hiddenAmount} <span>Show</span></button>
        : <strong className="money-number">{allowance || safe ? spendingCeilingText(fact.value, !!allowance) : moneyText(fact.value)} {allowance ? 'safe today' : safe ? 'safe to spend' : 'available now'}</strong>}
      <Grade grade={fact.grade} asOf={fact.asOf}/>
    </div>}
    {!locked && allowance && safe && card.horizonOn && <p className="money-meta">{hidden ? hiddenAmount : spendingCeilingText(safe.value)} until {moneyDate(card.horizonOn)}</p>}
    {!locked && urgent && <p className="money-today-due"><CalendarClock aria-hidden="true"/>{hidden ? maskMoney(urgent.label) : urgent.label} {hidden ? hiddenAmount : moneyText(Math.abs(urgent.amountMinor))} · {moneyDate(urgent.dueOn)}</p>}
  </Container>;
}

export default MoneyTodayCard;
