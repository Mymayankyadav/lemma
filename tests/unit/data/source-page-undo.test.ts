import {beforeEach, describe, expect, it, vi} from 'vitest';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {DemoAdapter, demoSeedFixture} from '../../../src/data/demo/adapter';

const mock = vi.hoisted(() => ({from: vi.fn(), getUser: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: mock.from, auth: {getUser: mock.getUser}})}));

describe('BUG2106 source page writes and Undo compare the server version', () => {
  beforeEach(() => {
    mock.from.mockReset();
    mock.getUser.mockResolvedValue({data: {user: {id: 'owner'}}, error: null});
  });

  function livePage(confidence: 'high' | 'check' | null = 'check', error?: {code: string; message: string}) {
    const row: Record<string, unknown> = {source_id: 'source', user_id: 'owner', page: 1, label: '1',
      body: 'Original transcription', confidence, version: 1, transcribed_by: 'claude', transcribed_at: '2026-12-01T00:00:00Z'};
    const pageFilters = new Map<string, unknown>();
    mock.from.mockImplementation((table: string) => {
      const filters = table === 'source_pages' ? pageFilters : new Map<string, unknown>();
      let patch: Record<string, unknown> = {};
      let columns = '*';
      const query = {
        update: vi.fn((value: Record<string, unknown>) => {patch = value; return query;}),
        select: vi.fn((value: string) => {columns = value; return query;}),
        eq: vi.fn((key: string, value: unknown) => {filters.set(key, value); return query;}),
        is: vi.fn((key: string, value: unknown) => {filters.set(key, value); return query;}),
        not: vi.fn(() => query),
        maybeSingle: vi.fn(async () => {
          if (table === 'sources') return {data: {id: 'source'}, error: null};
          if (error) return {data: null, error};
          const matches = [...filters].every(([key, value]) => row[key] === value);
          if (matches && Object.keys(patch).length) Object.assign(row, patch, {version: Number(row.version) + 1});
          const selected = columns === '*' ? {...row} : Object.fromEntries(columns.split(',').map(key => [key, row[key]]));
          return {data: matches ? selected : null, error: null};
        }),
        single: vi.fn(async () => query.maybeSingle()),
      };
      if (table === 'source_pages') filters.clear();
      return query;
    });
    return {api: new LiveAdapter(), row, pageFilters};
  }

  it('reads the server version and returns the next version after each guarded write', async () => {
    const {api, row, pageFilters} = livePage();
    const before = (await api.getSourcePage('source', 1))!;
    expect(before.version).toBe(1);
    const saved = await api.updateSourcePage('source', 1, {confidence: 'high'}, before);
    expect(saved.confidence).toBe('high');
    expect(saved.version).toBe(2);
    expect(Object.fromEntries(pageFilters)).toEqual({user_id: 'owner', source_id: 'source', page: 1, version: 1});
    const restored = await api.updateSourcePage('source', 1, {confidence: 'check'}, saved);
    expect(row.confidence).toBe('check');
    expect(restored.version).toBe(3);
    expect(pageFilters.get('version')).toBe(2);
  });

  it.each(['body', 'confidence'])('rejects a stale Undo after a concurrent %s change without writing', async field => {
    const {api, row} = livePage();
    const saved = await api.updateSourcePage('source', 1, {confidence: 'high'}, {version: 1});
    await api.updateSourcePage('source', 1, field === 'body' ? {body: 'Later correction'} : {confidence: 'check'});
    const current = {...row};
    await expect(api.updateSourcePage('source', 1, {body: 'Old transcription', confidence: 'check'}, saved))
      .rejects.toMatchObject({code: 'conflict'});
    expect(row).toEqual(current);
  });

  it.each(['restored text', 'same-value write'])('rejects stale Undo even after an intervening %s', async change => {
    const {api, row} = livePage();
    const before = (await api.getSourcePage('source', 1))!;
    const saved = await api.updateSourcePage('source', 1, {body: 'Saved paragraph', confidence: 'high'}, before);
    if (change === 'restored text') await api.updateSourcePage('source', 1, {body: 'An intervening correction'});
    await api.updateSourcePage('source', 1, {body: saved.body, confidence: saved.confidence});
    const current = {...row};
    await expect(api.updateSourcePage('source', 1, {body: 'Original transcription', confidence: 'check'}, saved))
      .rejects.toMatchObject({code: 'conflict'});
    expect(row).toEqual(current);
  });

  it('keeps an 8,000-character Unicode transcription out of the request URL', async () => {
    const {api, row, pageFilters} = livePage();
    row.body = '界'.repeat(8000);
    const before = (await api.getSourcePage('source', 1))!;
    const saved = await api.updateSourcePage('source', 1, {confidence: 'high'}, before);
    const query = new URLSearchParams([...pageFilters].map(([key, value]) => [key, `eq.${value}`]));
    expect(query.has('body')).toBe(false);
    expect(query.has('confidence')).toBe(false);
    expect(query.toString().length).toBeLessThan(200);
    expect(saved.body).toBe(before.body);
    expect(saved.version).toBe(2);
  });

  it('reports a zero-row conditional write as a conflict without writing', async () => {
    const {api, row} = livePage();
    const current = {...row};
    await expect(api.updateSourcePage('source', 1, {confidence: 'high'}, {version: 2}))
      .rejects.toMatchObject({code: 'conflict'});
    expect(row).toEqual(current);
  });

  it.each([['42501', 'auth'], ['23514', 'invalid']])('preserves a conditional write error (%s)', async (code, expected) => {
    const {api, row} = livePage('check', {code, message: 'Database rejected the write'});
    await expect(api.updateSourcePage('source', 1, {confidence: 'high'}, {version: 1}))
      .rejects.toMatchObject({code: expected});
    expect(row).toMatchObject({confidence: 'check', version: 1});
  });

  it('keeps the legacy missing-record error for an unguarded zero-row write', async () => {
    const {api, row} = livePage();
    row.page = 2;
    await expect(api.updateSourcePage('source', 1, {confidence: 'high'}))
      .rejects.toMatchObject({code: 'not_found'});
    expect(row).toMatchObject({confidence: 'check', version: 1});
  });

  it.each([undefined, 0, -1, 1.5, NaN])('rejects an unavailable or invalid guarded version (%s)', async version => {
    const {api, row} = livePage();
    await expect(api.updateSourcePage('source', 1, {confidence: 'high'}, {version: version as number}))
      .rejects.toMatchObject({code: 'conflict'});
    expect(mock.from).not.toHaveBeenCalled();
    expect(row.confidence).toBe('check');
  });

  it('restores an originally unclassified transcription without inventing a confidence', async () => {
    const {api, row, pageFilters} = livePage(null);
    const before = (await api.getSourcePage('source', 1))!;
    const saved = await api.updateSourcePage('source', 1, {body: 'Corrected transcription', confidence: 'high'}, before);
    expect(pageFilters.get('version')).toBe(1);
    await api.updateSourcePage('source', 1, {body: before.body, confidence: before.confidence}, saved);
    expect(row).toMatchObject({body: before.body, confidence: null, version: 3});
  });

  it('retains the existing unguarded call for legacy callers', async () => {
    const {api, row} = livePage();
    await api.updateSourcePage('source', 1, {body: 'Legacy correction'});
    expect(row.body).toBe('Legacy correction');
    expect(row.confidence).toBe('check');
  });

  it.each(['later text', 'restored text', 'same-value write'])('enforces the demo version contract after %s', async change => {
    const fixture = structuredClone(demoSeedFixture);
    const source = fixture.sources.find(source => source.pages.length > 0)!;
    const page = source.pages[0];
    Object.assign(page, {body: 'Original transcription', transcribedBy: 'claude',
      transcribedAt: '2026-12-01T00:00:00Z', confidence: 'check'});
    const api = new DemoAdapter({fixture});
    const before = (await api.getSourcePage(source.id, page.page))!;
    expect(before.version).toBe(1);
    const saved = await api.updateSourcePage(source.id, page.page, {confidence: 'high'}, before);
    expect(saved.version).toBe(2);
    if (change !== 'same-value write') await api.updateSourcePage(source.id, page.page, {body: 'Later correction'});
    if (change !== 'later text') await api.updateSourcePage(source.id, page.page, {body: saved.body});
    const current = await api.getSourcePage(source.id, page.page);
    await expect(api.updateSourcePage(source.id, page.page, {confidence: before.confidence}, saved))
      .rejects.toMatchObject({code: 'conflict'});
    expect(await api.getSourcePage(source.id, page.page)).toEqual(current);
  });
});
