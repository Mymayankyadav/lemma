import {act,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useLocation} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LineBar} from '../../../src/features/search/line/useBar';
import {WaySource} from '../../../src/features/search/line/useWays';
import {rememberOpened} from '../../../src/app/line/opened';
import {blank,type BarText} from '../../../src/app/line/barText';
import {drafts} from '../../../src/actions/drafts';
import {lines} from '../../../src/data/line/lines';
import * as historyRows from '../../../src/features/search/history';
import * as search from '../../../src/features/search/engine';
import type {ProjectSummary} from '../../../src/data/types';

const algebra:ProjectSummary={id:'linear',slug:'linear',title:'Linear Algebra',status:'active',done:0,
  total:0,current:null,lastActivityAt:null,subject:{id:'algebra',name:'Algebra',position:1,glyph:'A',hue:'cyan'},
  cardsCount:0,sessionsCount:0,sourcesCount:0};
let root:Root,host:HTMLDivElement,client:QueryClient;
const ask=vi.fn(),web=vi.fn(),fetcher=vi.fn();
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook,universalSearch,reader');
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  vi.setSystemTime(new Date('2026-12-23T04:11:00Z'));
  ask.mockReset();web.mockReset();fetcher.mockReset();
  vi.spyOn(window,'open').mockImplementation(web);
  vi.stubGlobal('fetch',fetcher);
  vi.spyOn(drafts,'list').mockResolvedValue([]);
  vi.spyOn(drafts,'save').mockResolvedValue(undefined);
  vi.spyOn(drafts,'forget').mockResolvedValue(undefined);
  vi.spyOn(lines,'record').mockImplementation(async row=>[row]);
  vi.spyOn(search,'startSearch');
  vi.spyOn(historyRows,'rememberSearchRow');
  vi.spyOn(historyRows,'rememberBarLine');
  host=document.body.appendChild(document.createElement('div'));
  root=createRoot(host);
  client=new QueryClient({defaultOptions:{queries:{retry:false,enabled:false,gcTime:Infinity}}});
  client.setQueryData(['projects'],[algebra]);
});
afterEach(()=>{
  act(()=>root.unmount());
  host.remove();client.clear();sessionStorage.clear();localStorage.clear();
  history.replaceState({},'','/');
  vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
});
const field=()=>host.querySelector('textarea')!;
const control=(query:string)=>host.querySelector<HTMLButtonElement>(query)!;
const route=()=>host.querySelector('output')!.textContent;
const next=(fn:()=>unknown,ms=0)=>act(async()=>{
  fn();await vi.dynamicImportSettled();await vi.advanceTimersByTimeAsync(ms);
});
const key=(key:string)=>next(()=>field().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})));
const fill=(words:string)=>next(()=>{
  const input=field();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,words);
  input.dispatchEvent(new Event('input',{bubbles:true}));
},180);
const click=(query:string)=>next(()=>control(query).click());

async function show(text:string,asking=false){
  function View(){
    const [value,update]=useState<BarText>({...blank,text,open:true,touched:!!text});
    const {pathname}=useLocation();
    return <WaySource openWeb={web}><output>{pathname}</output>
      <LineBar value={value} update={update} page={pathname} ask={ask} frame={{onMark:ask,connected:'claude',asking}}/>
    </WaySource>;
  }
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><View/></MemoryRouter></QueryClientProvider>));
  await next(()=>{},200);
}

it('offers five places from the first chip and routes nothing on bare Enter',async()=>{
  await show('');
  await click('.ln-write-go');
  expect(field().value).toBe('/');
  expect([...host.querySelectorAll('.ln-way-open')].map(button=>button.getAttribute('data-way')))
    .toEqual(['/today','/tutor','/life','/web','/settings']);
  expect(host.querySelector('.ln-way[data-best]')).toBeNull();
  expect(host.querySelector('.ln-write-input[data-no-action]')).toBeTruthy();
  await key('Enter');
  expect(field().value).toBe('/');
  expect(route()).toBe('/');
});

