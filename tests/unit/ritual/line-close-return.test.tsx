import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {Closed} from '../../../src/features/home/line/Closed';
import {CloseView} from '../../../src/features/home/line/CloseView';
import {motionTable} from '../../../src/ui/line/motionTable';
import {screenReaderStatus} from '../../../src/platform/screenReader';

const phone=vi.hoisted(()=>({isNative:vi.fn(),native:vi.fn()}));
vi.mock('../../../src/platform/native',()=>({isNative:phone.isNative}));
vi.mock('../../../src/platform/port',()=>({platformPort:{native:phone.native}}));

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let root:Root,host:HTMLDivElement;
const date='2026-12-23';
const leave=vi.fn(),share=vi.fn();
const show=(reader?:boolean)=>act(()=>root.render(<MemoryRouter><Closed date={date} reader={reader}
  results={{minutes:30,reviews:0,proofs:0,total:1}} tomorrow="" leave={leave} share={share}/></MemoryRouter>));
const pass=(ms:number)=>act(()=>{vi.advanceTimersByTime(ms);});
const fold=motionTable['close.night:k.g'];
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks();
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());host.remove();vi.runOnlyPendingTimers();vi.useRealTimers();
});

it('distinguishes explicit spoken-feedback status from missing, failed and malformed reports',async()=>{
  phone.isNative.mockReturnValue(false);
  expect(await screenReaderStatus()).toBeUndefined();
  expect(phone.native).not.toHaveBeenCalled();
  phone.isNative.mockReturnValue(true);
  phone.native.mockResolvedValueOnce({}).mockRejectedValueOnce(Error('unsupported'));
  expect(await screenReaderStatus()).toBeUndefined();
  expect(await screenReaderStatus()).toBeUndefined();
  for(const enabled of ['false',null,true,false]){
    phone.native.mockResolvedValueOnce({screenReaderStatus:async()=>({enabled})});
    expect(await screenReaderStatus()).toBe(typeof enabled==='boolean'?enabled:undefined);
  }
});

it.each([undefined,true])('keeps the closed day open when reader is %s until Good night',reader=>{
  show(reader);
  pass(60000);
  expect(leave).not.toHaveBeenCalled();
  const button=host.querySelector('button')!;
  expect(button.textContent).toBe('Good night');
  act(()=>button.click());pass(1000);
  expect(leave).toHaveBeenCalledOnce();
});

it('starts the return after eight untouched seconds with an explicit reader-off report',()=>{
  show(false);pass(7999);expect(leave).not.toHaveBeenCalled();
  pass(1);pass(fold.start+fold.ms-1);expect(leave).not.toHaveBeenCalled();
  pass(1);expect(leave).toHaveBeenCalledOnce();
});

it.each([false,undefined])('keeps a touched page open even after a delayed reader-off report from %s',initial=>{
  show(initial);pass(7000);
  act(()=>{host.dispatchEvent(new Event('pointerdown',{bubbles:true}));});
  show(false);pass(60000);
  expect(leave).not.toHaveBeenCalled();
});

it('leaves the loose ends unchanged on the cross',()=>{
  const back=vi.fn(),finish=vi.fn(),choose=vi.fn(),edit=vi.fn(),change=vi.fn();
  act(()=>root.render(<MemoryRouter><CloseView facts={{date,zone:'UTC',rows:[],aim:''}}
    actions={{back,finish,choose,edit,change}}/></MemoryRouter>));
  act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(back).toHaveBeenCalledOnce();
  for(const fn of [choose,finish,change,edit])expect(fn).not.toHaveBeenCalled();
});
