import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {Link,MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoPracticeTopicApi} from '../../../src/data/practice-topics/demo';
import type {PracticeTopicApi} from '../../../src/data/practice-topics/contract';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi} from '../../../src/data/tasks/contract';
import type {StudyEntryRecord} from '../../../src/data/study/contract';

const fx=vi.hoisted(()=>({plans:vi.fn(),tasks:null as TaskApi|null,close:vi.fn(),entries:[] as StudyEntryRecord[]}));
const day='2026-11-19',tomorrow='2026-11-20';
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'},isPending:false}),useHome:()=>({data:{due:0}})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({
 listPlans:fx.plans,
 closePlan:fx.close,
})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({listThoughts:async()=>({items:[]})})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listStudyEntries:async()=>fx.entries,listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>fx.tasks}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:async()=>({reviews:[]})})}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:async()=>({result:{placements:[]}})}));
let practice:PracticeTopicApi;
vi.mock('../../../src/data/practice-topics',()=>({getPracticeTopicApi:()=>practice}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 sessionStorage.clear();localStorage.clear();fx.tasks=createDemoTaskApi();fx.entries=[];practice=createDemoPracticeTopicApi();
 fx.plans.mockReset().mockResolvedValue({items:[{id:'plan',version:3,status:'committed',timeZone:'UTC',planDate:day,ritual:{}}]});
 fx.close.mockReset().mockResolvedValue({record:{id:'plan',version:4,status:'closed'}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.restoreAllMocks();});
async function render(){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/today/close?date='+day]}><CloseDayV7/></MemoryRouter>));
 expect(host.querySelector('input[placeholder="What will you understand?"]')).toBeTruthy();
}
function button(text:string){
 const result=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===text||b.getAttribute('aria-label')===text);
 expect(result,text).toBeTruthy();return result!;
}
async function click(text:string){await act(async()=>button(text).click());}
async function add(title:string,position:number){
 return (await fx.tasks!.createTask({title,due:{kind:'date',date:day},position})).record;
}

it.each([false,true])('reports the selected day’s practised topic after later practice=%s',async later=>{
 const topic=(await practice.createTopic({title:'Historical topology',cadence:{kind:'fixed_days',days:1},nextDueDate:day})).record;
 const one=(await practice.recordPractice(topic.id,topic.version,{occurredAt:day+'T15:30:00Z',rating:3})).record.topic;
 if(later)await practice.recordPractice(topic.id,one.version,{occurredAt:tomorrow+'T15:30:00Z',rating:3});
 const history=await practice.listEvents({topicId:topic.id});
 expect(history.items.filter(e=>e.occurredAt.startsWith(day))).toHaveLength(1);
 await render();
 const figure=host.querySelector('.v7-cd-figure')?.getAttribute('aria-label');
 console.log('later practice',later,'stored events',history.items.map(e=>e.occurredAt),'figure',figure);
 expect(figure).toBe('1 topic practised today');
});
it('counts distinct practiced topics, with both multiple events per topic and a later date',async()=>{
 const a=(await practice.createTopic({title:'Twice today'})).record,b=(await practice.createTopic({title:'Once today'})).record;
 const first=(await practice.recordPractice(a.id,a.version,{occurredAt:day+'T09:00:00Z',rating:3})).record.topic;
 const second=(await practice.recordPractice(a.id,first.version,{occurredAt:day+'T12:00:00Z',rating:2})).record.topic;
 await practice.recordPractice(a.id,second.version,{occurredAt:tomorrow+'T09:00:00Z',rating:4});
 await practice.recordPractice(b.id,b.version,{occurredAt:day+'T14:00:00Z',rating:3});
 await render();expect(host.querySelector('.v7-cd-figure')?.getAttribute('aria-label')).toBe('2 topics practised today');
});
it.each(['no event','voided event'])('excludes a topic with %s on the selected day',async kind=>{
 const a=(await practice.createTopic({title:'Voided or absent'})).record;
 if(kind==='voided event'){
  const event=(await practice.recordPractice(a.id,a.version,{occurredAt:day+'T11:00:00Z',rating:2})).record.event;
  await practice.voidPracticeEvent(event.id,event.version);
 }
 await render();expect(host.querySelector('.v7-cd-figure')?.getAttribute('aria-label')).toContain('rest day');
});
