import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,test,vi} from 'vitest';
import {useTutorPresence} from '../../../src/features/tutor/TutorLayout';

function Status({seenAt}:{seenAt:string}) {
  return <span>{useTutorPresence(seenAt)}</span>;
}

test('a heartbeat between clock ticks keeps the Tutor listening',()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const reactEnvironment=globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  vi.useFakeTimers();
  try {
    act(()=>root.render(<Status seenAt={new Date().toISOString()}/>));
    expect(host.textContent).toBe('Listening');
    act(()=>{vi.advanceTimersByTime(250);});
    act(()=>root.render(<Status seenAt={new Date().toISOString()}/>));
    expect(host.textContent).toBe('Listening');
    act(()=>{vi.advanceTimersByTime(31_000);});
    expect(host.textContent).toBe('Not listening');
  } finally {
    act(()=>root.unmount());
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT=reactEnvironment;
  }
});
