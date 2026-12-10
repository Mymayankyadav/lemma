import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CardEditorSheet} from '../../../src/features/cards/v7/CardEditorSheet';
import FirstCardPanel from '../../../src/features/cards/v7/FirstCardPanel';
import {EntrySheetV7} from '../../../src/features/time-log/v7/EntrySheetV7';
import TaskSheetV7 from '../../../src/features/tasks/v7/TaskSheetV7';
import {GoalEditor} from '../../../src/features/insights/v7/GoalEditor';
import type {StudyEntryRecord} from '../../../src/data/study/contract';

const fx=vi.hoisted(()=>({created:vi.fn(),corrected:vi.fn(),goal:vi.fn(),firstCard:vi.fn(),
 paths:['one','two'].map(slug=>({id:slug,slug:'path-'+slug,title:'Foundations',subject:{id:'s',name:'Analysis'},status:'active'})),
 subjects:[{id:'legacy-all',name:'All subjects'},{id:'literal-unassigned',name:'Unassigned'}],
}));
vi.mock('../../../src/data/hooks',()=>({
 useProjects:()=>({data:fx.paths,isSuccess:true}),useSubjects:()=>({data:fx.subjects}),
 useSettings:()=>({data:{timeZone:'UTC',macros:''}}),useProject:()=>({data:{checkpoints:[]}}),
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({createTask:fx.created})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({correctStudyEntry:fx.corrected})}));
vi.mock('../../../src/data/study-goals',()=>({getGoalApi:()=>({createGoal:fx.goal,listGoals:async()=>({items:[],nextCursor:null})})}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo',getDemoProfile:()=>'first-use'}));
vi.mock('../../../src/data',()=>({getFirstCardDemoApi:()=>({createFirstCard:fx.firstCard}),LemmaError:class extends Error{}}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({isSuccess:true,isFetching:false,data:{rows:[],nextOffset:null}}),
 useQueryClient:()=>({invalidateQueries:vi.fn()})}));
vi.mock('../../../src/ui/v7/components',async original=>{
 const real=await original<typeof import('../../../src/ui/v7/components')>();
 return {...real,Sheet:({children,footer}:{children:React.ReactNode;footer:React.ReactNode})=><section>{children}{footer}</section>};
});
let root:Root,host:HTMLDivElement;
const noop=()=>{};
beforeEach(()=>{Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});sessionStorage.clear();localStorage.clear();
 fx.created.mockResolvedValue({record:{id:'task',version:1}});fx.firstCard.mockReturnValue(new Promise(()=>{}));
 host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.clearAllMocks();});
async function mount(node:React.ReactNode){await act(async()=>root.render(<MemoryRouter>{node}</MemoryRouter>));}
async function pick(label:string,text:string,index:number){
 const trigger=host.querySelector<HTMLElement>('button[aria-label^="'+label+': "]');expect(trigger,label).toBeTruthy();
 await act(async()=>trigger!.click());const choices=[...document.querySelectorAll<HTMLElement>('label.v7-radio-row,[role="option"]')]
  .filter(el=>el.textContent?.startsWith(text));expect(choices.length).toBeGreaterThan(index);
 await act(async()=>(choices[index].querySelector('input')??choices[index]).click());
}
async function submit(label:string){const button=[...host.querySelectorAll('button')].find(b=>b.textContent?.trim()===label);
 expect(button,label).toBeTruthy();await act(async()=>button!.click());}
it.each(['new card','first card','entry correction','new task'])('selecting the second same-named path targets its stable ID in %s',async kind=>{
 const save=vi.fn();
 if(kind==='new card')await mount(<CardEditorSheet open onClose={noop} busy={false} draft={{front:'Question',back:'Answer',projectSlug:'path-one'}} onSubmit={save}/>);
 if(kind==='first card')await mount(<FirstCardPanel initial={{front:'Question',back:'Answer'}} stayOnSave/>);
 if(kind==='new task')await mount(<TaskSheetV7 initialTitle="Read it" onDismiss={noop}/>);
 if(kind==='entry correction'){
  const entry={id:'entry',version:1,status:'saved',intent:'Focus',intervals:[{kind:'focus',start:'2026-11-19T09:00:00Z',end:'2026-11-19T09:30:00Z'}]} as StudyEntryRecord;
  await mount(<EntrySheetV7 entry={entry} busy={false} onClose={noop} onChange={async()=>{}}/>);
 }
 await pick('Path','Foundations',1);
 if(kind==='first card'){
  await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(fx.firstCard.mock.calls[0]?.[0].path.slug).toBe('path-two');
 }else if(kind==='new card'){await submit('Create card');expect(save.mock.calls[0]?.[0].projectSlug).toBe('path-two');}
 else if(kind==='entry correction'){await submit('Save changes');expect(fx.corrected.mock.calls[0]?.[2].projectId).toBe('two');}
 else{await submit('Save task');expect(fx.created.mock.calls[0]?.[0].projectId).toBe('two');}
});
it('choosing the unfiltered goal option stays unfiltered when a real subject is named All subjects',async()=>{
 await mount(<GoalEditor goal={null} onClose={noop} onSaved={noop}/>);
 await pick('Subject','All subjects',0);await submit('Save goal');
 expect(fx.goal.mock.calls[0]?.[0].subjectId).toBeNull();
});
