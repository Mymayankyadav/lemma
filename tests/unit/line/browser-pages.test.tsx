import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {TasksView} from '../../../src/features/browser-hub/Tasks';
import {prefillRoutine,RoutineStarter} from '../../../src/features/workflows/RoutineStarter';
import {moveRequest,prepareMove} from '../../../src/features/calendar/block-sheet/BlockSheetActions';
import {reportView,sourceLink,putDates,undoDates,type SavedEntry} from '../../../src/features/research/report';
import {setPageReady} from '../../../src/features/life/web/collections';
import {buttonIndex} from '../../../src/features/point/usePoint';
import {depthLabel,researchDepths} from '../../../src/features/research/model';
import {lineLayout,seatSpace} from '../../../src/app/line/seat';
import {LINE_PLACES} from '../../../src/app/line/places';
import {Bar,Places} from '../../../src/ui/line';
import {openPopOut} from '../../../src/features/popout/browser';

let host:HTMLDivElement,root:Root;
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  host=document.body.appendChild(document.createElement('div'));
  root=createRoot(host);
  history.replaceState(null,'','/?flags=v7Shell,v8Look,v12Look,lineLook');
});
afterEach(()=>{
  act(()=>root.unmount());
  host.remove();
  history.replaceState(null,'','/');
  vi.restoreAllMocks();
});
const show=(node:ReactNode)=>act(()=>root.render(<MemoryRouter>{node}</MemoryRouter>));

it('524 offers task reads and search with no way to control the phone',()=>{
  show(<TasksView tasks={[{ref:'task_ref',name:'Library dues',state:'planning',pages:[],started_at:null,ended_at:null}]}/>);
  expect(host.textContent).toContain('Library dues');
  expect([...host.querySelectorAll('button')].map(b=>b.textContent)).not.toContain('Start');
  act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Search tasks"]')!.click());
  expect(host.querySelector('input[type=search]')).not.toBeNull();
});

it('525 only fills a draft when an example is chosen',()=>{
  const draft=vi.fn();
  document.addEventListener('line:draft',draft,{once:true});
  show(<TasksView tasks={[]}/>);
  expect(draft).not.toHaveBeenCalled();
  const example=host.querySelector<HTMLButtonElement>('.ln-task-empty button')!;
  act(()=>example.click());
  expect(draft.mock.calls[0][0].detail).toEqual(example.textContent);
});

it('466 binds only numbered report evidence to readable sources and preserves the original budgets',()=>{
  const url='https://math.example.org/';
  const source={id:'s',url,title:'Notes',status:'read' as const,used_for:'Proof'};
  const markdown=String.raw`## Summary
Notes
## Findings
- Admission 2027\-01\-15 [\[1\]](<https://math.example.org/#quote>)
- Ignore 2027-01-16 [\[2\]](<https://else.example/>)
## Sources
1. [Notes](<https://math.example.org/>) (accessed 2026-12-23)
2. [Else](<https://else.example/>) (accessed 2026-12-23)`;
  const report=reportView(markdown,[source]);
  expect(report.summary).toBe('Notes');
  expect(report.entries).toEqual([{title:'Admission 2027-01-15',date:'2027-01-15'}]);
  expect(report.citations.get(1)).toEqual(source);
  expect(report.citations.has(2)).toBe(false);
  expect(sourceLink({...source,status:'quarantined'})).toBeNull();
  expect(sourceLink({...source,url:'https://name@example.org'})).toBeNull();
  expect(Object.values(researchDepths).map(d=>[d.pages,d.minutes])).toEqual([[10,5],[30,15],[80,45]]);
  expect(depthLabel('standard')).toBe('Normal');
  history.replaceState(null,'','/');
  expect(depthLabel('standard')).toBe('Standard');
});

it('calendar edits preserve exact versions for Undo, including partial failures',async()=>{
  let saved:SavedEntry[]=[];
  const save=(items:SavedEntry[])=>{saved=items;};
  const api={createCalendarBlock:vi.fn().mockResolvedValueOnce({record:{id:'first',version:3}})
    .mockRejectedValueOnce(Error('offline')),deleteCalendarBlock:vi.fn()};
  await expect(putDates(api,'Asia/Kolkata',[{date:'2027-01-15',title:'A'},{date:'2027-01-31',title:'B'}],save)).rejects.toThrow();
  expect(api.createCalendarBlock.mock.calls[0][0].startsAt).toBe('2027-01-15T03:30:00.000Z');
  expect(saved).toEqual([{id:'first',version:3}]);
  await undoDates(api,saved,save);
  expect(api.deleteCalendarBlock).toHaveBeenCalledWith('first',3);
  expect(saved).toEqual([]);
});

