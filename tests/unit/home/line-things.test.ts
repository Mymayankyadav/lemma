import {describe, expect, it} from 'vitest';
import {dayThings, countWords, type DayFacts, type DayItem} from '../../../src/features/home/line/dayThings';
import {at, dayItems, morning, today, zone} from '../../fixtures/line/day';

const facts: DayFacts = {items: dayItems, now: Date.parse(morning), zone};
describe('one projection for the drawing, heading and list', () => {
  it('orders the thirteen things, including all four finished things', () => {
    const day = dayThings(facts);
    expect(day.now?.key).toBe('step2');
    expect(countWords(day)).toBe('4 of 13 done');
    expect(day.things.map(t => t.key)).toEqual(['step2', 'meeting', 'step3', 'review', 'notebooks',
      'seminar', 'electricity', 'project', 'milk', 'plan', 'notes', 'library', 'reading']);
  });
  it.each([0, 1, 13, 17, 60, 71])('counts all %d things even if the drawing stops at 60', size => {
    const day = dayThings({...facts, items: Array.from({length: size}, (_, i) => ({...dayItems[0], key: String(i)}))});
    expect(day.total).toBe(size);
    expect(day.things.length).toBe(day.total);
    expect(day.done).toBe(0);
    expect(countWords(day)).toBe(size + (size === 1 ? ' thing today' : ' things today'));
  });
  it('uses owner midnight and includes the same night on each day', () => {
    const overnight = {...dayItems[0], at: at('23:50'), until: at('01:00', '2026-12-24')};
    const items = [overnight, overnight, {...dayItems[1], cancelled: true}];
    for (const date of [today, '2026-12-24']) expect(dayThings({...facts, items}, Date.parse(at('00:45', date))).total).toBe(1);
    expect(dayThings({...facts, items}, Date.parse(at('00:45', '2026-12-25'))).total).toBe(0);
  });
  it('omits older tasks, future exams, distant bills, supplies in stock and other days’ completions', () => {
    const items: DayItem[] = [{...dayItems[7], due: '2026-12-15'}, {...dayItems[6], due: '2026-12-27'},
      {...dayItems[7], doneAt: at('18:00', '2026-12-22')}, {...dayItems[8], left: 3},
      {key:'test', title:'Algebra', kind:'exam', due:'2026-12-24'}];
    expect(dayThings({...facts, items}).things).toEqual([]);
    expect(dayThings({...facts, items: [{...dayItems[7], due: '2026-12-16'}]}).total).toBe(1);
  });
  it('has the review, practice, checkpoint, tutor and exam destinations without a tick', () => {
    const items: DayItem[] = [dayItems[3], {...dayItems[0], tutor:true},
      {kind:'practice', key:'practice', title:'Row reduction'},
      {kind:'checkpoint', key:'checkpoint', title:'Finite subcover'},
      {kind:'exam', key:'exam', title:'Linear Algebra', at:at('08:00'), until:at('09:00')}];
    const day = dayThings({...facts, items});
    expect(day.total).toEqual(items.length);
    expect(day.done).toBe(1);
    expect(day.things.every(item => item.open && !item.tick)).toBe(true);
  });
  it('hides money in the result itself and removes money rows behind the lock', () => {
    const items = [{...dayItems[6], amount:'923.12'}, dayItems[8]];
    for (const setting of [{hidden:true},{blurAmounts:true}]) expect(JSON.stringify(dayThings({...facts, items, ...setting}))).not.toContain('923.12');
    expect(dayThings({...facts, items, moneyLocked:true}).total).toBe(0);
  });
});
