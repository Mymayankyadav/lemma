import {act,useLayoutEffect,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useLocation} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LineBar} from '../../../src/features/search/line/useBar';
import {openNotesReading} from '../../../src/features/search/line/noteReadings';
import {blank,registerBar,type BarText} from '../../../src/app/line/barText';
import {done,useDoneCard} from '../../../src/app/line/doneCard';
import {lines} from '../../../src/data/line/lines';
import {drafts} from '../../../src/actions/drafts';
import {actions} from '../../../src/actions';
import {getDemoProfile} from '../../../src/data/mode';
import * as api from '../../../src/data/money/api';
import * as study from '../../../src/data/study';
import * as lock from '../../../src/features/money/appLock';
import * as reveal from '../../../src/features/money/amountReveal';
import * as historyRows from '../../../src/features/search/history';
import * as search from '../../../src/features/search/engine';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {recentSession} from '../../../src/ui/v7/recentScope';
import {dateOf} from '../../../src/ui/line/words';
import {ownerZone} from '../../../src/lib/format';

let root:Root,host:HTMLDivElement,client:QueryClient;
const ask=vi.fn(), web=vi.fn(), fetcher=vi.fn();
let saved:Awaited<ReturnType<typeof drafts.list>>;
let money:ReturnType<typeof createDemoMoneyApi>;
let timer:ReturnType<typeof createDemoStudyApi>;
const now='2026-12-23T04:11:00Z', line='chai 40 cash';
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook,money,moneySupplies');
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  vi.setSystemTime(new Date(now));
  ask.mockReset();web.mockReset();fetcher.mockReset();
  vi.spyOn(window,'open').mockImplementation(web);
  vi.stubGlobal('fetch',fetcher);
  vi.spyOn(historyRows,'rememberSearchRow');
  vi.spyOn(search,'startSearch');
  host=document.body.appendChild(document.createElement('div'));
  root=createRoot(host);
  client=new QueryClient({defaultOptions:{queries:{retry:false,enabled:false,gcTime:Infinity}}});
  saved=[];
  vi.spyOn(drafts,'save').mockImplementation(async row=>{saved=[{...row,parts:[]},...saved.filter(r=>r.id!==row.id)];});
  vi.spyOn(drafts,'list').mockImplementation(async locked=>saved.filter(r=>!locked||!r.money));
  vi.spyOn(drafts,'forget').mockImplementation(async id=>{saved=saved.filter(row=>row.id!==id);});
  vi.spyOn(lines,'record').mockImplementation(async row=>[row]);
  vi.spyOn(lines,'undone').mockResolvedValue([]);
  const snapshot=moneyScreenFixture();
  snapshot.accounts.find(row=>row.kind==='cash')!.label='Cash';
  snapshot.settings.blurAmounts=false;
  money=createDemoMoneyApi({storage:{getItem:()=>JSON.stringify({state:snapshot}),setItem:()=>{}}});
  vi.spyOn(api,'getMoneyApi').mockReturnValue(money);
  vi.spyOn(money,'snapshot');vi.spyOn(money,'command');
  timer=createDemoStudyApi(true);
  vi.spyOn(study,'getStudyApi').mockReturnValue(timer);
  client.setQueryData(['money','demo:'+getDemoProfile(),'snapshot'],snapshot);
});
afterEach(()=>{
  act(()=>root.unmount());
  done({title:''})();
  host.remove();client.clear();
  sessionStorage.clear();localStorage.clear();
  history.replaceState({},'','/');
  vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
});
const field=()=>host.querySelector('textarea')!;
const submit=()=>host.querySelector<HTMLButtonElement>('.ln-bar-action')!;
const control=(words:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent?.includes(words));
const named=(words:string)=>[...host.querySelectorAll<HTMLElement>('[aria-label]')].find(b=>b.getAttribute('aria-label')===words);
const enter=()=>field().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
const clock=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
const click=(fn:()=>unknown)=>act(async()=>{
  fn();await vi.dynamicImportSettled();await vi.advanceTimersByTimeAsync(0);
});
const replace=(text:string)=>click(()=>{
  const input=field();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,
    input.value.slice(0,input.selectionStart)+text+input.value.slice(input.selectionEnd));
  input.dispatchEvent(new Event('input',{bubbles:true}));
});
async function renderBar(text=line,source:BarText['source']='typed',page='/') {
  function View() {
    const [value,update]=useState({...blank,text,source,open:true,touched:true});
    const {pathname}=useLocation();
    const card=useDoneCard();
    useLayoutEffect(()=>registerBar(query=>update({...blank,text:query??'',source:'shared',open:true,touched:true})),[]);
    return <><output>{pathname}</output><LineBar value={value} update={update} page={pathname} ask={ask}
      frame={{onMark:ask,connected:'claude',card,onUndo:card?.undo,onChange:card?.change,undoLabel:card?.undoLabel}}/></>;
  }
  await act(async()=>root.render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[page]}><View/></MemoryRouter></QueryClientProvider>));
  expect(submit().disabled).toBe(true);
  await clock(120);
}

