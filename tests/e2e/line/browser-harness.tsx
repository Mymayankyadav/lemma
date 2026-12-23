import {setLemmaNativeForTests} from '../../../src/platform/bridge';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {useState} from 'react';
import type {PlanGroup} from '../../../src/contracts';
import {GroupStep} from '../../../src/features/workflows/GroupStep';
import {platformPort} from '../../../src/platform/port';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {CallPort} from '../../../src/app/line/useCall';
import {standIn} from './call-standin';
import LineFrame from '../../../src/app/line/Frame';
import {TasksView,type WebTask} from '../../../src/features/browser-hub/Tasks';
import {Report} from '../../../src/features/research/Report';
import {PopOutSurface} from '../../../src/features/popout/PopOutSurface';
import {prefillRoutine,RoutineStarter} from '../../../src/features/workflows/RoutineStarter';
import '../../../src/styles/line-tokens.css';

const view=new URLSearchParams(location.search).get('view');
if (view==='seat'||view==='group') {
  const layouts:unknown[]=[];
  Object.assign(window,{layouts,Capacitor:{isNativePlatform:()=>true,getPlatform:()=>'android'}});
  setLemmaNativeForTests({
    lineFrame:async(layout:unknown)=>{layouts.push(layout);},
    addListener:async(event:string,fn:unknown)=>{
      if (event==='lineSeat') Object.assign(window,{seat:fn});
      return {remove:async()=>{}};
    },
  } as never);
}
if (view==='group') platformPort.life.browserGroups=async()=>({ok:true,groups:[
  {alias:'g_123',name:'Admissions',private:false,colour:'brick',count:4,
    pages:['North Quay','East Hill','Lakeside','Old Town'].map(name=>({name,private:false as const}))},
  {alias:'g_456',name:'Library',private:false,colour:'sea',count:1,pages:[{name:'Books',private:false}]},
]});
function GroupHarness() {
  const [open,show]=useState(false);
  const [node,set]=useState<PlanGroup>({node_id:'read',kind:'group',effect:'read',alias:'g_123',
    what:'date',changed_only:true,until:'all',if_missing:'skip',afterwards:'close'});
  return <><button onClick={()=>show(true)}>Admissions</button>
    {open&&<GroupStep node={node} close={()=>show(false)} save={value=>{set(value);show(false);}}/>}
    <output>{JSON.stringify(node)}</output></>;
}
const entries=new Map<string,unknown>();
const calendar={
  async createCalendarBlock(input:unknown){
    const id=crypto.randomUUID();
    entries.set(id,input);
    return {record:{id,version:1}};
  },
  async deleteCalendarBlock(id:string,version:number){
    if (version!==1 || !entries.delete(id)) throw Error('Wrong version');
  },
};
Object.assign(window,{entries});
const tasks:WebTask[]=(['paused','active','planning','closed'] as const).map((state,i)=>({
  ref:'task-'+i,name:['Ready to submit','Compare kettles','Library dues','Hostel form'][i],state,
  started_at:null,ended_at:null,pages:['https://library.example.org'],
}));
const sources=['First','Second'].map((title,i)=>({
  title,id:String(i),url:'https://papers.example.org/'+i,status:'read' as const,used_for:'Dates',
  fetched_at:'2026-12-23T09:00:00Z',
}));
const markdown=String.raw`## Summary
Two courses start in January.
## Findings
- Analysis on 15 January 2027 [\[1\]](<https://papers.example.org/0#quote>)
- Geometry on 31 January 2027 [\[2\]](<https://papers.example.org/1#quote>)
## Sources
1. [First](<https://papers.example.org/0>) (accessed 2026-12-23)
2. [Second](<https://papers.example.org/1>) (accessed 2026-12-23)`;

function Screen() {
  if (view==='call'||view==='setup') return null;
  if (view==='report') return <Report question="Course dates" reader="ref" markdown={markdown}
    sources={sources} zone="UTC" calendar={()=>calendar as never}/>;
  if (view==='group') return <GroupHarness/>;
  if (view==='windows') return <PopOutSurface title="Tutor">{({button})=><div>{button}
    <textarea aria-label="Write your answer"/></div>}</PopOutSurface>;
  if (view==='routine') return <RoutineStarter value={prefillRoutine('?new=1&name=Library&site=library.example.org&day=1')!}
    cancel={()=>{}} save={plan=>entries.set('draft',plan)}/>;
  return <TasksView tasks={view==='tasks'?tasks:[]}/>;
}

const lineQueryClient=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity},mutations:{retry:false}}});
createRoot(document.getElementById('app')!).render(<QueryClientProvider client={lineQueryClient}><MemoryRouter initialEntries={['/browser']}>
  <Screen/><CallPort.Provider value={view==='call'||view==='setup'?standIn(view==='call'):undefined}>
    <LineFrame/>
  </CallPort.Provider>
</MemoryRouter></QueryClientProvider>);
