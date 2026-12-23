import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {expect,it,vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {usePoint} from '../../../src/features/point/usePoint';
import {LINE_PLACES} from '../../../src/app/line/places';
import {Places} from '../../../src/ui/line/Places';

const rpc=vi.hoisted(()=>vi.fn());
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc})}));
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}));

function View() {
  const {target,acknowledge}=usePoint();
  return <Places current={0} point={target}
    places={LINE_PLACES.map((p,i)=>({...p,onClick:()=>acknowledge(i)}))}/>;
}

it('a named suggestion highlights only the intended button until its owner taps, and unknown names do nothing',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const container=document.body.appendChild(document.createElement('div')),root=createRoot(container);
  let button='web';
  rpc.mockImplementation(async(_name,{p_seen})=>({data:p_seen?[]:[{id:'suggestion',button}]}));
  publishAuth({id:'one'});
  try {
    await act(async()=>root.render(<MemoryRouter><View/></MemoryRouter>));
    await act(async()=>{await vi.waitFor(()=>expect(rpc).toHaveBeenCalledWith('life_line_pointer',{p_seen:null}));});
    const target=()=>container.querySelector<HTMLElement>('[data-point]');
    expect(target()?.textContent).toBe('Web');
    await act(async()=>container.querySelectorAll('a')[1].click());
    expect(target()?.textContent).toBe('Web');
    await act(async()=>target()?.click());
    expect(rpc).toHaveBeenLastCalledWith('life_line_pointer',{p_seen:'suggestion'});
    expect(target()).toBeNull();
    button='web .other';
    await act(async()=>publishAuth({id:'two'}));
    expect(target()).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith('life_line_pointer',{p_seen:null});
  } finally {
    act(()=>root.unmount());
    publishAuth(null);
    container.remove();
  }
});
