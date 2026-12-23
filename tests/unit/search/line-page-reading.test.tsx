import {act, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter, useLocation} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LineBar} from '../../../src/features/search/line/useBar';
import {type BarText, blank} from '../../../src/app/line/barText';
import {done, useDoneCard} from '../../../src/app/line/doneCard';
import {lines} from '../../../src/data/line/lines';
import {getDayPlanApi, setDayPlanApiForTests} from '../../../src/data/day-plans';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {readDevicePref} from '../../../src/platform/device';
import {morningDefault} from '../../../src/features/home/line/morningLines';

let root:Root, host:HTMLDivElement, client:QueryClient;
const today = '2026-12-23';
beforeEach(() => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState(null,'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook');
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  vi.setSystemTime(new Date(today+'T06:00:00Z'));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient({defaultOptions:{queries:{retry:false,enabled:false,gcTime:Infinity}}});
  setDayPlanApiForTests(createDemoDayPlanApi());
  vi.spyOn(lines,'record').mockImplementation(async row=>[row]);
  vi.spyOn(lines,'undone').mockResolvedValue([]);
});
afterEach(() => {
  act(() => root.unmount());
  done({title:''})();
  client.clear();
  setDayPlanApiForTests(null);
  host.remove();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null,'','/');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function bar(view:string,text:string,source:BarText['source']='typed') {
  function View() {
    const [value,update]=useState<BarText>({...blank,open:true,touched:true,text,source});
    const card = useDoneCard();
    const {pathname,search}=useLocation();
    return <><output>{pathname+search}</output>
      <LineBar value={value} update={update} page={pathname+search} ask={vi.fn()}
        frame={{onMark:vi.fn(),card,onUndo:card?.undo}}/>
    </>;
  }
  return act(async()=>root.render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/?view='+view]}><View/></MemoryRouter>
  </QueryClientProvider>));
}
const field=()=>host.querySelector('textarea')!;
const button=()=>host.querySelector<HTMLButtonElement>('.ln-bar-action')!;
const enter=()=>field().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
const advance=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
const apply=(action:()=>unknown)=>act(async()=>{
  action();
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(0);
});
const plans=async()=> (await getDayPlanApi().listPlans({from:today,through:today})).items;
const undo=()=>apply(()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Undo')!.click());

it('shows the morning reading before a typed Enter, then removes a newly created preference on Undo',async()=>{
  await bar('morning','three lines');
  expect(button().disabled).toBe(true);
  await advance(119);
  expect(button().disabled).toBe(true);
  await advance(1);
  expect(host.textContent).toContain('Three lines from tomorrow on');
  expect(localStorage.getItem('lemma.android.morningLines')).toBeNull();
  await apply(enter);
  expect(readDevicePref('morningLines',morningDefault).short).toBe(true);
  expect(lines.record).toHaveBeenCalledTimes(1);
  await undo();
  expect(localStorage.getItem('lemma.android.morningLines')).toBeNull();
});

it('keeps the timer primary and selecting the aim only previews it until a separate yes',async()=>{
  await bar('aim','25 min');
  expect(host.textContent).toContain('Focus');
  const alt = [...host.querySelectorAll('button')].find(row=>row.textContent==='For today: 25 min')!;
  await act(async()=>alt.click());
  expect(field().value).toBe('25 min');
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  await advance(120);
  expect(host.textContent).toContain('For today: 25 min');
  expect(await plans()).toHaveLength(0);
  expect(lines.record).not.toHaveBeenCalled();
  await apply(()=>button().click());
  expect((await plans())[0].intention).toBe('25 min');
  expect(host.querySelector('output')?.textContent).toBe('/');
  expect(lines.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    parts:[expect.objectContaining({action:'todayAim'})],
  }));
  await undo();
  expect(await plans()).toHaveLength(0);
});

it.each(['pasted','shared','said'] as const)('never saves %s words with Enter alone',async source=>{
  await bar('aim','One proof, slowly',source);
  await advance(120);
  expect(host.textContent).toContain('For today: One proof, slowly');
  await apply(enter);
  expect(await plans()).toHaveLength(0);
  expect(button().disabled).toBe(false);
  await apply(()=>button().click());
  expect((await plans())[0].intention).toBe('One proof, slowly');
  await undo();
});

it('keeps an overlong aim visible and refuses its write',async()=>{
  await bar('aim','अ'.repeat(201));
  await advance(120);
  expect(host.textContent).toContain('200 letters');
  expect(button().disabled).toBe(true);
  expect(await plans()).toHaveLength(0);
});
