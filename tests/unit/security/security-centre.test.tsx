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
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/money/appLock', () => ({hasMoneyWebPin: () => false}));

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
  const discover = vi.spyOn(platformPort,'discover').mockReturnValue({kind:'unsupported',methods:[]});
  const native = vi.spyOn(platformPort,'native');
  const previousActEnvironment = Reflect.get(globalThis,'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('Capacitor',{isNativePlatform:() => true,getPlatform:() => 'android'});
  try {
    rpc.mockClear();
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SecurityCentre/></MemoryRouter></QueryClientProvider>));
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Update the app to protect this screen.');
    expect(host.querySelector('button')).toBeNull();
    expect(native).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    native.mockRestore();
    discover.mockRestore();
    vi.unstubAllGlobals();
    Reflect.set(globalThis,'IS_REACT_ACT_ENVIRONMENT',previousActEnvironment);
  }
});