it('keeps slash words out of search, assistant, network, history and drafts',async()=>{
  await show('/tu');
  await fill('/kettel');
  await key('Enter');
  await click('.ln-bar-mark');
  await next(()=>{},500);
  expect(field().value).toBe('/kettel');
  for(const spy of [search.startSearch,ask,web,fetcher,historyRows.rememberSearchRow,historyRows.rememberBarLine,
    drafts.save,lines.record])expect(spy).not.toHaveBeenCalled();
});

it('keeps focus on the field as an arrow writes a parent and Enter opens that page',async()=>{
  await show('/');
  await click('[aria-label="What is in Tutor"]');
  expect(field().value).toBe('/tutor/');
  expect(control('[data-way="/tutor/linear-algebra"]').getAttribute('aria-label')).toBe('Linear Algebra, /tutor/linear-algebra');
  expect(document.activeElement).toBe(field());
  await key('Enter');
  expect(route()).toBe('/study');
  expect(host.querySelector('.ln-ways')).toBeNull();
});

it('uses left-to-right caret position for Right and the selected row for Enter',async()=>{
  await show('/tu');
  field().setSelectionRange(1,1);
  await key('ArrowRight');
  expect(field().value).toBe('/tu');
  field().setSelectionRange(3,3);
  await key('ArrowRight');
  expect(field().value).toBe('/tutor/');
  await fill('/');
  await key('ArrowDown');
  await key('ArrowDown');
  expect(control('.ln-way[data-current] .ln-way-open').dataset.way).toBe('/tutor');
  await key('ArrowUp');
  expect(control('.ln-way[data-current] .ln-way-open').dataset.way).toBe('/today');
  await key('ArrowDown');
  await key('Enter');
  expect(route()).toBe('/study');
});

it('takes the most recent matching subject above the field and closes with no receipt',async()=>{
  rememberOpened('/p/linear');
  await show('/li');
  expect(control('.ln-way[data-best] .ln-way-open').dataset.way).toBe('/tutor/linear-algebra');
  await key('Enter');
  expect(route()).toBe('/p/linear');
  expect(host.querySelector('.ln-ways,.ln-bar-result')).toBeNull();
  expect(lines.record).not.toHaveBeenCalled();
});

it('inserts a word plus a space before handing a complete command to the ordinary reading',async()=>{
  await show('/tim');
  expect(control('.ln-way-open').dataset.way).toBe('word:timer');
  expect(control('.ln-way-open').textContent).toContain('/timer 25');
  await click('.ln-way-open');
  expect(field().value).toBe('/timer ');
  await fill('/timer 25');
  expect(host.querySelector('.ln-ways')).toBeNull();
  expect(control('.ln-bar-action').textContent).toBe('Start');
});

it('removes the slash only on explicit local search and can instead show all places',async()=>{
  await show('/kettel');
  expect(host.textContent).toContain('No place is called “/kettel”.');
  await click('[data-way="all"]');
  expect(field().value).toBe('/');
  await fill('/kettel');
  expect(search.startSearch).not.toHaveBeenCalled();
  await click('[data-way="search"]');
  expect(field().value).toBe('kettel');
  await next(()=>{},400);
  expect(search.startSearch).toHaveBeenCalled();
});

it('leaves a slash in an answer as an ordinary character',async()=>{
  await show('/tutor/',true);
  expect(field().value).toBe('/tutor/');
  expect(host.querySelector('.ln-ways')).toBeNull();
  expect(route()).toBe('/');
});

it('leaves a slash in the middle of line text alone',async()=>{
  await show('note a/b');
  expect(field().value).toBe('note a/b');
  expect(host.querySelector('.ln-ways')).toBeNull();
  expect(control('.ln-bar-action').textContent).toBe('Keep it');
});
