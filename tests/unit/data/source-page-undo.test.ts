import {beforeEach, describe, expect, it, vi} from 'vitest';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {DemoAdapter, demoSeedFixture} from '../../../src/data/demo/adapter';

const mock = vi.hoisted(() => ({from: vi.fn(), getUser: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: mock.from, auth: {getUser: mock.getUser}})}));

describe('BUG2106 source page writes and Undo compare the saved snapshot', () => {
  beforeEach(() => {
    mock.from.mockReset();
    mock.getUser.mockResolvedValue({data: {user: {id: 'owner'}}, error: null});
  });

  function livePage(confidence: 'high' | 'check' | null = 'check') {
    const row: Record<string, unknown> = {source_id: 'source', user_id: 'owner', page: 1, label: '1',
      body: 'Original transcription', confidence, transcribed_by: 'claude', transcribed_at: '2026-12-01T00:00:00Z'};
    const pageFilters = new Map<string, unknown>();
    mock.from.mockImplementation((table: string) => {
      const filters = table === 'source_pages' ? pageFilters : new Map<string, unknown>();
      let patch: Record<string, unknown> = {};
      const query = {
        update: vi.fn((value: Record<string, unknown>) => {patch = value; return query;}),
        select: vi.fn(() => query),
        eq: vi.fn((key: string, value: unknown) => {filters.set(key, value); return query;}),
        is: vi.fn((key: string, value: unknown) => {filters.set(key, value); return query;}),
        not: vi.fn(() => query),
        maybeSingle: vi.fn(async () => {
          if (table === 'sources') return {data: {id: 'source'}, error: null};
          const matches = [...filters].every(([key, value]) => row[key] === value);
          if (matches) Object.assign(row, patch);
          return {data: matches ? {...row} : null, error: null};
        }),
        single: vi.fn(async () => query.maybeSingle()),
      };
      if (table === 'source_pages') filters.clear();
      return query;
    });
    return {api: new LiveAdapter(), row, pageFilters};
  }

  it('applies a checked write and its exact inverse with owner, source, page and snapshot filters', async () => {
    const {api, row, pageFilters} = livePage();
    const before = {body: String(row.body), confidence: 'check' as const};
    const saved = await api.updateSourcePage('source', 1, {confidence: 'high'}, before);
    expect(saved.confidence).toBe('high');
    expect(Object.fromEntries(pageFilters)).toEqual({user_id: 'owner', source_id: 'source', page: 1,
      body: before.body, confidence: 'check'});
    await api.updateSourcePage('source', 1, {confidence: 'check'}, saved);
    expect(row.confidence).toBe('check');
    expect(pageFilters.get('confidence')).toBe('high');
  });

  it.each(['body', 'confidence'])('rejects a stale Undo after a concurrent %s change without writing', async field => {
    const {api, row} = livePage();
    const saved = await api.updateSourcePage('source', 1, {confidence: 'high'}, {body: String(row.body), confidence: 'check'});
    row[field] = field === 'body' ? 'Later correction' : 'check';
    const current = {...row};
    await expect(api.updateSourcePage('source', 1, {body: 'Old transcription', confidence: 'check'}, saved))
      .rejects.toMatchObject({code: 'conflict'});
    expect(row).toEqual(current);
  });

  it('restores an originally unclassified transcription without inventing a confidence', async () => {
    const {api, row, pageFilters} = livePage(null);
    const before = {body: String(row.body), confidence: null};
    const saved = await api.updateSourcePage('source', 1, {body: 'Corrected transcription', confidence: 'high'}, before);
    expect(pageFilters.get('confidence')).toBeNull();
    await api.updateSourcePage('source', 1, before, saved);
    expect(row).toMatchObject(before);
  });

  it('retains the existing unguarded call for legacy callers', async () => {
    const {api, row} = livePage();
    await api.updateSourcePage('source', 1, {body: 'Legacy correction'});
    expect(row.body).toBe('Legacy correction');
    expect(row.confidence).toBe('check');
  });

  it('enforces the same stale-Undo contract in the demo adapter', async () => {
    const fixture = structuredClone(demoSeedFixture);
    const source = fixture.sources.find(source => source.pages.length > 0)!;
    const page = source.pages[0];
    Object.assign(page, {body: 'Original transcription', transcribedBy: 'claude',
      transcribedAt: '2026-12-01T00:00:00Z', confidence: 'check'});
    const api = new DemoAdapter({fixture});
    const before = {body: page.body, confidence: 'check' as const};
    const saved = await api.updateSourcePage(source.id, page.page, {confidence: 'high'}, before);
    await api.updateSourcePage(source.id, page.page, {body: 'Later correction'});
    await expect(api.updateSourcePage(source.id, page.page, before, saved)).rejects.toMatchObject({code: 'conflict'});
    expect(await api.getSourcePage(source.id, page.page)).toMatchObject({body: 'Later correction', confidence: 'high'});
  });
});
