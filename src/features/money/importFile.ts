import { useEffect, useState } from 'react';
import { onAccountChange } from '../../data/authBoundary';

export type MoneyImportRoute = '/money/import' | '/money/invest/import' | '/money/receipt' | '/money/ask';
let pending: { file: File; route: MoneyImportRoute } | null = null;

export function setMoneyImportFile(file: File, route: MoneyImportRoute = '/money/import') { pending = { file, route }; }

export function useMoneyImportFile(route: MoneyImportRoute): File | null {
  const [draft] = useState(() => pending?.route === route ? pending : null);
  useEffect(() => { if (draft && draft === pending) pending = null; }, [draft]);
  return draft?.file ?? null;
}

onAccountChange(() => { pending = null; });
