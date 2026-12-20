import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {expect,it,vi} from 'vitest';
import V6Header from '../../../src/app/V6Header';
import {useV6HeaderTitleStore} from '../../../src/app/v6Title';

vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{pendingProposals:0}})}));

it('BUG2103 preserves the Atlas heading while its counts arrive and refresh',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const set=useV6HeaderTitleStore.getState().set;
 set('/atlas','Concept map');
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/atlas']}><V6Header pathname="/atlas"/></MemoryRouter>));
  const heading=host.querySelector('h1')!;
  heading.tabIndex=-1;heading.focus();
  for(const subtitle of ['12 concepts · 8 connections','13 concepts · 9 connections',null]){
   await act(async()=>set('/atlas','Concept map',subtitle));
   expect(heading.isConnected).toBe(true);
   expect(host.querySelector('h1')).toBe(heading);
   expect(document.activeElement).toBe(heading);
   expect(host.querySelector('[data-v6-header-subtitle]')?.textContent??null).toBe(subtitle);
  }
 }finally{await act(async()=>root.unmount());host.remove();set(null,null);}
});
