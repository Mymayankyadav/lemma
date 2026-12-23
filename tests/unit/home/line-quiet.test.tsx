import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {QuietMinute} from '../../../src/features/home/line/Quiet';

const calls=vi.hoisted(()=>({haptic:vi.fn(),wake:vi.fn(),data:vi.fn()}));
vi.mock('../../../src/ui/v7/haptics',()=>({haptic:calls.haptic}));
vi.mock('../../../src/features/focus/v7/deskClock',()=>({useWakeLock:calls.wake}));
vi.mock('../../../src/data',()=>({getApi:calls.data}));
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
const leave=vi.fn();
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks();
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());host.remove();
  delete document.documentElement.dataset.reduceEffects;
  expect(calls.data).not.toHaveBeenCalled();
  vi.useRealTimers();
});
const start=()=>act(()=>root.render(<MemoryRouter><QuietMinute close={leave}/></MemoryRouter>));
const pass=(ms:number)=>act(()=>{vi.advanceTimersByTime(ms);});

it('keeps the display awake only for a minute, vibrates once and leaves four seconds after finishing',()=>{
  start();
  expect(calls.wake).toHaveBeenLastCalledWith(true);
  pass(59999);expect(calls.haptic).not.toHaveBeenCalled();
  pass(1);
  expect(calls.haptic).toHaveBeenCalledExactlyOnceWith('check');
  expect(calls.wake).toHaveBeenLastCalledWith(false);
  expect(host.querySelector('h1')?.textContent).toBe('That was a minute.');
  expect(host.querySelector('p,[aria-pressed]')).toBeNull();
  pass(3999);expect(leave).not.toHaveBeenCalled();
  pass(1);expect(leave).toHaveBeenCalledOnce();
});

it('each choice, including the current one, restarts the minute without saving anything',()=>{
  start();
  for(const index of [1,2,2,0]){
    pass(59000);
    const circle=host.querySelector('.ln-minute');
    act(()=>host.querySelectorAll<HTMLButtonElement>('[aria-pressed]')[index].click());
    expect(host.querySelector('.ln-minute')).not.toBe(circle);
    expect(host.querySelector('h1')?.textContent).toBe(['Follow the line around once.', 'Let the last thing go.', 'Look at one thing near you.'][index]);
  }
  pass(59999);expect(calls.haptic).not.toHaveBeenCalled();
  pass(1);expect(calls.haptic).toHaveBeenCalledOnce();
});

it('uses a complete ring before animation so reduced motion leaves it still and whole',()=>{
  document.documentElement.dataset.reduceEffects='true';
  start();
  const circle=host.querySelector('.ln-minute')!;
  expect(circle.getAttribute('stroke-dashoffset')).toBe('0');
  pass(30000);
  expect(circle.getAttribute('stroke-dashoffset')).toBe('0');
  act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(leave).toHaveBeenCalledOnce();expect(calls.haptic).not.toHaveBeenCalled();
});