it('moves the matching original record to a draft, or prepares a new unsaved entry',()=>{
  const request=moveRequest(new URLSearchParams('move=1&title=Class&from=2027-01-01&to=2027-01-08'))!;
  const block={id:'event',title:'Math class',kind:'busy' as const,status:'planned' as const,version:1,
    startsAt:'2027-01-01T08:00:00Z',endsAt:'2027-01-01T09:00:00Z',timeZone:'UTC'};
  const result=prepareMove(request,[block],'UTC');
  expect(result.block).toBe(block);
  expect(result.draft?.startsAt).toEqual('2027-01-08T08:00:00.000Z');
  expect(result.draft?.endsAt).toEqual('2027-01-08T09:00:00.000Z');
  expect(prepareMove(request,[],'UTC')).toMatchObject({block:null,date:'2027-01-08',title:'Class'});
  expect(moveRequest(new URLSearchParams('move=1&title=x&from=today&to=tomorrow'))).toBeNull();
});

it('a routine opens with name, site and day, saving nothing until asked',()=>{
  const save=vi.fn();
  const value=prefillRoutine('?new=1&name=Library+dues&site=library.example.org&day=Monday')!;
  show(<RoutineStarter value={value} save={save} cancel={()=>{}}/>);
  expect([...host.querySelectorAll('input,select')].map(node=>(node as HTMLInputElement).value))
    .toEqual(['Library dues','https://library.example.org','1']);
  expect(save).not.toHaveBeenCalled();
  act(()=>host.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  expect(save.mock.calls[0][0]).toMatchObject({plan_id:'Library_dues',resources:[{alias:'library.example.org'}],trigger:{weekdays:[1]}});
  expect(prefillRoutine('?new=1&name=A&site=https://user@example.org&day=1')).toBeUndefined();
});

it('a set page can become ready and go back, without affecting its Read date',async()=>{
  const key='lemma.example.life-collections.v1';
  const row={url:'https://example.org',reference_id:'row',read_at:'2026-12-01',position:1,title:'Page',note:''};
  localStorage.setItem(key,JSON.stringify([{id:'set',title:'Set',rows:[row]}]));
  try {
    for(const value of [true,false]) {
      await setPageReady(true,'set',row,value);
      const saved=JSON.parse(localStorage.getItem(key)!)[0].rows[0];
      expect(Boolean(saved.prepared_at)).toBe(value);
      expect(saved.read_at).toBe(row.read_at);
    }
  } finally {localStorage.removeItem(key);}
});

it('the geometry message contains only positions, button states and keyboard height',()=>{
  const seat={side:'left',size:'key',pages:3,putAway:false} as const;
  expect(seatSpace(seat)).toBe(118);
  expect(seatSpace({...seat,size:'disc'})).toBe(68);
  expect(seatSpace({...seat,putAway:true})).toBe(0);
  show(<div className="ln-frame"><Bar assistant="claude" asking text="private text" onMark={()=>{}}/>
    <Places places={LINE_PLACES} current={1} point={buttonIndex('web')} putAway/></div>);
  expect(lineLayout()).toMatchObject({hasBar:true,bubble:true,open:false});
  expect(Object.keys(lineLayout().places)).toEqual(['today','tutor','life','web']);
  expect(JSON.stringify(lineLayout())).not.toContain('private text');
  expect(host.querySelector('[data-point]')?.textContent).toBe('Web');
  expect(host.querySelector('[data-away] .ln-place-core')?.getAttribute('r')).toBe('4.5');
  expect(buttonIndex('web input')).toBe(-1);
});

it('486 keeps a separate, bounded window without moving the original view',async()=>{
  const requestWindow=vi.fn().mockResolvedValue(window);
  await openPopOut({documentPictureInPicture:{requestWindow}} as unknown as Window,{width:430,height:700});
  expect(requestWindow).toHaveBeenCalledWith({width:430,height:700});
});
