import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchEverything } from '../../../src/data/search/searchEverything';

const mocks = vi.hoisted(() => ({ mode: 'live', rpc: vi.fn() }));
vi.mock('../../../src/data/mode', () => ({ getMode: () => mocks.mode }));
vi.mock('../../../src/data/live/client', () => ({ liveClient: () => ({ rpc: mocks.rpc }) }));

afterEach(() => { mocks.mode = 'live'; mocks.rpc.mockReset(); vi.restoreAllMocks(); });

describe('searchEverything', () => {
  it('passes the bounded query, kinds, limit and abort signal to the single RPC', async () => {
    const controller = new AbortController();
    const row = { kind: 'book', ref_id: 'book-id', title: 'Orchid', snippet: '«Orchid»', url: null, host: null, updated_at: '2026-12-08', score: 0.5 };
    const abortSignal = vi.fn().mockResolvedValue({ data: [row], error: null });
    mocks.rpc.mockReturnValue({ abortSignal });
    await expect(searchEverything(' orchid ', { kinds: ['book'], limit: 5, signal: controller.signal })).resolves.toEqual([row]);
    expect(mocks.rpc).toHaveBeenCalledWith('search_everything', { q: 'orchid', kinds: ['book'], lim: 5 });
    expect(abortSignal).toHaveBeenCalledWith(controller.signal);
  });

  it('uses RPC defaults and keeps Unicode characters whole at the query boundary', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const q = 'a'.repeat(511) + '🦉';
    await expect(searchEverything(` ${q}extra `)).resolves.toEqual([]);
    expect(mocks.rpc).toHaveBeenCalledWith('search_everything', { q, kinds: null, lim: 40 });
  });

  it('never invokes the live client in demo, offline, or for empty or canceled searches', async () => {
    mocks.mode = 'demo';
    await expect(searchEverything('orchid')).resolves.toEqual([]);
    mocks.mode = 'live';
    await expect(searchEverything(' ')).resolves.toEqual([]);
    await expect(searchEverything('orchid', { signal: AbortSignal.abort() })).resolves.toEqual([]);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(searchEverything('orchid')).resolves.toEqual([]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('leaves a live failure for the provider to handle', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: new Error('unavailable') });
    await expect(searchEverything('orchid')).rejects.toThrow('unavailable');
  });
});
