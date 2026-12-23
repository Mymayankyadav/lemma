import {describe,expect,it} from 'vitest';
import {readDay, readTime, readLength, readAmount, wall} from '../../../src/actions/words';
import {instantInZone} from '../../../src/features/calendar/block-sheet/blockTime';

describe('civil dates and times in a line', () => {
  it('uses the next weekday, except for a later time on this weekday', () => {
    const c = {today:'2026-12-23',clock:'09:41'};
    expect(['today','tomorrow','friday','next friday','12 jan','kal','parso','Wednesday'].map(text => readDay(text,c)?.value))
      .toEqual(['2026-12-23','2026-12-24','2026-12-25','2026-12-25','2027-01-12','2026-12-24','2026-12-25','2026-12-30']);
    expect(readDay('Wednesday',c,'10:00')?.value).toBe(c.today);
    expect(readDay('Wednesday',c,'09:41')?.value).toBe('2026-12-30');
    expect(readDay('kal',c,undefined,'past')?.value).toBe('2026-12-22');
    expect(readDay('29 February',c)?.value).toBe('2028-02-29');
    expect(readDay('29 February 2027',c)).toBeNull();
  });
  it('handles both clock changes without shifts in the civil day', () => {
    const zone = 'America/New_York';
    expect(wall('2026-03-08T06:59:00Z',zone)).toEqual({date:'2026-03-08',time:'01:59'});
    expect(wall('2026-03-08T07:00:00Z',zone)).toEqual({date:'2026-03-08',time:'03:00'});
    expect(instantInZone('2026-03-08T02:30',zone)).toBeNull();
    expect(wall('2026-11-01T05:30:00Z',zone)).toEqual(wall('2026-11-01T06:30:00Z',zone));
  });
  it('resolves bare hours near an existing event and ordinary hours after now', () => {
    expect(['at 8','8 pm','20:00','noon','before six','shaam 6 baje','subah 7 baje'].map(s => readTime(s,'09:41')?.value))
      .toEqual(['20:00','20:00','20:00','12:00','18:00','18:00','07:00']);
    expect(readTime('9','06:00','20:00',true)?.value).toBe('21:00');
    expect(readTime('at 8','22:00')?.value).toBe('08:00');
    expect(readTime('at 28','08:00')).toBeNull();
    expect(readTime('problem 8','08:00')).toBeNull();
  });
  it('keeps clock words distinct from durations and standalone numbers', () => {
    expect(['25 min','2 hours','an hour and a half','half an hour','forty minutes','2 ghante','45'].map(s => readLength(s)?.value))
      .toEqual([25,120,90,30,40,120,undefined]);
  });
  it('requires a money cue and preserves exact minor units', () => {
    for (const price of ['40','₹40','forty']) expect(readAmount('chai '+price+' cash')?.value).toBe(4000);
    expect(readAmount('bus 1,240',['bus'])?.value).toBe(124000);
    expect(readAmount('auto 1.2k')?.value).toBe(120000);
    for (const text of ['40','40 min chai','kettle under 1500','auto below 100','cash less than 40','chai 20 40']) {
      expect(readAmount(text)).toBeNull();
    }
  });
});