it('edits a selected amount or name in place and exposes the current spoken value',async()=>{
  await renderBar();
  expect(submit().textContent).toBe('Log it');
  await click(()=>named('Amount, 40, change')!.click());
  expect(field().value.slice(field().selectionStart,field().selectionEnd)).toBe('40');
  await replace('75');await clock(120);
  expect(field().value).toBe('chai 75 cash');
  expect(named('Amount, 75, change')).toBeTruthy();
  expect(named('Amount, 40, change')).toBeUndefined();
  await click(()=>control('Chai')!.click());
  await replace('tea');await clock(120);
  expect(named('What, tea, change')).toBeTruthy();
  await click(()=>control('Today')!.click());
  await click(()=>control('Yesterday')!.click());await clock(120);
  expect(field().value).toBe('tea 75 cash yesterday');
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  expect(money.command).not.toHaveBeenCalled();
});

it('permits the visible Money web row only on a direct tap and never remembers or sends it',async()=>{
  await renderBar();
  expect(control('Search the web')).toBeTruthy();
  await click(()=>host.querySelector<HTMLButtonElement>('.ln-bar-mark')!.click());
  expect([ask,web,fetcher,search.startSearch,money.snapshot,money.command].every(f=>!vi.mocked(f).mock.calls.length)).toBe(true);
  await click(()=>control('Search the web')!.click());
  expect(web).toHaveBeenCalledExactlyOnceWith(search.webSearchUrl(line),'_blank','noopener,noreferrer');
  expect(historyRows.rememberSearchRow).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});

it.each(['locked','hidden','blurred'])('forbids web and assistant actions with %s Money',async state=>{
  if (state==='locked') {
    vi.spyOn(lock,'isMoneyLocked').mockReturnValue(true);
    vi.spyOn(lock,'useMoneyLocked').mockReturnValue(true);
  } else {
    const snapshot=await money.snapshot();
    snapshot.settings.blurAmounts=true;
    client.setQueryData(['money','demo:'+getDemoProfile(),'snapshot'],snapshot);
    vi.spyOn(reveal,'useAmountsRevealed').mockReturnValue(state==='blurred');
  }
  await renderBar();
  expect(control('Search the web')).toBeUndefined();
  if (state==='locked') expect(submit().textContent).toBe('Unlock');
  await click(()=>host.querySelector<HTMLButtonElement>('.ln-bar-mark')!.click());
  expect(ask).not.toHaveBeenCalled();expect(web).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});
it('rechecks the Money lock at the moment a previously visible web row is chosen',async()=>{
  await renderBar();
  const row=control('Search the web')!;
  vi.spyOn(lock,'isMoneyLocked').mockReturnValue(true);
  await click(()=>row.click());
  expect(web).not.toHaveBeenCalled();
});

it('keeps an unfinished payment only on the phone and restores it on Undo',async()=>{
  await renderBar();
  await click(()=>control('Keep it for later')!.click());
  expect(saved).toMatchObject([{text:line,kept:true,money:true}]);
  expect(lines.record).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
  expect(money.command).not.toHaveBeenCalled();expect(money.snapshot).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Kept for later');
  await click(()=>control('Undo')!.click());
  expect(field().value).toBe(line);
  expect(saved.every(row=>!row.kept)).toBe(true);
});

