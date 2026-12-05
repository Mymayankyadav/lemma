import {describe, expect, it, vi} from 'vitest';

const {from, query} = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn(),
  };
  return {query, from: vi.fn(() => query)};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from})}));

import {LIFE_PAGE_SIZE, acceptMailFilter, daysFrom, isCalendarItem, listActivity, listMail} from '../../src/data/life/feed';

describe('Life feed adapters', () => {
  it('serves example sources and calendar actions without reading Supabase', async () => {
    const all = await listMail(true, 'All', 0);
    expect(all.map(row => row.id)).toEqual(['seminar', 'deadline', 'delivery']);
    expect((await listMail(true, 'IMSc', 0)).map(row => row.id)).toEqual(['seminar']);
    expect((await listMail(true, 'Gmail', 0)).map(row => row.id)).toEqual(['deadline']);
    expect(all.filter(row => row.activity && isCalendarItem(row.activity)).map(row => row.id)).toEqual(['seminar', 'deadline']);
    expect(await listActivity(true, LIFE_PAGE_SIZE)).toEqual([]);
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
      await listActivity(false, 0);
      expect(from).toHaveBeenLastCalledWith('life_activity_items');
      expect(query.eq).toHaveBeenLastCalledWith('dismissed', false);
      expect(query.gte).toHaveBeenLastCalledWith('occurred_at', daysFrom(now, -7));
      expect(query.lte).toHaveBeenLastCalledWith('occurred_at', daysFrom(now, 7));
    } finally {
      vi.useRealTimers();
    }
    query.range.mockResolvedValue({data: null, error: {message: 'provider details'}});
    await expect(listMail(false, 'All', 0)).rejects.toThrow('Mail could not be loaded.');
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
});
