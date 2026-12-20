import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {BOOT_RELOAD_KEY, createLazyModule, isModuleFetchError, reloadOnceAfterBootFailure, runBoot} from '../../../src/app/lazyModule';

// BUG2219: the CI trace of OS-L84's audit showed the boot import's top module fetch again (200) under ?lemma-retry while
// its static dependencies, aborted 40 ms into the page, stayed failed in the document's module map. Every attempt then
// rejected the same way. The loader below reproduces that document: each attempt in it fails.
const failure = () => new TypeError('Failed to fetch dynamically imported module: http://cdn.invalid/lemma/assets/mount-test.js');

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

/** One document: its module map remembers the failed dependency, so its loader never succeeds. */
function brokenDocument() {
  const load = vi.fn(async (): Promise<{mountApp: () => void}> => { throw failure(); });
  return {load, app: createLazyModule(load)};
}

async function settle<T>(promise: Promise<T>) {
  await vi.advanceTimersByTimeAsync(2_500);
  return promise;
}

describe('BUG2219 boot recovery from a failed shared chunk', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reloads once instead of showing the recovery page when a static dependency stays failed', async () => {
    const storage = new MemoryStorage(), reload = vi.fn(), recover = vi.fn();
    const {load, app} = brokenDocument();
    await settle(runBoot(app, () => undefined, recover, {storage, reload}));
    expect(load).toHaveBeenCalledTimes(3); // the existing retry budget runs first and cannot reach the dependency
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
    expect(storage.getItem(BOOT_RELOAD_KEY)).not.toBeNull();
  });

  it('shows the recovery page when the reloaded document fails again, without a second reload', async () => {
    const storage = new MemoryStorage(), reload = vi.fn(), recover = vi.fn();
    await settle(runBoot(brokenDocument().app, () => undefined, recover, {storage, reload}));
    await settle(runBoot(brokenDocument().app, () => undefined, recover, {storage, reload}));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('boots normally in the reloaded document and clears the guard for a later boot', async () => {
    const storage = new MemoryStorage(), reload = vi.fn(), recover = vi.fn(), mountApp = vi.fn();
    await settle(runBoot(brokenDocument().app, () => undefined, recover, {storage, reload}));
    const healthy = createLazyModule(async () => ({mountApp}));
    await settle(runBoot(healthy, module => module.mountApp(), recover, {storage, reload}));
    expect(mountApp).toHaveBeenCalledTimes(1);
    expect(storage.getItem(BOOT_RELOAD_KEY)).toBeNull();
    expect(recover).not.toHaveBeenCalled();
  });

  it('reloads once when the first screen\'s shell chunk fails after the app mounted', async () => {
    const storage = new MemoryStorage(), reload = vi.fn(), recover = vi.fn(), mountApp = vi.fn();
    const shell = createLazyModule(async () => { throw failure(); });
    const app = createLazyModule(async () => ({mountApp}));
    await settle(runBoot(app, module => { module.mountApp(); return shell.read(); }, recover, {storage, reload}));
    expect(mountApp).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
    // With the guard already set the app's own error screen stays; neither a reload nor the boot page replaces it.
    await settle(runBoot(app, () => createLazyModule(async () => { throw failure(); }).read(), recover, {storage, reload}));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it('never reloads for an error that is not a module fetch, and rethrows one from mounting', async () => {
    const storage = new MemoryStorage(), reload = vi.fn(), recover = vi.fn();
    const broken = createLazyModule(async () => { throw new Error('Mount script error'); });
    await settle(runBoot(broken, () => undefined, recover, {storage, reload}));
    expect(reload).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledTimes(1);
    const app = createLazyModule(async () => ({}));
    const rejected = expect(runBoot(app, () => { throw new Error('Render failed'); }, recover, {storage, reload}))
      .rejects.toThrow('Render failed');
    await vi.advanceTimersByTimeAsync(2_500);
    await rejected;
    expect(reload).not.toHaveBeenCalled();
  });

  it('shows the recovery page when session storage is unavailable, so it can never loop', async () => {
    const reload = vi.fn(), recover = vi.fn();
    await settle(runBoot(brokenDocument().app, () => undefined, recover, {storage: null, reload}));
    expect(reload).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('recognises the browsers\' module fetch messages only', () => {
    expect(isModuleFetchError(failure())).toBe(true);
    expect(isModuleFetchError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isModuleFetchError(new TypeError('error loading dynamically imported module: x'))).toBe(true);
    expect(isModuleFetchError(new Error('Shell unavailable'))).toBe(false);
    expect(reloadOnceAfterBootFailure(new Error('Shell unavailable'), {storage: new MemoryStorage(), reload: vi.fn()})).toBe(false);
  });
});
