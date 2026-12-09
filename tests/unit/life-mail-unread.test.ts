import {QueryClient} from '@tanstack/react-query';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {listMail, type MailMessage} from '../../src/data/life/feed';
import {markLifeMailRead} from '../../src/data/life/mailRead';
import {markLifeMailOpened} from '../../src/features/life/LifeQueries';

const {from, rpc, query} = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn(),
  };
  return {from: vi.fn(() => query), rpc: vi.fn(), query};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from, rpc})}));

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Unread mail in Life', () => {
  it('filters before paging in demo and keeps read state by profile', async () => {
    window.history.replaceState(null, '', '/?demo=1');
    const unread = () => listMail(true, 'Unread', 1, true);
    expect((await unread()).map(row => row.id)).toEqual(['deadline', 'delivery']);
    await markLifeMailRead(true, 'deadline');
    expect((await unread()).map(row => row.id)).toEqual(['delivery']);
    expect((await listMail(true, 'All', 0, true)).find(row => row.id === 'deadline')?.unread).toBe(false);
    expect((await listMail(true, 'All', 0))[1]).not.toHaveProperty('unread');
    window.history.replaceState(null, '', '/?demo=stress');
    expect((await unread()).map(row => row.id)).toEqual(['deadline', 'delivery']);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('filters the live index before the requested range and leaves the legacy projection intact', async () => {
    query.range.mockResolvedValue({data: [{id: 'older-indexed', unread: true, subject: 'Older mail'}], error: null});
    expect(await listMail(false, 'Unread', 30, true, 'older')).toEqual([expect.objectContaining({id: 'older-indexed', unread: true})]);
    expect(from).toHaveBeenCalledWith('life_mail_triage_v');
    expect(query.select).toHaveBeenLastCalledWith(expect.stringMatching(/,unread$/));
    expect(query.eq).toHaveBeenLastCalledWith('unread', true);
    expect(query.ilike).toHaveBeenLastCalledWith('search_text', '%older%');
    expect(query.range).toHaveBeenLastCalledWith(30, 60);
    expect(query.eq.mock.invocationCallOrder.at(-1)).toBeLessThan(query.range.mock.invocationCallOrder.at(-1)!);
    expect((await listMail(false, 'All', 0))[0]).not.toHaveProperty('unread');
    expect(from).toHaveBeenLastCalledWith('life_mail_index_v');
  });

  it('marks a visible message and updates relevant caches while retaining the detail', async () => {
    window.history.replaceState(null, '', '/?demo=1');
    const client = new QueryClient();
    const [seminar, deadline] = await listMail(true, 'All', 0, true);
    const all = ['life-v8-mail', true, 'All', ''];
    const unread = ['life-v8-mail', true, 'Unread', ''];
    const detail = ['life-v8-mail-message', true, seminar.id];
    for (const key of [all, unread]) client.setQueryData(key, {pages: [[seminar, deadline]], pageParams: [0]});
    client.setQueryData(detail, seminar);

    await markLifeMailOpened(client, true, seminar.id);

    expect(client.getQueryData(all)).toMatchObject({pages: [[{id: seminar.id, unread: false}, {id: deadline.id, unread: true}]]});
    expect(client.getQueryData<{pages: MailMessage[][]}>(unread)?.pages[0]).toEqual([deadline]);
    expect(client.getQueryData(detail)).toEqual({...seminar, unread: false});
    client.clear();
  });

  it('keeps cached unread state when the live write fails', async () => {
    const client = new QueryClient();
    const id = '11111111-1111-4111-8111-111111111157';
    const key = ['life-v8-mail-message', false, id];
    const row = {id, subject: 'Unconfirmed read', unread: true};
    client.setQueryData(key, row);
    rpc.mockResolvedValue({error: {message: 'Network error'}});

    await expect(markLifeMailOpened(client, false, id)).rejects.toThrow('Could not mark this message as read.');

    expect(rpc).toHaveBeenCalledWith('life_mark_mail_read', {p_message_id: id});
    expect(client.getQueryData(key)).toEqual(row);
    client.clear();
  });
});
