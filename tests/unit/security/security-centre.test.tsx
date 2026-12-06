import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {onlineManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {emptySnapshot} from '../../../src/features/security/data';
import {SecurityCentre} from '../../../src/features/security/SecurityCentre';
import {platformPort} from '../../../src/platform/port';

const rpc = vi.hoisted(() => vi.fn());
const appLock = vi.hoisted(() => ({hasMoneyWebPin: vi.fn(() => false), unlockMoneyWeb: vi.fn(async (_pin: string) => false)}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/money/appLock', () => appLock);

test('a paused Stop from the previous account cannot run for the new owner', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {mutations: {retry: false}, queries: {retry: false}}});
  const wasOnline = onlineManager.isOnline();
  const previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    rpc.mockImplementation(() => ({
      abortSignal: () => Promise.resolve({data: emptySnapshot, error: null}),
    }));
    onlineManager.setOnline(true);
    publishAuth({id: 'owner-before'});
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SecurityCentre/></MemoryRouter></QueryClientProvider>));
    const stop = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Stop all AI access');
    expect(stop).toBeDefined();
    await act(async () => stop!.click());
    const confirm = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Confirm Stop');
    expect(confirm).toBeDefined();
    await act(async () => {
      onlineManager.setOnline(false);
      confirm!.click();
    });
    const [queued] = cache.getMutationCache().getAll();
    expect(queued?.state.isPaused).toBe(true);
    await act(async () => publishAuth({id: 'owner-after'}));
    await act(async () => {
      onlineManager.setOnline(true);
      await cache.resumePausedMutations();
    });
    expect(queued.state.error).toEqual(new Error('The signed-in account changed.'));
    expect(rpc.mock.calls.some(([name]) => name === 'life_security_stop')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    onlineManager.setOnline(wasOnline);
    publishAuth(null);
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
  }
});

test('an Android host needs screen protection before security data is displayed', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const cache = new QueryClient();
  const supports = vi.spyOn(platformPort.life,'supports').mockReturnValue(false);
  const protect = vi.spyOn(platformPort.life,'setSecureWindow');
  const previousActEnvironment = Reflect.get(globalThis,'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('Capacitor',{isNativePlatform:() => true,getPlatform:() => 'android'});
  try {
    rpc.mockClear();
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SecurityCentre/></MemoryRouter></QueryClientProvider>));
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Update the app to protect this screen.');
    expect(host.querySelector('button')).toBeNull();
    expect(protect).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    protect.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
    Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',previousActEnvironment);
  }
});

test('Stop checks the current web PIN requirement when the owner confirms', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {mutations: {retry: false}, queries: {retry: false}}});
  const previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    rpc.mockClear().mockImplementation(name => name === 'life_security_stop' ? Promise.resolve({data: {}, error: null}) : ({
      abortSignal: () => Promise.resolve({data: emptySnapshot, error: null}),
    }));
    publishAuth({id: 'owner-web-pin'});
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SecurityCentre/></MemoryRouter></QueryClientProvider>));
    const stop = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Stop all AI access');
    await act(async () => stop!.click());
    const confirm = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Confirm Stop');
    expect(document.querySelector('input[type=password]')).toBeNull();
    appLock.hasMoneyWebPin.mockReturnValue(true);
    await act(async () => confirm!.click());
    expect(appLock.unlockMoneyWeb).toHaveBeenCalledExactlyOnceWith('');
    expect(document.querySelector('input[type=password]')).not.toBeNull();
    expect(document.querySelector('[role=alert]')?.textContent).toBe('Unlock the app to stop access.');
    expect(rpc.mock.calls.some(([name]) => name === 'life_security_stop')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    appLock.hasMoneyWebPin.mockReturnValue(false);
    appLock.unlockMoneyWeb.mockClear();
    publishAuth(null);
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
  }
});

test.each(['unavailable', 'cancelled', 'authenticated'] as const)('Android Stop with %s app lock', async result => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {mutations: {retry: false}, queries: {retry: false}}});
  const supports = vi.spyOn(platformPort.life, 'supports').mockImplementation(method =>
    method === 'setSecureWindow' || (method === 'confirmAppLock' && result !== 'unavailable'));
  const protect = vi.spyOn(platformPort.life, 'setSecureWindow').mockResolvedValue({ok: true});
  const confirmLock = vi.spyOn(platformPort.life, 'confirmAppLock').mockResolvedValue({authenticated: result === 'authenticated'});
  const previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  try {
    rpc.mockClear().mockImplementation(name => name === 'life_security_stop' ? Promise.resolve({data: {}, error: null}) : ({
      abortSignal: () => Promise.resolve({data: emptySnapshot, error: null}),
    }));
    publishAuth({id: 'owner-android'});
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SecurityCentre/></MemoryRouter></QueryClientProvider>));
    expect(protect).toHaveBeenCalledExactlyOnceWith({enabled: true});
    const stop = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Stop all AI access');
    expect(stop?.disabled).toBe(result === 'unavailable');
    if (result === 'unavailable') {
      expect(host.textContent).toContain('Update the app to stop access.');
      expect(confirmLock).not.toHaveBeenCalled();
    } else {
      await act(async () => stop!.click());
      const confirm = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Confirm Stop');
      await act(async () => confirm!.click());
      expect(confirmLock).toHaveBeenCalledOnce();
      if (result === 'cancelled') expect(document.querySelector('[role=alert]')?.textContent).toBe('Unlock the app to stop access.');
    }
    expect(rpc.mock.calls.filter(([name]) => name === 'life_security_stop')).toEqual(
      result === 'authenticated' ? [['life_security_stop', {p_expected_owner: 'owner-android'}]] : [],
    );
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    confirmLock.mockRestore();
    protect.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
    publishAuth(null);
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
  }
});
