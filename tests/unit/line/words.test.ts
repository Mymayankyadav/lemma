import {describe, expect, it} from 'vitest';
import {clock, day, initial, length, number, rowNames, shortName, span} from '../../../src/ui/line/words';

const zone = 'Asia/Kolkata';
const now = '2026-12-23T04:20Z';

describe('words on the day and in the bar', () => {
  it('leaves the time in the owner’s clock, omitting zeros only inside 12 hour sentences', () => {
    const t = '2026-12-23T09:30Z';
    expect(clock(t, {zone, in: 'list'})).toBe('3:00');
    expect(clock(t, {zone, in: 'sentence'})).toBe('3');
    expect(clock(t, {zone, in: 'sentence', clock24h: true})).toBe('15:00');
    expect(clock(now, {zone, clock24h: true})).toBe('09:50');
    expect(clock(t, {zone, in: 'scale'})).toBe('3 pm');
    expect(clock(t, {zone, in: 'scale', clock24h: true})).toBe('15');
    expect(clock('2026-12-23T14:30Z', {zone, now, in: 'alone'})).toBe('Tonight at 8:00');
    expect(clock('2026-12-24T04:20Z', {zone, now, in: 'alone'})).toBe('Tomorrow at 9:50');
    expect(clock('2026-12-25T10:30Z', {zone, now, in: 'alone'})).toBe('Friday afternoon, 4:00');
  });

  it('uses civil days across midnight and daylight saving changes', () => {
    const ny = {zone: 'America/New_York', clock24h: true};
    expect(span('2026-03-08T06:30Z', '2026-03-08T07:30Z', ny)).toBe('01:30 to 03:30');
    expect(day('2026-12-24', now, 'Pacific/Honolulu')).toBe('Thursday');
    expect(day('2026-12-24', now, 'Pacific/Kiritimati')).toBe('tomorrow');
    expect(day('2026-03-09', '2026-03-08T05:30Z', ny.zone)).toBe('tomorrow');
  });

  it('words short lengths in sentences and keeps a list compact', () => {
    expect([25, 60, 90, 95, 120].map(m => length(m))).toEqual(['25 min', 'an hour', '1 h 30', '1 h 35', 'two hours']);
    expect([1, 15, 30, 40, 75, 90, 120].map(m => length(m, {in: 'sentence'}))).toEqual([
      '1 minute', '15 minutes', 'half an hour', '40 minutes', 'an hour and 15 minutes', 'an hour and a half', 'two hours',
    ]);
  });

  it('chooses the nearest day name, including the year when needed', () => {
    expect(['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-16', '2027-12-23']
      .map(d => day(d, now, zone))).toEqual(['yesterday', 'today', 'tomorrow', 'Friday', '16 December', '23 December 2027']);
    expect(span('2026-12-21', '2026-12-27')).toBe('21 to 27 December');
    expect(span('2026-12-28', '2027-01-03')).toBe('28 December to 3 January');
    expect(span('2026-12-23T03:30Z', now, {zone})).toBe('9:00 to 9:50');
  });

  it('uses figures in a counter and words at the beginning of a sentence', () => {
    expect(number(4)).toBe('4');
    expect(initial(number(12, {in: 'sentence'}))).toBe('Twelve');
    expect(number(13, {in: 'sentence'})).toBe('13');
    expect(number(20, {in: 'sentence', through: 20})).toBe('twenty');
  });

  it('shortens whole words in order and disambiguates neighbours with the same name', () => {
    expect(['Dinner with Arjun', 'Topology seminar, part 2', 'Topology seminar', 'Real Analysis problems',
      'A longer title that wraps', 'Supercalifragilistic'].map(shortName))
      .toEqual(['Dinner', 'Topology seminar', 'Seminar', 'Real Analysis', 'A longer title', 'Supercalifragilistic']);
    expect(rowNames(['Topology seminar', 'Algebra seminar', 'Analysis notes']))
      .toEqual(['Topology seminar', 'Algebra seminar', 'Analysis']);
  });
});
