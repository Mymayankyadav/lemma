import { useEffect, useState, useSyncExternalStore } from 'react';
import { subscribeDeviceSession } from '../../data/deviceSession';
import type { MoneySnapshot } from '../../data/money/contract';
import { discardMoneyCommand, listMoneyOutbox, MONEY_OUTBOX_CHANGED, moneyOutboxBinding, retryMoneyCommand, type MoneyOutboxRow } from '../../data/money/outbox';
import { Button, Sheet } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { accountName } from './Accounts';
import { Amount, MoneyError, MoneyRow, MoneySection, PrivateText } from './components';
import { moneyDate } from './format';

const stateLabel = {
  queued: 'Waiting to sync',
  'previous-session': 'Saved during an earlier sign-in',
  expired: 'Sync window expired',
  review: 'Sync needs review',
  unavailable: 'Details unavailable on this device',
};

export function OfflineEntries({ snapshot }: { snapshot: MoneySnapshot }) {
  const binding = useSyncExternalStore(subscribeDeviceSession, moneyOutboxBinding, () => null);
  return binding && <PendingEntries key={binding} snapshot={snapshot} binding={binding}/>;
}

function PendingEntries({ snapshot, binding }: { snapshot: MoneySnapshot; binding: string }) {
  const [rows, setRows] = useState<MoneyOutboxRow[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState(false);
  const [error, setError] = useState('');
  const online = useOnline();
  useEffect(() => {
    let active = true;
    let sequence = 0;
    const read = () => {
      const requested = ++sequence;
      void listMoneyOutbox().then(items => {
        if (active && binding === moneyOutboxBinding() && requested === sequence) { setRows(items); setReadError(false); }
      }).catch(() => {
        if (active && binding === moneyOutboxBinding() && requested === sequence) setReadError(true);
      });
    };
    read();
    window.addEventListener(MONEY_OUTBOX_CHANGED, read);
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      active = false;
      window.removeEventListener(MONEY_OUTBOX_CHANGED, read);
      window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [binding]);
  if (!rows.length && !readError) return null;
  const selected = rows.find(row => row.id === selectedId);
  const account = selected && snapshot.accounts.find(row => row.id === selected.accountId);
  const category = selected && snapshot.categories.find(row => row.id === selected.categoryId);
  const needsReview = rows.some(row => row.status !== 'queued');
  function close() { setSelectedId(''); setConfirming(false); setError(''); }
  async function resolve(discard: boolean) {
    if (busy || !selected || binding !== moneyOutboxBinding()) return;
    setBusy(true); setError('');
    try {
      if (discard) { await discardMoneyCommand(selected.id); close(); return; }
      const status = await retryMoneyCommand(selected.id);
      if (status === 'applied') close();
      else setError(status === 'review' ? 'The ledger declined this entry. Its details are still saved here.' : 'Could not confirm sync. The entry is still saved here.');
    } catch { setError(discard ? 'Could not discard this device entry. Try again.' : 'Could not sync this device entry. Try again.'); }
    finally { setBusy(false); }
  }
  return <MoneySection title="Pending on this device">
    {readError && <MoneyError>Could not read your pending money entries on this device.</MoneyError>}
    {rows.length > 0 && <div className="v7-card money-list">
      {needsReview && <p className="money-meta money-list-note" role="status">Some entries need your review before they can sync. Their details stay on this device.</p>}
      {rows.map(row => <MoneyRow key={row.id} title={<PrivateText>{row.merchant || 'Manual entry'}</PrivateText>}
        meta={[row.valueOn ? moneyDate(row.valueOn) : '', stateLabel[row.status]].filter(Boolean).join(' · ')}
        onClick={row.status !== 'queued' ? () => { setSelectedId(row.id); setError(''); } : undefined}
        trailing={row.amountMinor !== undefined && <Amount minor={row.amountMinor} signed detail={row.amountMinor % 100 !== 0}/>}/>)}
    </div>}
    {selected && <Sheet open title={confirming ? 'Discard this device entry?' : 'Review device entry'} onClose={() => { if (!busy) close(); }}
      className="money-sheet" surfaceRole={confirming ? 'S5' : undefined}>
      <div className="money-form">
        {confirming ? <p>This permanently removes the saved details from this device.</p> : <>
          <p>{stateLabel[selected.status]}.</p>
          {selected.valueOn && <div className="v7-card money-list">
            <MoneyRow title={<PrivateText>{selected.merchant || 'Manual entry'}</PrivateText>} meta={moneyDate(selected.valueOn)}
              trailing={<Amount minor={selected.amountMinor} signed detail={Boolean(selected.amountMinor && selected.amountMinor % 100)}/>}/>
            {account && <MoneyRow title="Account" trailing={<PrivateText>{accountName(account)}</PrivateText>}/>}
            {category && <MoneyRow title="Category" trailing={<PrivateText>{category.label}</PrivateText>}/>}
            {selected.note && <MoneyRow title="Note" meta={<PrivateText>{selected.note}</PrivateText>}/>}
          </div>}
          {selected.status !== 'unavailable' && !online && <p className="money-meta">Connect to retry sync.</p>}
        </>}
        {error && <MoneyError>{error}</MoneyError>}
        <div className="money-actions">
          {confirming ? <><Button disabled={busy} onClick={() => { setConfirming(false); setError(''); }}>Keep device entry</Button>
            <Button variant="primary" destructive loading={busy} onClick={() => void resolve(true)}>Discard entry</Button></> : <>
            {selected.status !== 'unavailable' && <Button variant="primary" loading={busy} disabled={!online} onClick={() => void resolve(false)}>Retry sync</Button>}
            <Button disabled={busy} onClick={() => { setConfirming(true); setError(''); }}>Discard device copy</Button>
          </>}
        </div>
      </div>
    </Sheet>}
  </MoneySection>;
}
