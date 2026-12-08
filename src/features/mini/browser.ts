import {useEffect, useSyncExternalStore} from 'react';
import {authGeneration} from '../../data/authBoundary';
import {readDeviceSession, subscribeDeviceSession} from '../../data/deviceSession';
import {getDemoProfile, getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {
  browserPeek, browserPeekAvailable, browserPeekContext, canObserveBrowserPeekState, openBrowser, resolveBrowserPeekAvailable,
  subscribeBrowserPeekContextReady, subscribeBrowserPeekState, useBrowserPeekAvailable, type BrowserOpenResult, type BrowserPeekContextResult,
} from '../../platform/browser';
import type {BrowserPeekOptions, BrowserPeekState} from '../../platform/bridge';
import {readBrowserLinkPreference, type BrowserLinkPreference} from './browserPreferences';

export type {BrowserPeekContext, BrowserPeekState} from '../../platform/bridge';

export function miniBrowserAvailable(): boolean {
  return isFlagOn('miniBrowser') && browserPeekAvailable();
}

export const useMiniBrowserAvailable = () => useBrowserPeekAvailable(isFlagOn('miniBrowser'));

export function onMiniBrowserContextReady(accept: (destination: 'tutor' | 'notes') => void) {
  const session = browserSession();
  return subscribeBrowserPeekContextReady(event => {
    if (session === browserSession() && miniBrowserAvailable()) accept(event.destination);
  });
}

function browserSession() {
  if (getMode() === 'demo') return `demo:${getDemoProfile()}`;
  const session = readDeviceSession();
  return JSON.stringify([authGeneration(), session?.ownerId, session?.sessionId]);
}

function subscribeSession(check: () => void) {
  const unsubscribe = subscribeDeviceSession(check);
  window.addEventListener('popstate', check);
  return () => { unsubscribe(); window.removeEventListener('popstate', check); };
}

const noSnapshot = () => null;
const noSubscribe = () => () => {};

let peek: BrowserPeekState | null = null;
let peekSession: string | undefined;
let disconnectPeek: (() => void) | undefined;
const peekObservers = new Set<() => void>();

function disposePeek() {
  disconnectPeek?.();
  disconnectPeek = undefined;
  peekSession = undefined;
  updatePeek(null);
}

function keepPeekWhileVisible() {
  if (!peekObservers.size && (!peek || !isFlagOn('miniBrowser') || !canObserveBrowserPeekState())) disposePeek();
}

function updatePeek(state: BrowserPeekState | null) {
  if (peek === state) return;
  peek = state;
  peekObservers.forEach(notify => notify());
}

function connectPeek() {
  const session = browserSession();
  if (peekSession === session) return;
  disposePeek();
  if (!isFlagOn('miniBrowser') || !canObserveBrowserPeekState()) return;
  peekSession = session;
  const stopSession = subscribeSession(() => {
    if (session === browserSession()) return;
    disposePeek();
    if (peekObservers.size) connectPeek();
  });
  const stopBridge = subscribeBrowserPeekState(state => {
    if (peekSession !== session || session !== browserSession() || !isFlagOn('miniBrowser')) return;
    updatePeek(state?.mode === 'full' ? null : state);
    keepPeekWhileVisible();
  });
  disconnectPeek = () => { stopSession(); stopBridge(); };
}

// Native replays metadata once on document load. Start observing as soon as this
// feature loads, before a lazy shell commits or asynchronous discovery finishes.
// activePeek exposes the session-bound buffer only after capability succeeds.
if (typeof window !== 'undefined') connectPeek();

function observePeek(notify: () => void) {
  peekObservers.add(notify);
  connectPeek();
  return () => {
    peekObservers.delete(notify);
    // Keep an open native window observable when navigating between Lemma shells.
    keepPeekWhileVisible();
  };
}

function activePeek(): BrowserPeekState | null {
  return peek && peekSession === browserSession() && miniBrowserAvailable() ? peek : null;
}

export function useBrowserPeekState(): BrowserPeekState | null {
  const available = useMiniBrowserAvailable();
  const observe = isFlagOn('miniBrowser') && canObserveBrowserPeekState();
  return useSyncExternalStore(observe ? observePeek : noSubscribe, available ? activePeek : noSnapshot, noSnapshot);
}

/** Read the selected text only after the owner asks to review context from the current tab. */
export async function readBrowserPeekContext(): Promise<BrowserPeekContextResult> {
  const page = activePeek();
  if (!page) return null;
  const session = browserSession();
  const context = await browserPeekContext();
  const current = activePeek();
  return session === browserSession() && page.tabId === current?.tabId && page.url === current.url ? context : null;
}

type BrowserChoice = Exclude<BrowserLinkPreference, 'ask'>;
type BrowserPrompt = {choose: (choice: BrowserChoice | null) => void};
let prompt: BrowserPrompt | null = null;
const promptObservers = new Set<() => void>();

function publishPrompt(request: BrowserPrompt | null) {
  prompt = request;
  promptObservers.forEach(notify => notify());
}

function askWhere(session: string): Promise<BrowserChoice | null> {
  return new Promise(resolve => {
    const stopSession = subscribeSession(() => {
      if (session !== browserSession()) request.choose(null);
    });
    const request: BrowserPrompt = {choose: choice => {
      if (prompt !== request) return;
      stopSession();
      publishPrompt(null);
      resolve(session === browserSession() ? choice : null);
    }};
    publishPrompt(request);
  });
}

function observePrompt(notify: () => void) {
  promptObservers.add(notify);
  const releasePeek = observePeek(() => {});
  return () => {
    promptObservers.delete(notify);
    releasePeek();
    if (!promptObservers.size) prompt?.choose(null);
  };
}

const readPrompt = () => prompt;
export function useMiniBrowserPrompt(): BrowserPrompt | null {
  const available = useMiniBrowserAvailable();
  useEffect(() => {if (available && peekObservers.size) connectPeek();}, [available]);
  // Register the choice surface before the asynchronous native capability reply.
  // No prompt is published until openMiniBrowser verifies that reply.
  const enabled = isFlagOn('miniBrowser');
  return useSyncExternalStore(enabled ? observePrompt : noSubscribe, enabled ? readPrompt : noSnapshot, noSnapshot);
}

/** A supplied mode is an explicit destination, as with Search's “Open in mini browser.” */
export async function openMiniBrowser({url, from, mode}: Omit<BrowserPeekOptions, 'mode'> & {mode?: BrowserPeekOptions['mode']}): Promise<BrowserOpenResult> {
  const session = browserSession();
  const available = isFlagOn('miniBrowser') && await resolveBrowserPeekAvailable();
  if (session !== browserSession()) return 'opened';
  if (!available) return openBrowser(url);
  prompt?.choose(null);
  const preference = mode ? 'mini' : readBrowserLinkPreference();
  if (preference === 'ask' && !promptObservers.size) return 'failed';
  const choice = preference === 'ask' ? await askWhere(session) : preference;
  // A cancelled or superseded choice has consumed the activation.
  if (!choice || session !== browserSession() || !isFlagOn('miniBrowser')) return 'opened';
  if (choice === 'full') {
    const result = await openBrowser(url);
    if (session !== browserSession()) return 'opened';
    if (result !== 'unsupported') return result;
    return browserPeek({url, from, mode: 'full'});
  }
  const result = await browserPeek({url, from, mode: mode ?? (from === 'tutor' || from === 'reader' ? 'dock' : 'float')});
  if (session !== browserSession()) return 'opened';
  return result === 'unsupported' ? openBrowser(url) : result;
}
