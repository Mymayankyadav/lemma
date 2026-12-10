/**
 * N123 · N4 share-to-Lemma. Text and links open the Capture sheet with the text filled in; PDF, .tex and .md files
 * start a New path with them as sources (the existing upload pipeline). Pure routing plus a one-shot hand-off store.
 */
import type {SharedItem, ShareTakeOptions} from './bridge';
import {authGeneration, authOwner, authSignedOut} from '../data/authBoundary';
import {readDeviceSession, subscribeDeviceSession} from '../data/deviceSession';

export type ShareRoute = {kind: 'capture' | 'money-ask'; text: string} | {kind: 'new-path' | 'money-import' | 'money-share'; files: NonNullable<SharedItem['files']>} | {kind: 'unsupported'; reason: string};

const sourceMime = /^(application\/pdf|application\/x-tex|text\/x-tex|text\/markdown|text\/x-markdown)$/i;
const sourceName = /\.(pdf|tex|latex|ltx|md|markdown)$/i;
const moneyMime = /^(text\/(csv|comma-separated-values|tab-separated-values)|application\/(pdf|csv|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)|image\/(jpeg|png|webp))$/i;
const moneyName = /\.(csv|tsv|xls|xlsx|pdf|jpe?g|png|webp)$/i;
export const isSharedStudyFile = (name: string, mime: string) => sourceMime.test(mime) || sourceName.test(name);
export const isSharedMoneyFile = (name: string, mime: string) => moneyMime.test(mime) || moneyName.test(name);

/** Where one shared item goes. Pure. */
export function routeShare(item: SharedItem, options: {money?: boolean} = {}): ShareRoute {
  if (item.kind === 'text') {
    const text = [item.subject?.trim(), item.text?.trim()].filter(Boolean).join(' — ').slice(0, 500);
    if (options.money) {
      const links = text.match(/https?:\/\/[^\s<>]+/gi) ?? [];
      const product = links.some(link => {
        try { return /^(?:[a-z0-9-]+\.)*(?:amazon\.in|amazon\.com|amzn\.in|amzn\.to|flipkart\.com|fkrt\.cc|myntra\.com|ajio\.com)$/i.test(new URL(link).hostname); }
        catch { return false; }
      });
      // Strip the subject/link separator without removing a price's trailing /-.
      const description = text.replace(/https?:\/\/[^\s<>]+/gi,'').replace(/^[\s—]+|[\s—]+$/g,'').trim();
      const priced = /(?:₹|\b(?:rs\.?|inr)\s*)\s*[0-9०-९]|[0-9०-९][0-9०-९,.]*\s*(?:rs\b|inr\b|\/-)/i.test(description.normalize('NFKC'));
      if (product || priced) return {kind:'money-ask',text:description || 'Shared product'};
    }
    return text ? {kind: 'capture', text} : {kind: 'unsupported', reason: 'Nothing to add was shared.'};
  }
  const shared = item.files ?? [];
  if (options.money && shared.some(file => isSharedMoneyFile(file.name, file.mime))) {
    return {kind: 'money-share', files: shared.filter(file => isSharedMoneyFile(file.name, file.mime) || isSharedStudyFile(file.name, file.mime))};
  }
  const files = shared.filter(file => isSharedStudyFile(file.name, file.mime));
  if (files.length) return {kind: 'new-path', files};
  return {kind: 'unsupported', reason: 'Lemma can add PDF, .tex and .md files as sources, and text or links as captures.'};
}

/** A restored notebook may receive its first SDK confirmation while Android is delivering a share. */
export function bindShareSession(): () => boolean {
  const generation = authGeneration();
  const awaitingAuth = !authOwner() && !authSignedOut();
  const restored = readDeviceSession();
  return () => {
    const saved = readDeviceSession();
    if (saved?.ownerId !== restored?.ownerId || saved?.sessionId !== restored?.sessionId) return false;
    if (authGeneration() === generation) return true;
    return awaitingAuth && !!restored && authGeneration() === generation + 1 && authOwner() === restored.ownerId;
  };
}

type PendingCapture = Readonly<{id: number; text: string}>;
const pendingCaptures: PendingCapture[] = [];
let captureSequence = 0;
let pendingSources: File[] = [];
let pendingMoney: File[] = [];
let activeStaging: (() => boolean) | null = null;

function clearStaging(): void {
  pendingSources = [];
  pendingMoney = [];
  pendingCaptures.length = 0;
  activeStaging = null;
}
function stageForCurrentSession(): void {
  if (activeStaging?.()) return;
  clearStaging();
  activeStaging = bindShareSession();
}
if (typeof window !== 'undefined') subscribeDeviceSession(() => { if (!activeStaging?.()) clearStaging(); });

/** Files waiting for the New path sheet (read once). */
export function holdSharedSources(files: File[]): void {
  stageForCurrentSession();
  pendingSources.push(...files);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lemma:shared-sources'));
}
export function takeSharedSources(): File[] {
  const files = activeStaging?.() ? pendingSources : [];
  pendingSources = [];
  return files;
}

export const MONEY_SHARE_RECEIVED = 'lemma:money-shared';
export function holdMoneyShare(files: File[]): void {
  stageForCurrentSession();
  pendingMoney.push(...files);
}
/** Keep acknowledged native bytes until the chooser commits a destination or cancellation. */
export function peekMoneyShare(): File[] {
  return activeStaging?.() ? [...pendingMoney] : [];
}
export function acknowledgeMoneyShare(file: File): void {
  if (!activeStaging?.()) return;
  const index = pendingMoney.indexOf(file);
  if (index >= 0) pendingMoney.splice(index, 1);
}
export function takeMoneyShare(): File[] {
  const files = activeStaging?.() ? pendingMoney : [];
  pendingMoney = [];
  return files;
}

/** Texts waiting for Capture, in the order the native queue supplied them. */
export function holdCaptureText(text: string): void {
  stageForCurrentSession();
  pendingCaptures.push({id: ++captureSequence, text});
}
/** Render only peeks: React may render a sheet twice or abandon it before committing. */
export function peekCaptureText(): PendingCapture | null { return activeStaging?.() ? pendingCaptures[0] ?? null : null; }
/** A committed sheet acknowledges its own item, once even when effects replay. */
export function acknowledgeCaptureText(id: number): void { if (peekCaptureText()?.id === id) pendingCaptures.shift(); }
export function takeCaptureText(): string | null { return activeStaging?.() ? pendingCaptures.shift()?.text ?? null : null; }

/** What was shared since the last look: always a list, empty when nothing was shared or the plugin answered oddly. */
export async function sharedItems(
  native: {shareTake(options?: ShareTakeOptions): Promise<{items?: SharedItem[] | null}>},
  isCurrent = bindShareSession(),
  options?: ShareTakeOptions,
): Promise<SharedItem[]> {
  try {
    const {items} = await native.shareTake(options);
    return isCurrent() && Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
