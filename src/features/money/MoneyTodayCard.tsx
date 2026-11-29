import { useEffect, useState } from 'react';
import { CalendarClock, ChevronRight, IndianRupee } from 'lucide-react';
import { Link } from 'react-router';
import type { MoneyTodayCard as TodayCardModel } from '../../data/money/contract';
import { hiddenAmount, maskMoney, moneyDate, moneyText } from './format';
import { Grade } from './components';
import './money.css';

export function MoneyTodayCard({ card }: { card: TodayCardModel }) {
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    const conceal = () => { if (document.visibilityState === 'hidden') setRevealed(false); };
    document.addEventListener('visibilitychange', conceal);
    return () => document.removeEventListener('visibilitychange', conceal);
  }, []);
  if (card.hidden) return null;
  const hidden = card.blurAmounts && !revealed;
  const fact = card.todayAllowance ?? card.safeToSpend ?? card.availableNow;
  const hasFigure = fact.grade !== 'missing';
  const urgent = card.urgent;
  return <section className="v7-card money-today-card" aria-label="Money">
    <Link to="/money" className="money-today-link"><IndianRupee aria-hidden="true"/><strong>Money</strong><ChevronRight aria-hidden="true"/></Link>
    {hasFigure && <div className="money-today-amount">
      {hidden ? <button type="button" className="money-today-reveal" onClick={() => setRevealed(true)} aria-label="Amount hidden. Double-tap to show">{hiddenAmount} <span>Show</span></button>
        : <strong className="money-number">{moneyText(fact.value)} {card.todayAllowance ? 'safe today' : card.safeToSpend ? 'safe to spend' : 'available now'}</strong>}
      <Grade grade={fact.grade} asOf={fact.asOf}/>
    </div>}
    {card.todayAllowance && card.safeToSpend && card.horizonOn && <p className="money-meta">{hidden ? hiddenAmount : moneyText(card.safeToSpend.value)} until {moneyDate(card.horizonOn)}</p>}
    {urgent && <p className="money-today-due"><CalendarClock aria-hidden="true"/>{hidden ? maskMoney(urgent.label) : urgent.label} {hidden ? hiddenAmount : moneyText(Math.abs(urgent.amountMinor))} · {moneyDate(urgent.dueOn)}</p>}
  </section>;
}

export default MoneyTodayCard;
