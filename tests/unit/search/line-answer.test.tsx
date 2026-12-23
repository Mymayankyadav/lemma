import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {blank} from '../../../src/app/line/barText';
import {done,useDoneCard} from '../../../src/app/line/doneCard';
import {recentSession} from '../../../src/ui/v7/recentScope';
import {useAnswer} from '../../../src/features/search/line/useAnswer';
import * as studyApi from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import type {StudyEntryRecord} from '../../../src/data/study/contract';
import {effortSummary,periodFor} from '../../../src/features/progress-v6/model';
import {grouped,studyAnswer,freeAnswer,spendingAnswer} from '../../../src/features/search/line/answers';
import {clearSearchHistory,pinAnswer,pinnedAnswers} from '../../../src/features/search/history';
import {readForBar,type PreviewInput} from '../../../src/features/search/line/readingWords';

const subjects=['Topology','Analysis','Algebra','Logic'];
const clock='2026-12-23T04:11:00Z';
const zone='Asia/Kolkata';
const input:PreviewInput={page:'/',clock,zone,source:'typed',known:{
  paths:subjects.map(subject=>({id:subject,slug:subject,title:subject,subject,subjectId:subject})),
  money:{enabled:true,locked:false},
}};
function entry(date:string,minutes:number,subjectId:string,offset=0):StudyEntryRecord {
  const start=new Date(Date.parse(date+'T02:00:00Z')+offset*60_000).toISOString();
  const end=new Date(Date.parse(start)+minutes*60_000).toISOString();
  return {id:date+subjectId,intent:'Study',status:'saved',source:'timer',subjectId,reflection:null,rating:null,version:1,
    savedAt:end,createdAt:start,updatedAt:end,intervals:[{kind:'focus',id:start,start,end}]};
}
const study={kind:'studyTime' as const,query:'how much did I study this week'};
const tea={kind:'spent' as const,query:'how much on chai this month',what:'chai'};
const free={kind:'freeTime' as const,query:'when am I free tomorrow',from:'2026-12-24',through:'2026-12-24'};
afterEach(()=>{localStorage.clear();sessionStorage.clear();history.replaceState({},'','/');});

describe('on-device questions',()=>{
  it('uses one week and one set of totals, including a day split across subjects',()=>{
    const entries=[entry('2026-12-17',20,'Analysis'),entry('2026-12-18',45,'Topology'),
      entry('2026-12-20',40,'Topology'),entry('2026-12-20',5,'Analysis',40),
      entry('2026-12-21',45,'Analysis'),entry('2026-12-22',35,'Topology'),entry('2026-12-23',15,'Topology')];
    const answer=studyAnswer(study,input,entries);
    const week=effortSummary(entries,periodFor('7',new Date(clock),zone),zone,clock);
    expect(answer.title).toBe('3 h 25 min this week');
    expect(answer.days.map(d=>d.total)).toEqual(week.daily.map(d=>d.minutes));
    expect(answer.series.map(s=>s.total)).toEqual([135,70]);
    expect(answer.days[3].parts).toEqual([40,5]);
    expect(answer.description).toBe('Counted are your timers and the time you wrote down, from Thursday to today.');
    expect(studyAnswer({...study,subject:'topology'},input,entries).series.map(s=>s.total)).toEqual([135]);
    expect(studyAnswer(study,input,[])).toMatchObject({empty:true,title:'Nothing yet this week'});
  });
  it('apportions exactly across three chart series or four table columns',()=>{
    const answer=studyAnswer(study,input,subjects.map((name,i)=>entry('2026-12-18',10+i+.4,name,i*30)));
    for (const limit of [2,3]) {
      const result=grouped(answer,limit);
      expect(result.series).toHaveLength(limit+1);
      expect(result.series.at(-1)?.label).toBe('Others');
      for (const day of result.days) expect(day.parts.reduce((a,b)=>a+b)).toBe(day.total);
      result.series.forEach((s,i)=>expect(s.total).toBe(result.days.reduce((a,d)=>a+d.parts[i],0)));
    }
  });
  it('shows only actual availability between the planning hours',()=>{
    expect(freeAnswer(free,input,null)).toBeNull();
    const answer=freeAnswer(free,input,{from:free.from,through:free.through,timeZone:zone,
      planning:{window_start:'09:00',window_end:'21:00',gap_minutes:0},blocks:[{id:'a',startsAt:'2026-12-24T03:30:00Z',
        endsAt:'2026-12-24T06:10:00Z',kind:'busy',status:'planned'}]});
    expect(answer).toMatchObject({title:'9 h 20 free tomorrow',days:[{total:560}],
      description:'Free is what lies between 9:00 and 21:00 and has nothing in your calendar.'});
  });
  it('shows a local net after refunds, hides all daily values on concealment and never guesses missing records',()=>{
    const entries=[-35000,4000].map((amountMinor,i)=>({amountMinor,merchantText:'Chai',status:'posted' as const,
      id:String(i),kind:i===0?'expense' as const:'income' as const,valueOn:'2026-12-04',reversesEntryId:null}));
    const context={...input,ledger:{mode:'demo' as const,entries}};
    expect(spendingAnswer(tea,context)).toMatchObject({title:'₹310 on chai this month',
      description:'All you logged for chai since the 1st, less what came back.'});
    expect(spendingAnswer(tea,{...context,known:{money:{enabled:true,locked:false,hidden:true}}})).toMatchObject({hidden:true,days:[],series:[]});
    expect(spendingAnswer(tea,{...context,known:{money:{enabled:true,locked:true}}})).toBeNull();
    expect(spendingAnswer(tea,input)).toBeNull();
  });
  it('pins the question alone, never the answer or a Money question, and supports Undo and clear',()=>{
    history.replaceState({},'','/?demo=first-use');
    expect(readForBar(study.query,input).kind).toBe('answer');
    expect(pinAnswer(study.query,true)).toBe(true);
    expect(pinAnswer(tea.query,true)).toBe(false);
    expect(pinnedAnswers()).toEqual([{kind:'answer',query:study.query}]);
    expect(pinAnswer(study.query,false)).toBe(true);
    expect(pinnedAnswers()).toEqual([]);
    expect(pinAnswer(free.query,true)).toBe(true);
    clearSearchHistory();
    expect(pinnedAnswers()).toEqual([]);
  });
});

