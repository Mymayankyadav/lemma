/**
 * N123 · N4 share-to-Lemma. Text and links open the Capture sheet with the text filled in; PDF, .tex and .md files
 * start a New path with them as sources (the existing upload pipeline). Pure routing plus a one-shot hand-off store.
 */
import type {SharedItem} from './bridge';
import {onAccountChange} from '../data/authBoundary';

export type ShareRoute = {kind: 'capture'; text: string} | {kind: 'new-path' | 'money-import' | 'money-share'; files: NonNullable<SharedItem['files']>} | {kind: 'unsupported'; reason: string};

const sourceMime = /^(application\/pdf|application\/x-tex|text\/x-tex|text\/markdown|text\/x-markdown)$/;
const sourceName = /\.(pdf|tex|latex|ltx|md|markdown)$/i;

/** Where one shared item goes. Pure. */
export function routeShare(item: SharedItem, options: {money?: boolean} = {}): ShareRoute {
  if (item.kind === 'text') {
    const text = [item.subject?.trim(), item.text?.trim()].filter(Boolean).join(' — ').slice(0, 500);
    return text ? {kind: 'capture', text} : {kind: 'unsupported', reason: 'Nothing to add was shared.'};
  }
  if (options.money) {
    const financial = (item.files ?? []).filter(file => /\.(csv|pdf)$/i.test(file.name) || /^(text\/csv|application\/(pdf|csv))$/.test(file.mime));
    if (financial.length) return {kind: financial.length === 1 && /\.csv$/i.test(financial[0].name) ? 'money-import' : 'money-share', files: financial};
  }
  const files = (item.files ?? []).filter(file => sourceMime.test(file.mime) || sourceName.test(file.name));
  if (files.length) return {kind: 'new-path', files};
  return {kind: 'unsupported', reason: 'Lemma can add PDF, .tex and .md files as sources, and text or links as captures.'};
}

/** Files waiting for the New path sheet (read once). */
let pendingSources: File[] = [];
export function holdSharedSources(files: File[]): void {pendingSources.push(...files);if(typeof window!=='undefined')window.dispatchEvent(new Event('lemma:shared-sources'));}
export function takeSharedSources(): File[] {const files = pendingSources; pendingSources = []; return files;}

let pendingMoney: File[] = [];
export function holdMoneyShare(files: File[]): void { pendingMoney = files.slice(0, 10); }
export function takeMoneyShare(): File[] { const files = pendingMoney; pendingMoney = []; return files; }

/** Text waiting for the Capture sheet (read once). */
let pendingCapture: string | null = null;
export function holdCaptureText(text: string): void {pendingCapture = text;}
export function takeCaptureText(): string | null {const text = pendingCapture; pendingCapture = null; return text;}
onAccountChange(() => { pendingMoney = []; pendingSources = []; pendingCapture = null; });

/** What was shared since the last look: always a list, empty when nothing was shared or the plugin answered oddly. */
export async function sharedItems(native: {shareTake(): Promise<{items?: SharedItem[] | null}>}): Promise<SharedItem[]> {
  try {
    const {items} = await native.shareTake();
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
