import {act,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {LineBar} from '../../../src/features/search/line/useBar';
import {blank} from '../../../src/app/line/barText';
import {actions} from '../../../src/actions';
import {drafts} from '../../../src/actions/drafts';
import * as voice from '../../../src/platform/voice';
import {readForBar,preview} from '../../../src/features/search/line/readingWords';

let host:HTMLElement,root:Root,client:QueryClient;
const ask=vi.fn(),listen=vi.fn<()=>Promise<string|null>>();
const now='2026-12-23T04:11:00Z';
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook');
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  vi.setSystemTime(new Date(now));
  host=document.body.appendChild(document.createElement('div'));
  root=createRoot(host);
  client=new QueryClient({defaultOptions:{queries:{retry:false,enabled:false,gcTime:Infinity}}});
  vi.spyOn(drafts,'list').mockResolvedValue([]);
  vi.spyOn(drafts,'save').mockResolvedValue(undefined);
  vi.spyOn(drafts,'forget').mockResolvedValue(undefined);
  vi.spyOn(actions.note,'run').mockResolvedValue({message:'Kept',undo:null});
  ask.mockReset();listen.mockReset();
});
afterEach(()=>{
  act(()=>root.unmount());host.remove();client.clear();
  vi.restoreAllMocks();vi.useRealTimers();
  localStorage.clear();sessionStorage.clear();history.replaceState({},'','/');
});
function View({text,privatePage}:{text:string;privatePage:boolean}) {
  const [value,update]=useState({...blank,text,open:true,touched:true});
  return <LineBar page="/" frame={{onMark:ask,tone:privatePage?'private':'default'}} ask={ask} value={value} update={update}/>;
}
async function render(text='',available=true,privatePage=false) {
  vi.spyOn(voice,'useNativeVoice').mockReturnValue({available,listen});
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter>
    <View text={text} privatePage={privatePage}/></MemoryRouter></QueryClientProvider>));
  await clock();
}
const clock=()=>act(async()=>{await vi.advanceTimersByTimeAsync(150);});
const field=()=>host.querySelector('textarea')!;
const named=(words:string)=>host.querySelector<HTMLButtonElement>('button[aria-label="'+words+'"]');
const click=async(words:string)=>{await act(async()=>named(words)!.click());await clock();};
const enter=()=>act(async()=>{
  field().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  await vi.dynamicImportSettled();
});
it('inserts at the caret, describes whose words they are and waits for the button',async()=>{
  listen.mockResolvedValue('the');
  await render('note take book');
  field().setSelectionRange(10,10);
  await click('Say it');
  expect(host.querySelector('[role=dialog]')?.textContent).toContain('Android listens, not Lemma.');
  expect(listen).not.toHaveBeenCalled();
  await click('Speak');
  expect(listen).toHaveBeenCalledTimes(1);
  expect(field().value).toBe('note take the book');
  expect(field().selectionEnd).toBe(13);
  expect(host.textContent).toContain('Android wrote this from your voice');
  expect(host.textContent).toContain('Look it over, then press the button');
  await enter();
  expect(actions.note.run).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
  await act(async()=>{
    host.querySelector<HTMLButtonElement>('.ln-bar-action')!.click();
    await vi.dynamicImportSettled();
  });
  expect(actions.note.run).toHaveBeenCalledOnce();
});
it('offers the explanation on the first three opens and every empty line, preserving words on cancellation',async()=>{
  listen.mockResolvedValue(null);
  await render('note draft');
  for (const action of ['Close','Type instead','Speak']) {
    await click('Say it');
    expect(host.querySelector('[role=dialog]')).toBeTruthy();
    await click(action);
    expect(field().value).toBe('note draft');
  }
  await click('Say it');
  expect(host.querySelector('[role=dialog]')).toBeNull();
  expect(listen).toHaveBeenCalledTimes(2);
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),'');
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  await click('Say it');
  expect(host.querySelector('[role=dialog]')).toBeTruthy();
  expect(actions.note.run).not.toHaveBeenCalled();
});
it('keeps unrecognised words available and typing changes the source back to typed',async()=>{
  listen.mockResolvedValue('kettel');
  await render();
  await click('Say it');await click('Speak');
  expect(field().value).toBe('kettel');
  await enter();
  expect(ask).not.toHaveBeenCalled();
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),'note kettle');
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  await clock();await enter();
  expect(actions.note.run).toHaveBeenCalledOnce();
});
it('shows no microphone without a speech window or on a private page',async()=>{
  await render('note words',false);
  expect(named('Say it')).toBeNull();
  await render('note words',true,true);
  expect(named('Say it')).toBeNull();
  expect(listen).not.toHaveBeenCalled();
});
it('reads the spoken pair with the same half-hour lead as the task reminder',()=>{
  const input={page:'/',zone:'Asia/Kolkata',clock:now,source:'said',known:{money:{enabled:true,locked:false},
    accounts:[{id:'cash',kind:'cash',label:'Cash'}]}} as const;
  const reading=readForBar('chai forty cash, and remind me to call the library before six',input);
  expect(preview(reading,input).rows[1]).toMatchObject({title:'6:00',detail:'Call the library, reminder at 5:30'});
});
