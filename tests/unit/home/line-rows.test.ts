import {dayThings, type DayFacts} from "../../../src/features/home/line/dayThings";
import {dayRows, parcelTile, sessionText, weekBars} from "../../../src/features/home/line/dayRows";
import {dayItems,dayStates,at,morning,weekMinutes,zone} from "../../fixtures/line/day";
import {afterEach, describe, expect, it, vi} from 'vitest';
import {placesOf} from '../../../src/data/life/calendarDetails';

const owner = vi.hoisted(() => ({
  mode: 'demo',
  read: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('../../../src/data/mode', () => ({getMode: () => owner.mode, getDemoProfile: () => 'sample'}));
vi.mock('../../../src/data/study', () => ({getStudyApi: vi.fn()}));
vi.mock('../../../src/data/life/lifeCommands', () => ({lifeAccountGuard: () => owner.verify}));
vi.mock('../../../src/data/live/client', () => ({
  liveClient: () => ({from: () => ({select: () => ({in: owner.read})})}),
}));

describe('calendar places', () => {
  afterEach(() => {
    owner.mode = 'demo';
    vi.resetAllMocks();
    sessionStorage.clear();
  });

  it('returns just the requested demo blocks in this profile', async () => {
    sessionStorage.setItem('lemma.demo.life-calendar.sample', JSON.stringify({
      one: {place: 'Room 327', link: ''}, other: {place: 'Library', link: ''},
    }));
    expect(await placesOf(['one', 'one', 'missing'])).toEqual({one: {place: 'Room 327', link: ''}});
    expect(owner.read).not.toHaveBeenCalled();
  });

  it('reads in bounded batches and rejects a reply received after switching accounts', async () => {
    owner.mode = 'live';
    const ids = Array.from({length: 51}, (_, index) => String(index));
    owner.read.mockResolvedValue({data: [{id: '0', place: 'Studio', link: ''}], error: null});
    expect(await placesOf([])).toEqual({});
    expect(owner.read).not.toHaveBeenCalled();
    expect(await placesOf(ids)).toEqual({'0': {place: 'Studio', link: ''}});
    expect(owner.read).toHaveBeenLastCalledWith('id', ['50']);
    expect(owner.verify).toHaveBeenCalledTimes(4);
    owner.verify.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw Error('Account changed'); });
    await expect(placesOf(['0'])).rejects.toThrow('Account changed');
  });
});

const facts: DayFacts = {now: Date.parse(morning), zone, items: dayItems};
describe('next rows', () => {
  it('picks appointments before study on narrow screens and keeps them all in time order on tablets', () => {
    const projection = dayThings(facts);
    expect(dayRows(facts, projection).rows.map(row => row.key)).toEqual(['meeting', 'seminar']);
    expect(dayRows(facts, projection, true).rows.map(row => row.key)).toEqual(['meeting','step3','seminar']);
    expect(dayRows(facts, projection).rows[1].end).toBe('Room 327');
  });
  it('drops the parcel after the mailroom closes, until morning', () => {
    const parcel = dayThings(facts).things.find(item => item.kind === 'parcel')!;
    expect(parcelTile(parcel, facts)?.second).toBe('At the mailroom until 6');
    expect(parcelTile(parcel, {...facts, now:Date.parse(at('18:00'))})).toBeUndefined();
    expect(parcelTile(parcel, {...facts, now:Date.parse(at('09:00', '2026-12-24'))})).toBeTruthy();
  });
  it.each([[0,'none'], [1,'1 day'], [2,'2 days']] as const)('shows the supply until it is bought (%i)', (left, label) => {
    const items = [{...dayItems[8],left}];
    expect(dayRows(facts,dayThings({...facts,items})).supply?.title).toBe('Milk, ' + label + ' left');
    expect(dayRows(facts,dayThings({...facts,items,moneyLocked:true})).supply).toBeUndefined();
    expect(dayRows(facts,dayThings({...facts,items:items.map(item=>({...item,doneAt:morning}))})).supply).toBeUndefined();
  });
  it('picks an assistant session over the tiles', () => {
    const rows = dayRows({...facts, cards:dayStates.cards},dayThings(facts));
    expect(sessionText(rows.cards!, facts)).toBe('Claude wrote 5 cards yesterday.');
    expect(rows.parcel).toBeUndefined();
    expect(rows.supply).toBeUndefined();
  });
  it('scales from the largest day and reads a rest day aloud', () => {
    const bars = weekBars(weekMinutes.map((item, i) => i === 1 ? {...item, minutes:240} : item));
    expect(bars).toHaveLength(7);
    expect(bars[1].height).toBe(128);
    expect(bars[2]).toMatchObject({spoken:'Saturday none',height:0});
  });
});
