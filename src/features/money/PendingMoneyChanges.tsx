import { cancelPendingMoneyChange, dismissPendingMoneyConflict, sendPendingMoneyChange, usePendingMoneyChanges } from './pendingMoneyChanges';

/** Also survives a page reload; amounts and proposal text stay out of this status surface. */
export function PendingMoneyChanges() {
  const pending = usePendingMoneyChanges();
  if (!pending.length) return null;
  return <section className="money-pending-changes" aria-label="Pending Money changes" aria-live="polite">
    {pending.map(row => <div className="money-between" key={row.id}>
      <p>{row.status === 'conflict' ? 'This change needs a fresh review. The records changed before it could finish.' :
        row.status === 'retry' ? 'This change is saved on this device. Reconnect and retry to finish saving.' :
          row.status === 'sending' ? 'Saving your Money change…' : row.message}</p>
      {row.status === 'waiting' && Date.now() < row.deadline && <button type="button" className="v8-control v8-action-button"
        onClick={() => { void cancelPendingMoneyChange(row.id).catch(() => undefined); }}>Undo</button>}
      {row.status === 'retry' && <button type="button" className="v8-control v8-action-button" onClick={() => { void sendPendingMoneyChange(row.id); }}>Retry save</button>}
      {row.status === 'conflict' && <button type="button" className="v8-control v8-action-button" onClick={() => { void dismissPendingMoneyConflict(row.id); }}>Review again</button>}
    </div>)}
  </section>;
}
