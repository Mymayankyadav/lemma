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
