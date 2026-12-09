import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneyCommand, MoneyReceipt } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { useRefreshMoney } from '../../data/money/queries';
import { useToast } from '../../ui/Toast';
import { useSnackbar } from '../../ui/v8';

const MoneySnackbar = createContext<ReturnType<typeof useSnackbar> | null>(null);

export function MoneySnackbarProvider({ children }: { children: ReactNode }) {
  const snackbar = useSnackbar();
  useEffect(() => onAccountChange(snackbar.dismiss), [snackbar.dismiss]);
  return createElement(MoneySnackbar.Provider, { value: snackbar }, children);
}

export function useMoneyNotice() {
  const snackbar = useContext(MoneySnackbar);
  const toast = useToast();
  if (!snackbar) return toast;
  return (message: string, options?: Parameters<typeof toast>[1]) =>
    snackbar.show({ message, action: options?.action, durationMs: options?.duration });
}

/** The v8 Log sheet can bind its Undo to a durable intent's exact deadline. */
export function useOptionalMoneySnackbar() { return useContext(MoneySnackbar); }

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
  const notify = useMoneyNotice();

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
        notify(success.label, { tone: 'success', ...(undo ? {
          undoConflictKey: command.resource + ':' + command.target.id,
          action: { label: 'Undo', onClick: async () => {
            if (generation !== authGeneration()) return;
            try {
              const restored = await getMoneyApi().command(undo);
              if (generation !== authGeneration()) return;
              if (!commandApplied(restored)) throw new Error('Undo rejected');
              await refresh();
            } catch { notify('Could not undo the change', { tone: 'danger' }); }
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

export function setMoneyRuleEnabled(action: ReturnType<typeof useMoneyAction>,
  resource: 'money_policies' | 'money_category_rules', rule: {id: string; version: number; enabled: boolean}, enabled: boolean) {
  return updateMoneyToggle(action, resource, rule, 'enabled', enabled, enabled ? 'Rule turned on' : 'Rule turned off');
}

export function updateMoneyToggle<K extends 'enabled' | 'autopay' | 'hard'>(action: ReturnType<typeof useMoneyAction>,
  resource: 'money_policies' | 'money_category_rules' | 'money_obligations' | 'money_envelopes',
  row: {id: string; version: number} & Record<K, boolean>, key: K, next: boolean, label: string) {
  return action.doCommand(makeMoneyCommand(resource, 'update', {[key]: next}, row.id, row.version), {
    label,
    undo: receipt => {
      const changed = receipt.changed.find(change => change.resource === resource && change.id === row.id);
      return changed ? makeMoneyCommand(resource, 'update', {[key]: row[key]}, row.id, changed.version) : null;
    },
  });
}
