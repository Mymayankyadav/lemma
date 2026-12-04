import { useRef, useState } from 'react';
import { authGeneration } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneyCommand, MoneyReceipt } from '../../data/money/contract';
import { useRefreshMoney } from '../../data/money/queries';
import { useToast } from '../../ui/Toast';

export function commandApplied(receipt: MoneyReceipt) {
  return receipt.status === 'applied' || receipt.status === 'replayed';
}

function receiptMessage(receipt: MoneyReceipt) {
  if (receipt.status === 'conflict') return 'This changed on another screen. Review the latest details and try again.';
  if (receipt.status === 'needs_review') return 'Review the details before saving this change.';
  return 'Lemma could not save this change. Check the details and try again.';
}

export function useMoneyAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const refresh = useRefreshMoney();
  const toast = useToast();

  async function doCommand(command: MoneyCommand, success?: { label: string; undo?: (receipt: MoneyReceipt) => MoneyCommand | null }) {
    if (pending.current) return null;
    pending.current = true;
    setBusy(true);
    setError(null);
    const generation = authGeneration();
    try {
      const receipt = await getMoneyApi().command(command);
      if (generation !== authGeneration()) return null;
      if (!commandApplied(receipt)) {
        setError(receiptMessage(receipt));
        if (receipt.status === 'conflict') await refresh();
        return null;
      }
      await refresh();
      if (generation !== authGeneration()) return null;
      if (success) {
        const undo = success.undo?.(receipt);
        toast(success.label, { tone: 'success', ...(undo ? {
          undoConflictKey: command.resource + ':' + command.target.id,
          action: { label: 'Undo', onClick: async () => {
            if (generation !== authGeneration()) return;
            try {
              const restored = await getMoneyApi().command(undo);
              if (generation !== authGeneration()) return;
              if (!commandApplied(restored)) throw new Error('Undo rejected');
              await refresh();
            } catch { toast('Could not undo the change', { tone: 'danger' }); }
          } },
        } : {}) });
      }
      return receipt;
    } catch {
      setError('Could not save this change. Check your connection and try again.');
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return { busy, error, setError, doCommand, refresh };
}
