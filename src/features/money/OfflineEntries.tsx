import { useEffect, useState } from 'react';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { discardDeclinedMoneyCommand, listMoneyOutbox, MONEY_OUTBOX_CHANGED } from '../../data/money/outbox';
import { Button } from '../../ui/v7/components';
import { Amount, MoneyError, MoneyRow, MoneySection, PrivateText } from './components';
import { moneyDate } from './format';

export function OfflineEntries() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listMoneyOutbox>>>([]);
  const [discarding, setDiscarding] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const generation = authGeneration();
    let active = true;
    let sequence = 0;
    const read = () => {
      const requested = ++sequence;
      void listMoneyOutbox().then(items => {
        if (active && generation === authGeneration() && requested === sequence) setRows(items);
      }).catch(() => {});
    };
    read();
    const unsubscribe = onAccountChange(() => { setRows([]); setDiscarding(''); setError(''); });
    window.addEventListener(MONEY_OUTBOX_CHANGED, read);
    window.addEventListener('storage', read);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(MONEY_OUTBOX_CHANGED, read);
      window.removeEventListener('storage', read);
    };
  }, []);
  if (!rows.length) return null;
  async function discard(id: string) {
    setDiscarding(id); setError('');
    try { await discardDeclinedMoneyCommand(id); }
    catch { setError('Could not discard this device entry. Try again.'); }
    finally { setDiscarding(''); }
  }
  return <MoneySection title="Pending on this device"><div className="v7-card money-list">
    {rows.map(row => <MoneyRow key={row.id} title={<PrivateText>{row.merchant || 'Manual entry'}</PrivateText>}
      meta={[row.valueOn ? moneyDate(row.valueOn) : '', row.status === 'queued' ? 'Waiting to sync' : 'Sync needs review'].filter(Boolean).join(' · ')}
      trailing={<><Amount minor={row.amountMinor} signed/>{row.status === 'review' &&
        <Button disabled={!!discarding} onClick={() => void discard(row.id)}>Discard device copy</Button>}</>}/>)}
    {error && <MoneyError>{error}</MoneyError>}
  </div></MoneySection>;
}
