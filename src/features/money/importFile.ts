import { onAccountChange } from '../../data/authBoundary';

let pending: File | null = null;
export function setMoneyImportFile(file: File) { pending = file; }
export function takeMoneyImportFile() { const file = pending; pending = null; return file; }
onAccountChange(() => { pending = null; });
