import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {listLifeCalendarDetails} from '../../src/data/life/calendarDetails';
import {saveLifeAction} from '../../src/data/life/createAction';
import {getLifeMail} from '../../src/data/life/feed';
import {applyLifeRowAction} from '../../src/data/life/rowActions';
import {getStudyApi, setStudyApiForTests} from '../../src/data/study';
const {query, from} = vi.hoisted(() => {
  const query = {select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn()};
  return {query, from: vi.fn(() => query)};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from})}));
const draft = {title: 'Edited seminar', date: '2026-12-09', time: '14:30', durationMinutes: 60,
  place: 'Owner room 412', link: 'https://seminars.lemma.test/edited'};
beforeEach(() => {localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '/?demo=1'); setStudyApiForTests(null); vi.clearAllMocks();});
afterEach(() => {setStudyApiForTests(null); localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '/');});

describe('Saved Life calendar details', () => {
  it('reads edited place/link after the source disappears and tracks real Calendar edits, delete and Undo across remounts', async () => {
    await saveLifeAction('calendar', draft, 'Asia/Kolkata');
    await applyLifeRowAction(true, {kind: 'mail', id: 'seminar'}, {type: 'dismiss'});
    expect(await getLifeMail(true, 'seminar')).toBeNull();
    setStudyApiForTests(null);
    const [saved] = await listLifeCalendarDetails(true);
    expect(saved).toMatchObject({title: draft.title, place: draft.place, link: draft.link,
      startsAt: '2026-12-09T09:00:00.000Z', timeZone: 'Asia/Kolkata'});
    const api = getStudyApi();
    const updated = await api.updateCalendarBlock(saved.id, 1, {title: 'Rescheduled seminar', startsAt: '2034-04-07T10:00:00Z',
      endsAt: '2034-04-07T11:00:00Z', status: 'done'});
    expect(await listLifeCalendarDetails(true)).toEqual([expect.objectContaining({id: saved.id, title: 'Rescheduled seminar',
      startsAt: '2034-04-07T10:00:00.000Z', status: 'done', place: draft.place, link: draft.link})]);
    const deletion = await api.deleteCalendarBlock(saved.id, updated.record.version);
    expect(await listLifeCalendarDetails(true)).toEqual([]);
    await api.undoCalendarBlockDeletion(saved.id, deletion.actionNo);
    expect(await listLifeCalendarDetails(true)).toEqual([expect.objectContaining({id: saved.id, place: draft.place, link: draft.link})]);
  });

  it('removes both the created block and details on creation Undo', async () => {
    const receipt = await saveLifeAction('calendar', draft, 'UTC');
    expect(await listLifeCalendarDetails(true)).toHaveLength(1);
    await receipt.undo();
    expect(await listLifeCalendarDetails(true)).toEqual([]);
  });

  it.each([false, true])('reads the live owner join when the relation is an array: %s', async array => {
    history.replaceState(null, '', '/?demo=0'); publishAuth({id: 'calendar-details-owner'});
    const details = {place: draft.place, link: draft.link};
    query.range.mockResolvedValue({data: [{id: 'saved-block', title: draft.title, starts_at: '2026-12-09T10:00:00Z',
      ends_at: '2026-12-09T11:00:00Z', time_zone: 'UTC', status: 'planned', details: array ? [details] : details}], error: null});
    expect(await listLifeCalendarDetails(false, 20)).toEqual([expect.objectContaining({id: 'saved-block', ...details})]);
    expect(from).toHaveBeenLastCalledWith('calendar_blocks');
    expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('life_calendar_details!inner'));
    expect(query.range).toHaveBeenLastCalledWith(20, 40);
  });
});
