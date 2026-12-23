import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DayListView,listGroups,targets} from '../../../src/features/home/line/DayList';
import {dayThings,type DayFacts} from '../../../src/features/home/line/dayThings';
import {oldWords} from '../../../src/features/home/line/restDay';
import {deferTask,notToday} from '../../../src/features/home/line/threeThatMatter';
import {targetRows} from '../../../src/features/home/v7/needsModel';
import {at,dayItems,morning,today,zone} from '../../fixtures/line/day';

const facts:DayFacts={items:dayItems,zone,now:Date.parse(morning)};
const rows=targetRows({focus:35,focusGoal:120,answered:12,reviewsDue:8,practiceDone:0,practiceDue:1});
const actions={go:vi.fn(),tick:vi.fn(),start:vi.fn(),retry:vi.fn(),keep:vi.fn(),old:vi.fn()};
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);});
afterEach(()=>vi.unstubAllGlobals());

it('uses the same three ordered progress values, including zero-target omission',()=>{
  expect(targets(rows)).toEqual([{label:'Focus',detail:'35 min of 2 h'},
    {label:'Cards',detail:'12 of 20'},{label:'Practice',detail:'one is due'}]);
  expect(targets(rows.map(row=>({...row,max:0})))).toEqual([]);
  expect(targets([{key:'practice',label:'Practice',max:1,value:1}])[0].detail).toBe('done');
});

it('holds a checked row in its original group until the card goes away',()=>{
  const original=dayThings(facts);
  const index=original.things.findIndex(t=>t.key==='notebooks'),item=original.things[index];
  const changed={...facts,items:facts.items.map(i=>i.key===item.key?{...i,doneAt:morning}:i)};
  const after=dayThings(changed);
  expect(after.done).toBe(5);
  const group=(state:DayFacts)=>listGroups(state,after).find(([,rows])=>rows.some(t=>t.key===item.key))?.[0];
  expect(group({...changed,held:{item,index}})).toBe('Still to come');
  expect(group(changed)).toBe('Done');
});

it('groups rows in time order and opens targets, old work and row details independently',()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const data={...facts,old:6,targets:rows,items:[...dayItems,{kind:'block' as const,key:'late',title:'Earlier meeting',
    at:at('07:00'),until:at('07:30')}]};
  act(()=>root.render(<MemoryRouter><DayListView facts={data} actions={actions}/></MemoryRouter>));
  try{
    expect(Array.from(host.querySelectorAll('h2'),e=>e.textContent)).toEqual([
      'Now','Earlier today','Still to come','Done','Your targets today']);
    expect(host.textContent).toContain('Six things are older than a week. They can wait without a date.');
    const buttons=Array.from(host.querySelectorAll('button'));
    const click=(text:string)=>act(()=>buttons.find(b=>b.textContent?.startsWith(text))!.click());
    click('Focus');expect(actions.go).toHaveBeenCalledWith('/?view=aim');
    click('Look');expect(actions.old).toHaveBeenCalledWith('look');
    click('Notebooks');expect(actions.go).toHaveBeenCalledWith('/?view=thing&kind=parcel&id=notebooks');
    act(()=>host.querySelector<HTMLButtonElement>('[role=checkbox][aria-label="Review 14 cards"]')!.click());
    expect(actions.tick).toHaveBeenCalledWith(expect.objectContaining({tick:false,open:'/review?start=1'}));
  } finally {act(()=>root.unmount());}
});

it('uses singular and plural language for work older than a week',()=>{
  expect(oldWords(1)).toEqual({title:'One thing is older than a week. It can wait without a date.',button:'Let it wait',receipt:'One waits without a date'});
  expect(oldWords(6)?.receipt).toBe('Six wait without a date');
  expect(oldWords(0)).toBeUndefined();
});

it('defers only this owner and date, and Undo leaves a different task alone',()=>{
  const undo=deferTask(localStorage,'owner',today,'one');
  deferTask(localStorage,'owner',today,'two');
  expect(notToday(localStorage,'owner',today)).toEqual(new Set(['one','two']));
  expect(notToday(localStorage,'other',today)).toEqual(new Set());
  expect(notToday(localStorage,'owner','2026-12-24')).toEqual(new Set());
  undo();
  expect(notToday(localStorage,'owner',today)).toEqual(new Set(['two']));
});

it.each(['100%','200%'])('keeps the full spoken Places names including the due count at %s',async scale=>{
  const {Places}=await import('../../../src/ui/line/Places');
  const host=document.createElement('div'),root=createRoot(host);
  const previous=document.documentElement.style.fontSize;
  try{
    document.documentElement.style.fontSize=scale;
    const places=[{to:'/',label:'Today'},{to:'/study',label:'Tutor',count:4},{to:'/life',label:'Life'},{to:'/browser',label:'Web'}];
    act(()=>root.render(<MemoryRouter><Places places={places} current={0}/></MemoryRouter>));
    expect(Array.from(host.querySelectorAll('a'),a=>a.getAttribute('aria-label'))).toEqual(['Today','Tutor, 4 due','Life','Web']);
  }finally{
    document.documentElement.style.fontSize=previous;
    act(()=>root.unmount());
  }
});
