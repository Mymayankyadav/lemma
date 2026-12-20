import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {useRouteReadingFocus} from '../../../src/app/v7/useRouteReadingFocus';

let host:HTMLElement,root:Root;
function Screen({path,loading=false}:{path:string;loading?:boolean}){
 useRouteReadingFocus(path,true);
 return loading?<div data-route-fallback="">Loading</div>:<main aria-label="Welcome"><h1>Welcome</h1><button>Continue</button></main>;
}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 vi.useFakeTimers();
 vi.spyOn(HTMLElement.prototype,'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
 host=document.createElement('div');host.id='root';document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.useRealTimers();});

describe('BUG2103 committed route reading focus',()=>{
 it('focuses a warm Welcome heading before the first animation frame',async()=>{
  await act(async()=>root.render(<Screen path="/welcome"/>));
  expect(document.activeElement).toBe(host.querySelector('h1'));
  expect(host.querySelector('h1')?.getAttribute('tabindex')).toBe('-1');
 });
 it('does not take focus from an existing reader control',async()=>{
  const control=document.createElement('button');document.body.append(control);control.focus();
  try{
   await act(async()=>root.render(<Screen path="/welcome"/>));
   expect(document.activeElement).toBe(control);
  }finally{control.remove();}
 });
 it('waits for the committed landmark when the route is still loading',async()=>{
  await act(async()=>root.render(<Screen path="/welcome" loading/>));
  expect(document.activeElement).toBe(document.body);
  await act(async()=>root.render(<Screen path="/welcome"/>));
  await act(async()=>{await vi.runAllTimersAsync();});
  expect(document.activeElement).toBe(host.querySelector('h1'));
 });
});
