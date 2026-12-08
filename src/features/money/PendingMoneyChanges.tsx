import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { MoneySnapshot } from '../../data/money/contract';
import { Sheet } from '../../ui/v8';
import { ShowAmounts, useMoneyPrivacy } from './components';
import { ProposalFields, readProposalValues } from './ProposalFields';
import { cancelPendingMoneyChange, dismissPendingMoneyConflict, pendingMoneyEdit, pendingReplacementId, retryPendingMoneyEdit,
  sendPendingMoneyChange, usePendingMoneyChanges, type PendingMoneyChange } from './pendingMoneyChanges';

function EditSavedChange({ row, snapshot, close }: {row: PendingMoneyChange; snapshot: MoneySnapshot; close: () => void}) {
  const template = pendingMoneyEdit(row)!;
  const [values, setValues] = useState(template), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const {hidden} = useMoneyPrivacy();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (hidden || busy) return;
    setBusy(true);
    try { await retryPendingMoneyEdit(row.id, readProposalValues(values, template)); close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the edited change.'); }
    finally { setBusy(false); }
  }
  return <Sheet open title="Edit saved change" initialDetent="full" onClose={close}
    primary={{label: 'Save and retry', disabled: hidden || busy, onClick: () => form.current?.requestSubmit()}}>
    <p>The original proposal is closed. Your edited values are still saved; check them before retrying.</p>
    {hidden ? <ShowAmounts/> : <form ref={form} onSubmit={submit} className="money-review-editor">
      <ProposalFields values={values} template={template} snapshot={snapshot} onChange={setValues}/>
      {error && <p role="alert">{error}</p>}
    </form>}
  </Sheet>;
}

/** Also survives a page reload; amounts and proposal text stay out of this status surface. */
export function PendingMoneyChanges({snapshot}: {snapshot: MoneySnapshot}) {
  const pending = usePendingMoneyChanges();
  const [editing, setEditing] = useState<string | null>(null);
  const edit = pending.find(row => row.id === editing && pendingMoneyEdit(row));
  if (!pending.length) return null;
  return <><section className="money-pending-changes" aria-label="Pending Money changes" aria-live="polite">
    {pending.map(row => <div className="money-between" key={row.id}>
      <p>{row.status === 'conflict' ? 'This change needs a fresh review. The records changed before it could finish.' :
        row.status === 'retry' ? 'This change is saved on this device. Reconnect and retry to finish saving.' :
          row.status === 'sending' ? 'Saving your Money change…' : row.message}</p>
      {row.status === 'waiting' && Date.now() < row.deadline && <button type="button" className="v8-control v8-action-button"
        onClick={() => { void cancelPendingMoneyChange(row.id).catch(() => undefined); }}>Undo</button>}
      {row.status === 'retry' && <button type="button" className="v8-control v8-action-button" onClick={() => { void sendPendingMoneyChange(row.id); }}>Retry save</button>}
      {row.status === 'conflict' && (pendingMoneyEdit(row) ? <button type="button" className="v8-control v8-action-button"
        onClick={() => setEditing(row.id)}>Edit saved change</button> : pendingReplacementId(row) ?
        <Link className="v8-control v8-action-button" to={`/money/proposals/${pendingReplacementId(row)}`} onClick={() => { void dismissPendingMoneyConflict(row.id); }}>Review edited proposal</Link> :
        <button type="button" className="v8-control v8-action-button" onClick={() => { void dismissPendingMoneyConflict(row.id); }}>Review again</button>)}
    </div>)}
  </section>{edit && <EditSavedChange key={edit.id} row={edit} snapshot={snapshot} close={() => setEditing(null)}/>}</>;
}
