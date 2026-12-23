import {describe,expect,it} from 'vitest';
import {read} from '../../../src/actions/read';
import {actions} from '../../../src/actions';
import {known, lines, negativeLines} from './lines';

const base = {page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known} as const;
const first = (line:string) => read(line,base).parts[0];
describe('on-device line reader', () => {
  it('covers every registered typed action and the negative cases', () => {
    expect(Object.keys(lines).sort()).toEqual(Object.keys(actions).sort());
    expect(new Set(negativeLines).size).toBe(60);
    for (const group of Object.values(lines)) expect(new Set(group).size).toBe(20);
  });
  for (const zone of ['Pacific/Kiritimati','America/Los_Angeles']) {
    for (const h of [1,9,19]) it('reads allowed lines and keeps unrelated prose as searches in '+zone+' at '+h, () => {
      const input = {...base,clock:new Date(Date.UTC(2026,11,23,h)),zone};
      const errors: string[] = [];
      for (const [action,rows] of Object.entries(lines)) {
        rows.forEach((line,i) => {
          const page=action==='todayAim'?'/?view=aim':action==='morningLength'?'/?view=morning':input.page;
          const {parts} = read(line,{...input,page});
          if (parts.length !== 1 || parts[0].action !== action) errors.push(action+' '+i+' -> '+parts[0]?.action);
        });
      }
      negativeLines.forEach((line,i) => {
        const {parts} = read(line,input);
        if (parts.length) errors.push('negative '+i+' -> '+parts[0].action);
      });
      expect(errors).toEqual([]);
    });
  }
  it('marks the original spans even after splitting, leaving prose intact', () => {
    const line = '  note bread and butter, then move dinner to 9 aur graph paper ho gaya';
    const r = read(line,base);
    expect(r.parts.map(p => p.action)).toEqual(['note','blockMove','taskDone']);
    expect(r.parts[0].values).toEqual({text:'bread and butter'});
    expect(r.parts[1].values).toMatchObject({time:'21:00'});
    expect(r.parts[1].marks.map(m => line.slice(m.start,m.end))).toEqual(['dinner','9']);
    expect(r.rest).toBe('');
    expect(first('note 🍞 and butter').values).toEqual({text:'🍞 and butter'});
  });
  it('offers uncertain readings, asks for missing fields and resolves names at word beginnings', () => {
    expect(read('call the library',base).offers[0]?.action).toBe('taskAdd');
    expect(first('note').asks).toEqual(['text']);
    expect(first('compact').choices.map(c => c.label)).toEqual(['Compactness','Compact maps']);
    expect(first('compactness').choices).toHaveLength(0);
    expect(first('pactness')).toBeUndefined();
    expect(first('show my calendar').values).toMatchObject({to:'/calendar'});
    expect(first('move it to 9').choices).toHaveLength(4);
  });
  it('keeps the title, length, date, priority, reminder time and Hindi word order', () => {
    expect(first('finish problem 4 30 min high').values).toMatchObject({title:'Finish problem 4',minutes:30,priority:'high'});
    expect(first('remind me at 5 to call the library').values).toMatchObject({title:'Call the library',time:'17:00'});
    expect(first('kal shaam 6 baje gym').values).toMatchObject({title:'Gym',date:'2026-12-24',time:'18:00'});
    expect(first('seminar ke baad call home').values).toMatchObject({title:'Call home',time:'21:00'});
    expect(first('assignment 4 due Monday').values).toMatchObject({title:'Assignment 4',date:'2026-12-28'});
    expect(first('problem set 6 to Thursday').values).toMatchObject({task:{id:'t1'},time:null});
  });
  it('places study before an event with half an hour to spare', () => {
    expect(first('block 25 min for analysis before the seminar').values).toMatchObject({date:'2026-12-25',time:'19:05',minutes:25});
  });
  it('reads a complete address before a question and calculates locally', () => {
    expect(read('https://example.org/?',base).kind).toBe('address');
    expect(read('https://u:p@example.org/',base).parts).toHaveLength(0);
    expect(read('12% of 2400',base)).toMatchObject({kind:'answer',answer:{title:'288'}});
    expect(read('how to move dinner to 9?',base).kind).toBe('find');
  });
  it('averages less than one quarter of a frame for 200 letters', () => {
    const line = 'the first part of a proof '.repeat(10).slice(0,200);
    const start = performance.now();
    for (let i=0;i<100;i++) read(line,base);
    expect((performance.now()-start)/100).toBeLessThan(4);
  });
});
