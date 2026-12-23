import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {FirstDay,firstIdeas} from '../../../src/features/home/line/FirstDay';

afterEach(()=>{vi.unstubAllGlobals();});

it('opens each example in the bar without executing it, and replaces spending when Money is off',()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const go=vi.fn(),write=vi.fn(()=>true);
  const host=document.createElement('div');
  const root=createRoot(host);
  const facts={now:Date.parse('2026-12-23T07:30:00Z'),zone:'UTC',items:[]};
  const actions={go,start:vi.fn(),tick:vi.fn(),keep:vi.fn(),retry:vi.fn()};
  try{
    act(()=>root.render(<MemoryRouter><FirstDay facts={facts} actions={actions} write={write} money/></MemoryRouter>));
    const buttons=host.querySelectorAll<HTMLButtonElement>('nav button');
    expect(buttons.length).toBe(3);
    for(const button of buttons)act(()=>button.click());
    expect(write.mock.calls).toEqual([['seminar at 8 tonight'],['chai 40 cash'],['teach me compactness']]);
    expect(go).not.toHaveBeenCalled();
    write.mockReturnValue(false);
    for(const button of buttons)act(()=>button.click());
    expect(go.mock.calls).toEqual([['/calendar'],['/money'],['/study']]);
    expect(firstIdeas(false)[1]).toEqual({line:'buy graph paper friday',href:'/tasks'});
  }finally{act(()=>root.unmount());}
});
