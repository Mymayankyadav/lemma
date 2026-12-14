import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { recentSession, recentStorageKey } from '../../../src/ui/v7/recentScope';
import { rememberRoomItem } from '../../../src/ui/v7/room';
import { resolveSearchIntent, startSearch, webSearchUrl } from '../../../src/features/search/engine';
import { clearSearchHistory, readSearchHistory, rememberSearchRow, togglePinnedSearchRow } from '../../../src/features/search/history';
import { appendStableRows, groupSearchRows, rankSearchRows } from '../../../src/features/search/ranking';
import type { SearchOptions, SearchProvider, SearchRow } from '../../../src/features/search/types';

const mock = vi.hoisted(() => ({ searchEverything: vi.fn() }));
vi.mock('../../../src/data/search/searchEverything', () => mock);

const now = new Date('2026-12-08T10:00:00Z');
function row(id: string, group: SearchRow['group'] = 'Lemma', score = .5, options: Partial<SearchRow> = {}): SearchRow {
  return { id, group, score, title: id, action: { type: 'navigate', to: `/p/${id}` }, remember: true, ...options };
}
function options(overrides: Partial<SearchOptions> = {}): SearchOptions {
  return { scope: 'all', session: recentSession(), now, ...overrides };
}
function collect(text: string, config = options()) {
  const snapshots: SearchRow[][] = [];
  const stop = startSearch(text, config, rows => snapshots.push(rows));
  return { snapshots, stop, last: () => snapshots.at(-1) ?? [] };
}

beforeEach(() => {
  history.replaceState({}, '', '/?demo=0');
  publishAuth({ id: 'search-owner-a' });
  localStorage.clear();
  sessionStorage.clear();
  mock.searchEverything.mockReset().mockResolvedValue([]);
});
afterEach(() => { publishAuth(null); vi.useRealTimers(); });

describe('Lemma bar ranking', () => {
  it('adds exact, 30-day recency, and previous-open scores, and keeps intent and Ask fixed', () => {
    const exact = row('exact', 'Lemma', .54, { title: 'OrChId' });
    const newOne = row('recent', 'Lemma', .75, { updatedAt: now.toISOString() });
    const old = row('old', 'Lemma', .8, { updatedAt: '2026-11-07T10:00:00Z' });
    const remembered = row('open', 'Lemma', .72);
    const rows = [old, newOne, exact, remembered, row('web', 'Web', .9), row('ask', 'Ask', 1), row('intent', 'Answers', .1, { intent: true })];
    const ranked = rankSearchRows(rows, 'orchid', { now, openCounts: { open: 300 } });
    expect(ranked.map(item => item.id)).toEqual(['intent', 'web', 'open', 'recent', 'exact', 'old', 'ask']);
    expect(rankSearchRows([row('web', 'Web', .1), exact], 'orchid', { webFirst: true })[0].id).toBe('exact');
    expect(rankSearchRows([row('web', 'Web', .1), exact], 'orch', { webFirst: true })[0].id).toBe('web');
    expect(rankSearchRows([row('old', 'Lemma', .79), row('recent', 'Lemma', .7, { updatedAt: '2026-11-23T10:00:00Z' })], '', { now })[0].id).toBe('old');
  });

  it('appends unseen late rows behind visible rows and retains keyboard order across group continuations', () => {
    const early = [row('original'), row('web', 'Web'), row('ask', 'Ask')];
    const late = [row('late1'), row('late2'), row('late3'), row('late4'), row('original')];
    const settled = appendStableRows(early, late);
    expect(settled.map(item => item.id)).toEqual(['original', 'web', 'late1', 'late2', 'late3', 'late4', 'ask']);
    const grouped = groupSearchRows(settled);
    expect(grouped.map(group => [group.name, group.rows.length, group.total, group.showAll])).toEqual([
      ['Lemma', 1, 5, false], ['Web', 1, 1, false], ['Lemma', 3, 5, true], ['Ask', 1, 1, false],
    ]);
    expect(grouped.map(group => group.continued)).toEqual([false, false, true, false]);
    expect(new Set(grouped.map(group => group.id)).size).toBe(4);
    expect(groupSearchRows(settled, new Set(['Lemma'])).flatMap(group => group.rows)).toEqual(settled);
  });
});

