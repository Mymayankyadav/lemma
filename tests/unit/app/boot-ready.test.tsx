import {act,useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {expect,it,vi} from 'vitest';
import {RouteFallback} from '../../../src/app/RouteError';
import {setSurfaceBeta,surfaceBetaEnabled} from '../../../src/app/surfaceBeta';

it.each([
 {beta:false,title:'Loading screen…'},
 {beta:true,title:'Opening screen…'},
])('hands over the boot heading during layout (Beta testing: $beta)',({beta,title})=>{
 const previousUrl=window.location.href,previousBeta=surfaceBetaEnabled();
 window.history.replaceState(null,'','/?flags=v7Shell,-v7Room');
 setSurfaceBeta(beta);
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.useFakeTimers();

 const host=document.createElement('div'),splash=document.createElement('div');
 splash.className='lemma-splash';
 splash.appendChild(document.createElement('h1')).textContent='Loading Lemma';
 document.body.append(host,splash);
 const root=createRoot(host);
 let headingsAtLayout:(string|null)[]=[];
 function ObserveFallback(){
  useLayoutEffect(()=>{
   headingsAtLayout=Array.from(document.querySelectorAll('h1'))
    .filter(heading=>!splash.inert||!splash.contains(heading))
    .map(heading=>heading.textContent);
  },[]);
  return <RouteFallback/>;
 }

 try{
  act(()=>root.render(<MemoryRouter initialEntries={['/welcome']}><ObserveFallback/></MemoryRouter>));
  expect(headingsAtLayout).toEqual([title]);
  expect(splash.isConnected).toBe(beta);
  if(beta){
   expect(splash.dataset.ready).toBe('true');
   splash.dispatchEvent(new Event('transitionend'));
   expect(splash.isConnected).toBe(false);
  }
 }finally{
  act(()=>root.unmount());
  host.remove();
  splash.remove();
  window.history.replaceState(null,'',previousUrl);
  setSurfaceBeta(previousBeta);
  vi.unstubAllGlobals();
  vi.useRealTimers();
 }
});