it('reads again on Show, labels a real table, remembers the choice and offers Undo after Keep it',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=first-use&flags=lineLook');
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host),client=new QueryClient(),clear=vi.fn();
  const read=readForBar(study.query,input).parts[0];
  const api=createDemoStudyApi(true);
  vi.spyOn(studyApi,'getStudyApi').mockReturnValue(api);
  const list=vi.spyOn(api,'listStudyEntries').mockResolvedValueOnce([entry('2026-12-21',40,'Analysis')])
    .mockResolvedValue([entry('2026-12-21',42,'Topology')]);
  function View() {
    const card=useDoneCard();
    const view=useAnswer({input:{frame:{onMark:vi.fn()},value:{...blank,text:study.query,source:'typed',open:true},
      page:'/',update:vi.fn(),ask:vi.fn()},context:input,visible:true,lead:read,clear,session:recentSession()});
    return <>{view?.dialog??<button onClick={view?.bar?.submit}>{view?.bar?.button}</button>}
      {card?.undo&&<button onClick={card.undo}>Undo</button>}</>;
  }
  const click=async(title:string)=>act(async()=>{
    const button=[...host.querySelectorAll('button')].find(b=>b.textContent===title);
    expect(button,title).toBeDefined();
    button!.click();
  });
  try {
    const render=(key:number)=>act(async()=>root.render(<MemoryRouter><QueryClientProvider client={client}>
      <View key={key}/></QueryClientProvider></MemoryRouter>));
    await render(0);
    await click('Show');
    expect(host.textContent).toContain('40 min this week');
    await click(study.query);
    await click('Show');
    expect(host.textContent).toContain('42 min this week');
    expect(list).toHaveBeenCalledTimes(2);
    await click('As a table');
    expect([...host.querySelectorAll('th[scope=col]')].map(c=>c.textContent)).toEqual(['Day','Topology','All']);
    expect(host.querySelector('table')?.getAttribute('aria-label')).toBe('Minutes studied each day by subject');
    expect(host.querySelector('caption')?.textContent).toBe('');
    expect(host.querySelector('caption')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(host.querySelectorAll('tbody tr:first-child td')[1].textContent).toBe('rest');
    expect(host.querySelector('tfoot td:last-child')?.textContent).toBe('42');
    await render(1);
    await click('Show');
    expect(host.querySelector('table')).toBeTruthy();
    await click('Keep it');
    expect(clear).toHaveBeenCalledOnce();
    expect(pinnedAnswers()).toEqual([{kind:'answer',query:study.query}]);
    await click('Undo');
    expect(pinnedAnswers()).toEqual([]);
  } finally {
    act(()=>root.unmount());host.remove();client.clear();vi.restoreAllMocks();done({title:''})();
  }
});