describe('Lemma bar provider engine', () => {
  it('streams account matches inside the budget and appends rows after the initial results', async () => {
    vi.useFakeTimers();
    mock.searchEverything.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([
      { kind: 'card', ref_id: 'card-id', title: 'An Orchid', snippet: '«Orchid» reference', url: '/cards/4', host: null, score: .9, updated_at: now.toISOString() },
    ]), 120)));
    const search = collect('orchid');
    expect(search.last().map(item => item.id)).toEqual(['ask']);
    await vi.advanceTimersByTimeAsync(50);
    expect(search.last().map(item => item.id)).toEqual(['search-web', 'ask']);
    await vi.advanceTimersByTimeAsync(70);
    expect(mock.searchEverything).toHaveBeenCalledWith('orchid', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(search.last().map(item => item.id)).toEqual(['search-web', 'lemma:card:card-id', 'ask']);
    expect(search.last()[1].subtitle).toBe('Card · Orchid reference');
    expect(webSearchUrl('orchid & botany')).toBe('https://www.google.com/search?q=orchid%20%26%20botany');
    search.stop();
  });

  it('ranks early Lemma matches before the web on desktop and exact matches first on the phone', async () => {
    vi.useFakeTimers();
    mock.searchEverything.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([
      { kind: 'card', ref_id: 'card-id', title: 'Orchid', snippet: '', url: '/cards/4', host: null, score: .6, updated_at: now.toISOString() },
    ]), 20)));
    const desktop = collect('orch', options());
    const phoneGeneral = collect('orch', options({ webFirst: true }));
    const phoneExact = collect('orchid', options({ webFirst: true }));
    await vi.advanceTimersByTimeAsync(20);
    expect(desktop.last()[0].id).toBe('lemma:card:card-id');
    expect(phoneGeneral.last()[0].id).toBe('search-web');
    expect(phoneExact.last()[0].id).toBe('lemma:card:card-id');
  });

  it('drops timed-out, rejected and cancelled provider results and aborts their signals', async () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    const slow = { id: 'slow', budgetMs: 50, search: vi.fn((_context, signal: AbortSignal) => {
      signal.addEventListener('abort', listener);
      return new Promise<readonly SearchRow[]>(resolve => setTimeout(() => resolve([row('too-slow', 'Browser')]), 51));
    }) };
    const broken: SearchProvider = { id: 'broken', budgetMs: 50, search: () => Promise.reject(Error('unavailable')) };
    mock.searchEverything.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([]), 300)));
    const search = collect('a search', options({ providers: [slow, broken] }));
    await vi.advanceTimersByTimeAsync(249);
    const signal = mock.searchEverything.mock.calls[0][1].signal;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(51);
    expect(signal.aborted).toBe(true);
    expect(search.snapshots).toHaveLength(2);
    expect(listener).toHaveBeenCalledOnce();

    const cancelled = collect('next search', options({ providers: [slow] }));
    await vi.advanceTimersByTimeAsync(1);
    cancelled.stop();
    await vi.advanceTimersByTimeAsync(400);
    expect(cancelled.snapshots).toHaveLength(1);
  });

  it('unites saved links from different sources without moving visible Browser rows', async () => {
    vi.useFakeTimers();
    mock.searchEverything.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([
      { kind: 'collection_row', ref_id: 'orchids', title: 'Orchid care', snippet: '', url: 'https://orchids.example/care',
        host: 'orchids.example', score: .8, updated_at: now.toISOString() },
    ]), 90)));
    const phone: SearchProvider = { id: 'phone', budgetMs: 50, search: () =>
      new Promise(resolve => setTimeout(() => resolve([row('tab', 'Browser'), row('bookmark', 'Saved links')]), 10)) };
    const search = collect('orchid', options({ providers: [phone] }));
    await vi.advanceTimersByTimeAsync(50);
    expect(search.last().map(item => item.id)).toEqual(['tab', 'bookmark', 'search-web', 'ask']);
    await vi.advanceTimersByTimeAsync(40);
    const groups = groupSearchRows(search.last());
    expect(groups.filter(group => !group.continued).map(group => group.name)).toEqual(['Browser', 'Saved links', 'Web', 'Ask']);
    expect(groups.filter(group => group.name === 'Saved links').flatMap(group => group.rows.map(item => item.id))).toEqual(['bookmark', 'lemma:collection_row:orchids']);
  });

  it('blocks all outside providers for Money, including lock, prefix overrides and snapshot matches', async () => {
    const search = vi.fn(() => []);
    const providers = [{ id: 'outside', budgetMs: 50, search }];
    const data = await createDemoMoneyApi().snapshot();
    const snapshot = { ...data, entries: [{ ...data.entries[0], id: 'search-transaction', kind: 'expense' as const, merchantText: 'Unique payee' }] };
    const queries = [collect('how much did I spend on food', options({ providers })),
      collect('@web next bills', options({ providers })), collect('unspecified finance question', options({ providers, scope: 'money' })),
      collect('Unique payee', options({ providers, money: { enabled: true, locked: false, snapshot } })),
      collect('Unique payee', options({ providers, money: { enabled: true, locked: true }, privateMoneyHint: true })),
      collect('Pending payee', options({ providers, deferExternal: true }))];
    await Promise.resolve();
    expect(search).not.toHaveBeenCalled();
    expect(mock.searchEverything).not.toHaveBeenCalled();
    for (const query of queries) expect(query.last().every(item => item.action.type !== 'web' && item.action.type !== 'ask')).toBe(true);
    expect(queries[3].last().map(item => item.title)).toContain('Unique payee');
    expect(resolveSearchIntent('Unique payee', options({ money: { enabled: true, locked: false, snapshot } })).privateMoney).toBe(true);
  });
  it('keeps a private payee result when local classification takes over 20 ms', async () => {
    const data = await createDemoMoneyApi().snapshot();
    const snapshot = { ...data, entries: [{ ...data.entries[0], kind: 'expense' as const, merchantText: 'Unique payee' }] };
    vi.useFakeTimers();
    const search = vi.fn(() => []);
    const found = collect('Unique payee', options({
      money: { enabled: true, locked: false, get snapshot() { vi.advanceTimersByTime(21); return snapshot; } },
      providers: [{ id: 'outside', budgetMs: 50, search }],
    }));
    await Promise.resolve();
    expect(search).not.toHaveBeenCalled();
    expect(mock.searchEverything).not.toHaveBeenCalled();
    expect(found.last().map(item => item.group)).not.toContain('Web');
    expect(found.last().map(item => item.group)).not.toContain('Ask');
    expect(found.last()).toContainEqual(expect.objectContaining({ group: 'Money', title: 'Unique payee' }));
  });

  it.each([false, true])('reserves signed matching ledger amounts before maths when hidden=%s', async hidden => {
    const data = await createDemoMoneyApi().snapshot();
    const snapshot = {...data, entries: [{...data.entries[0], kind: 'expense' as const, amountMinor: -25000}]};
    const search = vi.fn(() => []);
    const access = options({providers: [{id: 'native', budgetMs: 50, search}], money: {enabled: true, locked: false, snapshot, hidden}});
    for (const input of ['250', '-250', '−250', '+250']) {
      const found = collect(input, access);
      expect(resolveSearchIntent(input, access)).toMatchObject({kind: 'money', privateMoney: true});
      expect(found.last().every(row => !['Answers', 'Web', 'Ask'].includes(row.group))).toBe(true);
    }
    await Promise.resolve();
    expect(search).not.toHaveBeenCalled();expect(mock.searchEverything).not.toHaveBeenCalled();
    expect(collect('250 + 1', access).last()[0]).toMatchObject({group: 'Answers', title: '251'});
  });
});

