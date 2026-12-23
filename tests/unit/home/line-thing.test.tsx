import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import {busyBlocks} from '../../../src/platform/calendar';
import {ThingView} from '../../../src/features/home/line/Thing';
import {beforePhoneBusy,findRoom,minutesLeft,type ThingFacts} from '../../../src/features/home/line/thingFacts';
import {courseLink,partCount,thingWords} from '../../../src/features/home/line/thingWords';
import type {DayItem} from '../../../src/features/home/line/dayThings';
const day='2026-12-25',zone='UTC',now=Date.parse('2026-12-23T10:00:00Z');
const task:TaskRecord={id:'t',title:'Problem set 6',version:1,status:'backlog',body:'',priority:'normal',
  due:{kind:'date',date:day},estimateMinutes:200,position:0,createdAt:day,updatedAt:day,completedAt:null,
  parts:Array.from({length:5},(_,i)=>({id:'p'+i,title:'Problem '+(i+1),done:i<3}))};
const facts:ThingFacts={item:{kind:'task',key:'t',title:task.title,due:day,subject:'Real Analysis',minutes:80},
  task,zone,now};
const text=(f:ThingFacts)=>thingWords(f).map(line=>line.map(w=>typeof w==='string'?w:w.text).join('')).join(' ');
const actions={act:vi.fn(),go:vi.fn(),part:vi.fn()};
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);});
afterEach(()=>{vi.unstubAllGlobals();});
function render(facts?:ThingFacts){
  const host=document.createElement('div'),root=createRoot(host);
  act(()=>root.render(<MemoryRouter><ThingView facts={facts} actions={actions}/></MemoryRouter>));
  return {host,close:()=>act(()=>root.unmount())};
}

it('writes only the known date, subject and remaining work',()=>{
  expect(text(facts)).toBe('Due Friday, midnight for Real Analysis. The last two need about 1 h 20.');
  expect(text({...facts,item:{...facts.item,due:undefined}})).toContain('No date yet, for Real Analysis.');
  expect(text({...facts,item:{...facts.item,minutes:undefined,subject:undefined}})).toBe('Due Friday, midnight. How long it takes isn’t known.');
  expect(text({...facts,task:{...task,parts:[]}})).toContain('It needs about 1 h 20.');
  expect(partCount(4,5)).toBe('Four of five');
});

it.each<[Partial<DayItem>,string]>([
  [{kind:'bill',title:'Electricity',due:day,amount:'₹1,240'},'Due Friday, for Electricity. It is ₹1,240.'],
  [{kind:'bill',title:'Electricity',due:day},'Due Friday, for Electricity.'],
  [{kind:'parcel',place:'mailroom',until:'2026-12-23T18:00:00Z',at:'2026-12-23T11:20:00Z'},'At the mailroom until 6. It came at 11:20.'],
  [{kind:'supply',left:2,list:'Friday'},'Two days left. It’s on Friday’s list.'],
  [{kind:'thought',at:'2026-12-23T04:20:00Z',second:'Parked during focus'},'Written today at 4:20, during focus.'],
  [{kind:'mail',due:day},'An answer until Friday.'],
])('shows only applicable sentences %#',(item,expected)=>{
  const detail={now,zone,item:{key:'item',kind:'mail' as const,title:'Item',...item}};
  expect(text(detail)).toBe(expected);
  const empty={...detail,item:{key:'item',kind:detail.item.kind,title:'Item'}};
  expect(thingWords(empty)).toHaveLength(0);
  const {host,close}=render(empty);
  try{expect(host.querySelectorAll('.ln-thing-words > *')).toHaveLength(0);}
  finally{close();}
});

it('shows no missing file, source or link and preserves stable part ids',()=>{
  const {host,close}=render(facts);
  try{
    expect(host.querySelectorAll('.ln-row')).toHaveLength(2);
    expect(host.querySelectorAll('[role=checkbox]')).toHaveLength(5);
    act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Problem 4"]')!.click());
    expect(actions.part).toHaveBeenCalledWith('p3');
  }finally{close();}
  const more=render({...facts,task:{...task,parts:[...task.parts!,{id:'x',title:'Other',done:false},{id:'y',title:'Another',done:false}]}});
  try{
    expect(more.host.querySelector('[role=checkbox]')).toBeNull();
    act(()=>more.host.querySelector<HTMLButtonElement>('.ln-thing-buttons button')!.click());
    expect(actions.act).toHaveBeenCalledWith('parts');
  }finally{more.close();}
});

it('never turns a missing entry or unsafe course link into a dead control',()=>{
  const {host,close}=render();
  try{expect(host.textContent).toContain('This is not here any more');expect(host.querySelector('a')?.textContent).toBe('Back to today');}
  finally{close();}
  expect(courseLink('javascript:alert(1)')).toBeUndefined();
  expect(courseLink('https://u:p@example.com')).toBeUndefined();
  expect(courseLink('https://coursework.example/page')?.label).toBe('coursework.example');
});

it('offers one gap, two equal halves, no room or a length prompt, without a phone title',()=>{
  const input={from:day,through:day,timeZone:zone,planning:{window_start:'08:00',window_end:'10:00',gap_minutes:0}};
  expect(findRoom(task,input).kind).toBe('whole');
  const phone={start:Date.parse(day+'T08:40:00Z'),end:Date.parse(day+'T09:20:00Z'),title:'Personal'};
  const blocks=busyBlocks([phone],zone);
  expect(beforePhoneBusy(blocks,Date.parse(day+'T08:03:00Z'))).toBe(35);
  expect(beforePhoneBusy(blocks,Date.parse(day+'T09:00:00Z'))).toBe(0);
  expect(beforePhoneBusy(blocks,Date.parse(day+'T09:20:00Z'))).toBeUndefined();
  const split=findRoom(task,{...input,blocks});
  expect(split.kind).toBe('split');
  if(split.kind==='split')expect(split.preview.placements.map(p=>p.minutes)).toEqual([40,40]);
  expect(JSON.stringify({blocks,split})).not.toContain('Personal');
  expect(findRoom(task,{...input,planning:{...input.planning,window_end:'08:30'}}).kind).toBe('none');
  expect(findRoom({...task,estimateMinutes:null},input).kind).toBe('length');
});


it('uses the unfinished share, rounds up to five and asks for nothing after the last part',()=>{
  expect(minutesLeft(task)).toBe(80);
  expect(minutesLeft({...task,estimateMinutes:202})).toBe(85);
  expect(minutesLeft({...task,parts:[],estimateMinutes:17})).toBe(17);
  const complete={...task,parts:task.parts!.map(p=>({...p,done:true}))};
  expect(minutesLeft(complete)).toBe(0);
  const {host,close}=render({...facts,task:complete,item:{...facts.item,minutes:0}});
  try{
    expect(host.textContent).not.toMatch(/Find time|how long|need/i);
    expect(host.querySelector('.ln-thing-actions')?.textContent).toBe('All done');
  }finally{close();}
});