it('supports Change in the receipt window, then refreshes all the marks',async()=>{
  await renderBar();await click(enter);
  expect(host.textContent).toContain('₹40 for chai, cash');
  expect(money.command).toHaveBeenCalledTimes(1);
  await click(()=>control('Change')!.click());await clock(120);
  expect(money.command).toHaveBeenCalledTimes(2);
  expect(field().value).toBe(line);
  expect(named('Amount, 40, change')).toBeTruthy();
});
it('uses Open at the Money deadline and takes the owner to the recorded entry',async()=>{
  await renderBar();await click(enter);await clock(4999);
  expect(control('Undo')).toBeTruthy();
  await clock(1);
  expect(control('Undo')).toBeUndefined();
  await click(()=>control('Open')!.click());
  expect(host.querySelector('output')?.textContent).toMatch(/^\/money\/spend\/e\//);
  expect(money.command).toHaveBeenCalledTimes(1);
});
it('disappears after eight seconds without reversing a payment',async()=>{
  await renderBar();await click(enter);await clock(7999);
  expect(host.textContent).toContain('₹40 for chai, cash');
  await clock(1);
  expect(host.textContent).not.toContain('₹40 for chai, cash');
  expect(money.command).toHaveBeenCalledTimes(1);
});

it('keeps an operation id after a failed write and never retries on Enter alone',async()=>{
  vi.mocked(money.command).mockRejectedValueOnce(Error('lost reply'));
  await renderBar();await click(enter);
  expect(host.textContent).toContain('Nothing was changed. Your line is still here.');
  expect(field().value).toBe(line);
  await click(enter);
  expect(money.command).toHaveBeenCalledTimes(1);
  await click(()=>control('Try again')!.click());
  const ids=vi.mocked(money.command).mock.calls.map(([entry])=>entry.operationId);
  expect(ids).toHaveLength(2);expect(ids[0]).toBeTruthy();expect(ids[0]).toBe(ids[1]);
});

it('omits and restores both actions without exposing a grant, and undoes the group once',async()=>{
  await renderBar('chai 40 cash, 25 min');
  expect(control('Give the rest')).toBeUndefined();
  expect(submit().textContent).toBe('Do both');
  await click(()=>named('Leave this one out')!.click());await clock(120);
  expect(submit().textContent).toBe('Start');
  expect(named('Amount, 40, change')).toBeUndefined();
  await click(()=>named('Bring this one back')!.click());await clock(120);
  expect(submit().textContent).toBe('Do both');
  await click(()=>submit().click());
  expect(host.textContent).toContain('2 things done');
  expect(await timer.activeStudyEntry()).toBeTruthy();
  expect(money.command).toHaveBeenCalledTimes(1);
  await click(()=>control('Undo')!.click());
  expect(host.textContent).toContain('Taken back');
  expect(await timer.activeStudyEntry()).toBeNull();
  expect(money.command).toHaveBeenCalledTimes(2);
  expect(ask).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});
it('offers Open in place of an unsafe reversal when an entry was changed',async()=>{
  await renderBar();await click(enter);
  vi.mocked(money.command).mockRejectedValueOnce(Error('changed'));
  await click(()=>control('Undo')!.click());
  expect(host.textContent).toContain('This changed in the meantime. Look at it?');
  await click(()=>control('Open')!.click());
  expect(host.querySelector('output')?.textContent).toMatch(/^\/money\/spend\/e\//);
});
it('uses Neither for a note reading, not a premature change, and × clears the field',async()=>{
  const rows=['Seminar','Work'].map((title,index)=>({id:String(index),title,version:1,
    startsAt:'2026-12-23T14:30:00Z',endsAt:'2026-12-23T15:30:00Z'}));
  client.setQueryData(['calendar','bar',recentSession(),dateOf(now,ownerZone())],rows);
  vi.spyOn(actions.note,'run');
  await renderBar('move it to 9');
  await click(enter);
  expect(field()).toBeNull();
  await click(()=>control('Neither')!.click());
  expect(field().value).toBe('note move it to 9');
  expect(actions.note.run).not.toHaveBeenCalled();
  await click(()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),'move it to 9');
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  await clock(120);await click(enter);
  await click(()=>named('Clear the line')!.click());
  expect(host.querySelector('.ln-bar-field')).toBeTruthy();
  expect(lines.record).not.toHaveBeenCalled();
});

it('never offers Money as a web search when the feature is off',async()=>{
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook,-money');
  await renderBar();
  expect(control('Search the web')).toBeUndefined();
  expect(control('Log it')).toBeUndefined();
  expect(web).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});

it('moves the end time with the minute and offers a real calendar preview before saving',async()=>{
  await renderBar('25 min');
  const end=()=>host.querySelector('.ln-reading-pair[data-clock] span')?.textContent;
  const before=end();
  expect(before).toContain('ends at');
  await clock(60_000);
  expect(end()).not.toBe(before);
  expect(control('Only open')).toBeUndefined();
  const save=vi.spyOn(timer,'createCalendarBlock');
  const find=control('Find 25 minutes tomorrow instead')!;
  await click(()=>find.click());await clock(120);
  expect(host.textContent).toContain('Focus, tomorrow until');
  expect(submit().textContent).toBe('Add it');
  expect(save).not.toHaveBeenCalled();
  await click(()=>submit().click());
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({title:'Focus',kind:'study'}));
});

it('opens notebook suggestions as editable pasted steps without saving them on Enter',async()=>{
  const save=vi.spyOn(actions.taskAdd,'run');
  await renderBar('note check the outline','typed','/more/notebook');
  const text='todo: Ask the librarian\ntodo: Read the last chapter';
  await click(()=>expect(openNotesReading(text)).toBe(true));
  await clock(120);
  expect(field().value).toBe(text);
  expect(host.textContent).toContain('Two steps from your text');
  expect(host.textContent).toContain('Nothing runs before you say yes.');
  expect(host.querySelectorAll('[aria-label="Leave this one out"]')).toHaveLength(2);
  await click(enter);
  expect(save).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
  expect(field().value).toBe(text);
});

it('keeps a first debt in the field offline without an account write or an automatic retry',async()=>{
  const connected=vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  const debt='Arjun owes 400';
  await renderBar(debt);
  expect(submit().textContent).toBe('This needs a connection.');
  expect(submit().disabled).toBe(true);
  await click(enter);
  expect(field().value).toBe(debt);
  expect(money.command).not.toHaveBeenCalled();
  connected.mockReturnValue(true);
  await click(()=>window.dispatchEvent(new Event('online')));
  await clock(120);
  expect(field().value).toBe(debt);
  expect(submit().disabled).toBe(false);
  expect(money.command).not.toHaveBeenCalled();
});