describe('device-local history', () => {
  it('caps recents, stores pins and open counts under one account, and clears both existing recents formats', () => {
    const session = recentSession();
    localStorage.setItem(recentStorageKey('lemma.v7.recent')!, JSON.stringify([{ id: 'old', group: 'Paths', title: 'Old path', to: '/p/old' }]));
    rememberRoomItem({ id: 'room', group: 'Paths', title: 'Room path', to: '/p/room' });
    expect(readSearchHistory(session).recents.map(item => item.id)).toEqual(['old', 'room']);
    for (let index = 0; index < 7; index++) rememberSearchRow(row(`path-${index}`), session);
    rememberSearchRow(row('path-6'), session);
    expect(readSearchHistory(session).recents.map(item => item.id)).toEqual(['path-6', 'path-5', 'path-4', 'path-3', 'path-2']);
    expect(readSearchHistory(session).openCounts['path-6']).toBe(2);
    expect(togglePinnedSearchRow(row('path-6'), session)).toBe(true);
    const idle = collect('', options()).last();
    expect(idle.filter(item => item.id === 'path-6')).toMatchObject([{ group: 'Pinned' }]);
    expect(togglePinnedSearchRow(row('path-6'), session)).toBe(false);
    togglePinnedSearchRow(row('path-6'), session);
    publishAuth({ id: 'search-owner-b' });
    rememberSearchRow(row('stale'), session);
    clearSearchHistory(session);
    expect(readSearchHistory()).toEqual({ recents: [], pins: [], openCounts: {} });
    publishAuth({ id: 'search-owner-a' });
    expect(readSearchHistory().pins).toHaveLength(1);
    clearSearchHistory();
    expect(readSearchHistory()).toEqual({ recents: [], pins: [], openCounts: {} });
    expect(localStorage.getItem(recentStorageKey('lemma.v7.recent')!)).toBeNull();
    expect(localStorage.getItem(recentStorageKey('lemma.v7.room.recent')!)).toBeNull();
  });

  it('does not persist Money, native private data, query actions, command previews or unsafe destinations', () => {
    for (const item of [row('money:entry', 'Money'), row('native', 'Browser', .9, { remember: false }),
      row('request', 'Ask', .1, { action: { type: 'ask', query: 'private' } }),
      row('command', 'Commands', 1, { action: { type: 'command', preview: { id: 'private', title: 'private', detail: 'private' } } }),
      row('injected', 'Lemma', .5, { action: { type: 'navigate', to: '//example.org' } })]) {
      rememberSearchRow(item);
      expect(togglePinnedSearchRow(item)).toBe(false);
    }
    expect(readSearchHistory()).toEqual({ recents: [], pins: [], openCounts: {} });
  });
});

