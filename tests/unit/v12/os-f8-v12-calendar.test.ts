import {describe, expect, it} from 'vitest';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import {v12DaySummary, v12DayTitle, v12RangeLabel, zoneShortName} from '../../../src/features/calendar/v7/v12Calendar';

const block = (kind: 'study' | 'busy', startsAt: string, endsAt: string) => ({kind, startsAt, endsAt}) as CalendarBlockRecord;

describe('V12 calendar labels (frames cal10-01 … cal10-05)', () => {
  it('writes ranges day first, with years only outside the current one', () => {
    expect(v12RangeLabel('2026-11-09', '2026-11-11', 2026)).toBe('9–11 Nov');
    expect(v12RangeLabel('2026-11-09', '2026-11-15', 2026)).toBe('9–15 Nov');
    expect(v12RangeLabel('2026-11-30', '2026-12-06', 2026)).toBe('30 Nov – 6 Dec');
    expect(v12RangeLabel('2026-12-29', '2027-01-04', 2026)).toBe('29 Dec 2026 – 4 Jan 2027');
    expect(v12RangeLabel('2025-11-09', '2025-11-15', 2026)).toBe('9 Nov 2025 – 15 Nov 2025');
  });

  it('titles the day card with the long date', () => {
    expect(v12DayTitle('2026-11-09')).toBe('Monday 9 November');
    expect(v12DayTitle('2026-12-12')).toBe('Saturday 12 December');
  });

  it('counts timed blocks and the minutes that are not busy time', () => {
    const day = [
      block('study', '2026-11-09T03:20:00Z', '2026-11-09T03:45:00Z'),
      block('study', '2026-11-09T04:30:00Z', '2026-11-09T05:30:00Z'),
      block('busy', '2026-11-09T06:30:00Z', '2026-11-09T07:15:00Z'),
      block('study', '2026-11-09T09:30:00Z', '2026-11-09T10:20:00Z'),
      block('study', '2026-11-09T11:30:00Z', '2026-11-09T11:55:00Z'),
    ];
    expect(v12DaySummary(day)).toEqual({timed: 5, studyMinutes: 160});
    expect(v12DaySummary([])).toEqual({timed: 0, studyMinutes: 0});
  });

  it('names the zone shortly and falls back to its id', () => {
    expect(zoneShortName('UTC', new Date('2026-11-09T00:00:00Z'))).toBe('UTC');
    expect(zoneShortName('Not/AZone')).toBe('Not/AZone');
  });
});
