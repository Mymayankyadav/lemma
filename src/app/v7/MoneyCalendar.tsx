import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { onAccountChange } from '../../data/authBoundary';
import { useMoneySnapshot } from '../../data/money/queries';
import { moneyText } from '../../data/money/value';
import { Button } from '../../ui/v7/components';
import { useMoneyLocked } from '../../features/money/appLock';
import { MoneyLink } from '../../features/money/components';
import { maskMoney } from '../../features/money/format';

function windowFor(date: string, view: string, firstDay: number): [string, string] {
  const origin = new Date(`${date}T12:00:00Z`), start = new Date(origin), end = new Date(origin);
  if (view === 'month') { start.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + 1, 0); }
  else if (view === 'week') { start.setUTCDate(start.getUTCDate() - (start.getUTCDay() - firstDay + 7) % 7); end.setTime(start.getTime()); end.setUTCDate(end.getUTCDate() + 6); }
  else if (view === 'agenda') end.setUTCDate(end.getUTCDate() + 29);
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}
/** An opt-in read-only overlay. A bill is never turned into a study block. With `onClose` (V12: opened from the
 *  Calendar menu) the dates show at once and hiding them closes the card. */
export default function MoneyCalendar({ date, view, firstDay, onClose }: { date: string; view: string; firstDay: number; onClose?: () => void }) {
  const locked = useMoneyLocked();
  const [shown, setShown] = useState(onClose !== undefined), [revealed, setRevealed] = useState(false);
  const query = useMoneySnapshot(shown && !locked), [from, to] = windowFor(date, view, firstDay);
  const hidden = query.data?.settings.blurAmounts !== false && !revealed;
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') setRevealed(false); };
    const unsubscribe = onAccountChange(() => setRevealed(false));
    document.addEventListener('visibilitychange', hide);
    return () => { unsubscribe(); document.removeEventListener('visibilitychange', hide); };
  }, []);
  useEffect(() => { setRevealed(false); }, [date, view, query.data?.watermark, locked]);
  if (locked) return <section aria-label="Money calendar" className="v7-card"><MoneyLink to="/money/bills">Unlock Money to see dates</MoneyLink></section>;
  const rows = (query.data?.obligations ?? []).filter(row => row.status === 'scheduled' && row.dueOn >= from && row.dueOn <= to).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return <section aria-label="Money calendar" className="v7-card">
    <Button variant="ghost" aria-expanded={shown} onClick={() => { if (shown && onClose) { onClose(); return; } setShown(value => !value); setRevealed(false); }}>{shown ? 'Hide money dates' : 'Show money dates'}</Button>
    {shown && <>
      {query.isPending && <p role="status">Loading money dates…</p>}
      {query.isError && <p role="alert">Money dates could not load. <Button variant="ghost" onClick={() => { void query.refetch(); }}>Try again</Button></p>}
      {query.data && rows.length === 0 && <p>No money dates in this period.</p>}
      {rows.length > 0 && <ul>{rows.map(row => <li key={row.id}><Link to="/money/bills">{row.dueOn} · {hidden ? maskMoney(row.label) : row.label}</Link> · {hidden ? 'Amount hidden' : moneyText(row.amountMinor)}{row.autopay ? ' · Autopay' : ''}</li>)}</ul>}
      {rows.length > 0 && hidden && <Button variant="ghost" onClick={() => setRevealed(true)}>Show amounts for this visit</Button>}
    </>}
  </section>;
}