import {settledIdleRows,settledSearchRows} from '../../../src/features/search/ranking';
it('settles only after all providers complete, with final rows published before the status',async()=>{
 vi.useFakeTimers();
 mock.searchEverything.mockResolvedValue([]);
 const rows:SearchRow[][]=[];
 const complete=vi.fn();
 const provider:SearchProvider={id:'slow',budgetMs:300,search:()=>new Promise(resolve=>setTimeout(()=>resolve([row('late','Browser')]),120))};
 startSearch('orchid',options({providers:[provider]}),value=>rows.push(value),complete);
 await vi.advanceTimersByTimeAsync(119);
 expect(complete).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);
 expect(complete).toHaveBeenCalledExactlyOnceWith(false);
 expect(rows.at(-1)?.some(item=>item.id==='late')).toBe(true);
});
it('signals a rejected provider rather than treating the failed read as successful empty',async()=>{
 vi.useFakeTimers();
 mock.searchEverything.mockRejectedValue(Error('offline'));
 const complete=vi.fn();
 startSearch('orchid',options({scope:'study'}),()=>{},complete);
 await vi.advanceTimersByTimeAsync(1);
 expect(complete).toHaveBeenCalledExactlyOnceWith(true);
});
it('makes idle actions part of keyboard order and coalesces late groups for the settled view',()=>{
 const idle=settledIdleRows('all',23);
 expect(idle.map(item=>item.title)).toEqual(['Your paths','Review cards','Ask Claude','Start a focus','Search the web']);
 expect(idle.find(item=>item.id==='idle-focus')?.action).toEqual({type:'navigate',to:'/?quick=1'});
 expect(settledIdleRows('web',23).map(item=>item.title)).toEqual(['Search the web']);
 expect(settledSearchRows([row('first'),row('web','Web'),row('late')]).map(item=>item.id)).toEqual(['first','late','web']);
});
