import {describe, expect, it, vi} from 'vitest';

const {from, query} = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn(),
  };
  return {query, from: vi.fn(() => query)};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from})}));

import {LIFE_PAGE_SIZE, acceptMailFilter, daysFrom, getLifeReviewQueue, isCalendarItem, listActivity, listMail, listNeedsReview, mailRuleKind} from '../../src/data/life/feed';

describe('Life feed adapters', () => {
  it('keeps pending Memory visible behind captures and counts the full queues independently of their windows', async () => {
    const rows = ['capture', 'memory', 'collection'].flatMap((kind, group) => Array.from({length: 12 + group}, (_, i) =>
      ({id: kind + i, title: kind + ' proposal', kind, status: 'pending'})));
    rows.push({id: 'handled', title: 'Handled memory', kind: 'memory', status: 'approved'});
    from.mockImplementation(() => {
      const filters: ((row: typeof rows[number]) => boolean)[] = [];
      const page = {
        select: (_fields: string, options: unknown) => {expect(options).toEqual({count: 'exact'}); return page;},
        eq: (key: 'kind' | 'status', value: string) => {filters.push(row => row[key] === value); return page;},
        not: (_key: string, _operator: string, values: string) => {
          expect(values).toBe('(memory,collection)'); filters.push(row => !['memory', 'collection'].includes(row.kind)); return page;
        },
        order: () => page,
        limit: async (size: number) => {
          const matches = rows.filter(row => filters.every(filter => filter(row)));
          return {data: matches.slice(0, size), count: matches.length, error: null};
        },
      };
      return page as unknown as typeof query;
    });
    try {
      const queue = await getLifeReviewQueue();
      expect(queue).toMatchObject({memoryCount: 13, collectionCount: 14, otherCount: 12});
      expect(queue.items.filter(row => row.kind === 'memory')).toHaveLength(10);
      expect(queue.items.some(row => row.id === 'memory0')).toBe(true);
      expect(queue.items.some(row => row.id === 'handled')).toBe(false);
    } finally {from.mockImplementation(() => query);}
  });

  it('serves example sources and calendar actions without reading Supabase', async () => {
    const all = await listMail(true, 'All', 0);
    expect(all.map(row => row.id)).toEqual(['seminar', 'deadline', 'delivery']);
    expect((await listMail(true, 'IMSc', 0)).map(row => row.id)).toEqual(['seminar']);
    expect((await listMail(true, 'Gmail', 0)).map(row => row.id)).toEqual(['deadline']);
    expect(all.filter(row => row.activity && isCalendarItem(row.activity)).map(row => row.id)).toEqual(['seminar', 'deadline']);
    expect((await listActivity(true, 'deliveries', 0)).map(row => row.id)).toEqual(['delivery']);
    expect((await listActivity(true, 'week', 0)).map(row => row.kind)).not.toContain('delivery');
    expect(await listActivity(true, 'week', LIFE_PAGE_SIZE)).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it('filters live mail before paging and confines the activity feed to available rows around today', async () => {
    query.range.mockResolvedValue({data: [{id: 'indexed'}], error: null});
    expect(await listMail(false, 'Important', LIFE_PAGE_SIZE)).toEqual([expect.objectContaining({id: 'indexed'})]);
    expect(from).toHaveBeenLastCalledWith('life_mail_index_v');
    expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('activity_kind,'));
    expect(query.or).toHaveBeenLastCalledWith('important.eq.true,activity_kind.neq.mail');
    expect(query.range).toHaveBeenLastCalledWith(30, 60);

    await listMail(false, 'Gmail', 0);
    expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('source_label,source_kind,'));
    expect(query.eq).toHaveBeenLastCalledWith('source_kind', 'gmail');
    await listMail(false, 'IMSc', 0);
    expect(query.ilike).toHaveBeenLastCalledWith('source_label', 'imsc');

    const now = new Date('2026-12-05T12:00:00Z');
    vi.useFakeTimers({now});
    try {
      await listActivity(false, 'week', 0);
      expect(from).toHaveBeenLastCalledWith('life_activity_index_v');
      expect(query.eq).toHaveBeenLastCalledWith('dismissed', false);
      expect(query.not).toHaveBeenLastCalledWith('kind', 'in', '(order,delivery)');
      expect(query.or).toHaveBeenLastCalledWith(
        `and(schedule_date.is.null,occurred_at.gte.${daysFrom(now, -7)},occurred_at.lte.${daysFrom(now, 7)}),` +
        'and(schedule_date.gte.2026-11-28,schedule_date.lte.2026-12-12)');
    } finally {
      vi.useRealTimers();
    }
    query.range.mockResolvedValue({data: null, error: {message: 'provider details'}});
    await expect(listMail(false, 'All', 0)).rejects.toThrow('Mail could not be loaded.');
  });

  it('intersects rule tags, unread and search before taking a mail page', async () => {
    query.range.mockResolvedValue({data: [{id: 'order', subject: 'Parcel order', mail_kind: 'order',
      unread: true, activity_id: null}], error: null});
    const [order] = await listMail(false, 'Unread', LIFE_PAGE_SIZE, true, 'parcel', ['order', 'seminar']);
    expect(mailRuleKind(order)).toBe('order');
    expect(from).toHaveBeenLastCalledWith('life_mail_triage_v');
    expect(query.in).toHaveBeenLastCalledWith('mail_kind', ['order', 'seminar']);
    expect(query.eq).toHaveBeenLastCalledWith('unread', true);
    expect(query.ilike).toHaveBeenLastCalledWith('search_text', '%parcel%');
    expect(query.range).toHaveBeenLastCalledWith(30, 60);
    expect(query.in.mock.invocationCallOrder.at(-1)!).toBeLessThan(query.range.mock.invocationCallOrder.at(-1)!);
    const demo = await listMail(true, 'Unread', 0, true, '', ['deadline', 'delivery']);
    expect(demo.map(mailRuleKind)).toEqual(['deadline', 'delivery']);
    expect(await listMail(true, 'All', 0, true, '', ['order'])).toEqual([]);
  });

  it('keeps mail without linked activity visible while respecting importance and source filters', async () => {
    query.range.mockResolvedValue({data: [{id: 'retained', subject: 'Retained mail', snippet: 'Original snippet',
      source_label: 'Gmail', source_kind: 'gmail', important: false, activity_id: null}], error: null});
    const [row] = await listMail(false, 'All', 0);
    expect(row).toMatchObject({id: 'retained', snippet: 'Original snippet', activity: null});
    expect(acceptMailFilter(row, 'All')).toBe(true);
    expect(acceptMailFilter(row, 'Gmail')).toBe(true);
    expect(acceptMailFilter(row, 'Important')).toBe(false);
    expect(acceptMailFilter({...row, important: true}, 'Important')).toBe(true);
  });

  it('keeps the announced civil date and owner-zone window when a placeholder falls on the prior day', async () => {
    vi.useFakeTimers({now: new Date('2026-12-06T05:00:00Z')});
    const record = {id: 'travel', title: 'Date-only seminar', kind: 'seminar', occurred_at: '2026-12-06T09:00:00Z',
      source_label: 'Gmail', source_kind: 'gmail', schedule_precision: 'date', schedule_date: '2026-12-06'};
    try {
      query.range.mockResolvedValue({data: [record], error: null});
      const [activity] = await listActivity(false, 'week', 0, 'Pacific/Honolulu');
      expect(activity).toMatchObject({schedule_date: '2026-12-06', schedule_precision: 'date', source: {label: 'Gmail', kind: 'gmail'}});
      expect(query.or).toHaveBeenLastCalledWith(expect.stringContaining('and(schedule_date.gte.2026-11-28,schedule_date.lte.2026-12-12)'));
      query.range.mockResolvedValue({data: [{...record, activity_id: record.id, activity_title: record.title,
        activity_kind: record.kind, activity_at: record.occurred_at}], error: null});
      expect((await listMail(false, 'All', 0))[0].activity).toMatchObject({schedule_date: '2026-12-06', schedule_precision: 'date'});
    } finally {vi.useRealTimers();}
  });

  it.each(['web', 'delivery'] as const)('pages Activity groups independently behind 31 newer %s rows', async dominant => {
    const now = new Date('2026-12-06T12:00:00Z');
    const group = dominant === 'web' ? 'week' : 'deliveries';
    const otherGroup = dominant === 'web' ? 'deliveries' : 'week';
    const rows = [...Array.from({length: 31}, (_, index) => ({
      id: 'new-' + index, title: 'New item ' + index, kind: dominant, dismissed: false,
      occurred_at: new Date(now.getTime() - index * 1000).toISOString(),
    })), {id: 'older', title: 'Still available', kind: dominant === 'web' ? 'delivery' : 'seminar',
      dismissed: false, occurred_at: daysFrom(now, -1)}];
    const ranges: {group?: string; start: number; end: number}[] = [];
    from.mockImplementation(() => {
      const filters: ((row: typeof rows[number]) => boolean)[] = [];
      const ordering: {key: 'occurred_at' | 'id'; ascending: boolean}[] = [];
      let selected: string | undefined;
      const page = {
        select: () => page,
        eq: (key: 'dismissed', value: boolean) => {filters.push(row => row[key] === value); return page;},
        or: () => page,
        in: (_key: 'kind', values: string[]) => {selected = 'deliveries'; filters.push(row => values.includes(row.kind)); return page;},
        not: (_key: 'kind', _operator: string, _values: string) => {
          selected = 'week'; filters.push(row => row.kind !== 'order' && row.kind !== 'delivery'); return page;
        },
        order: (key: 'occurred_at' | 'id', options?: {ascending: boolean}) => {
          ordering.push({key, ascending: options?.ascending ?? true}); return page;
        },
        range: async (start: number, end: number) => {
          ranges.push({group: selected, start, end});
          const ordered = rows.filter(row => filters.every(filter => filter(row))).sort((a, b) => {
            for (const {key, ascending} of ordering) {
              const compared = a[key].localeCompare(b[key]);
              if (compared) return ascending ? compared : -compared;
            }
            return 0;
          });
          return {data: ordered.slice(start, end + 1), error: null};
        },
      };
      return page as unknown as typeof query;
    });
    try {
      const first = await listActivity(false, group, 0);
      expect(first).toHaveLength(31);
      expect((await listActivity(false, otherGroup, 0)).map(row => row.id)).toEqual(['older']);
      const next = await listActivity(false, group, LIFE_PAGE_SIZE);
      expect(next.map(row => row.id)).toEqual(['new-30']);
      expect(new Set([...first.slice(0, LIFE_PAGE_SIZE), ...next].map(row => row.id)).size).toBe(31);
      expect(ranges).toEqual([{group, start: 0, end: 30}, {group: otherGroup, start: 0, end: 30}, {group, start: 30, end: 60}]);
    } finally {from.mockImplementation(() => query);}
  });

  it.each(['memory', 'collection'])('keeps both Activity review groups visible behind ten newer %s proposals', async dominant => {
    const other = dominant === 'memory' ? 'collection' : 'memory';
    const rows = [...Array.from({length: 10}, (_, index) => ({id: 'new-' + index, title: 'New proposal', kind: dominant, status: 'pending'})),
      {id: 'older', title: 'Still awaiting review', kind: other, status: 'pending'},
      {id: 'done', title: 'Already handled', kind: other, status: 'approved'}];
    from.mockImplementation(() => {
      const filters: ((row: typeof rows[number]) => boolean)[] = [];
      const page = {
        select: () => page,
        eq: (key: 'kind' | 'status', value: string) => {filters.push(row => row[key] === value); return page;},
        neq: (key: 'kind', value: string) => {filters.push(row => row[key] !== value); return page;},
        order: () => page,
        limit: async (size: number) => ({data: rows.filter(row => filters.every(filter => filter(row))).slice(0, size), error: null}),
      };
      return page as unknown as typeof query;
    });
    try {
      const pending = await listNeedsReview(false);
      expect(pending.filter(row => row.kind === dominant)).toHaveLength(10);
      expect(pending.filter(row => row.kind === other).map(row => row.id)).toEqual(['older']);
      expect(pending.some(row => row.id === 'done')).toBe(false);
    } finally {from.mockImplementation(() => query);}
  });
});
