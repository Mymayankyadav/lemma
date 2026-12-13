import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {PathSectionRows} from '../../../src/features/project/v7/PathSectionRows';
it('opens counted Path sections and only shows Exam when configured',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),open=vi.fn();
 try{
  await act(async()=>root.render(<PathSectionRows sessions={2} sources={4} cards={17} exam={false} onOpen={open}/>));
  expect([...host.querySelectorAll('button')].map(button=>button.textContent)).toEqual(['Sessions2','Sources4','Cards17']);
  await act(async()=>host.querySelectorAll('button')[1].click());
  expect(open).toHaveBeenCalledWith('Sources');
  await act(async()=>root.render(<PathSectionRows sessions={2} sources={4} cards={17} exam onOpen={open}/>));
  const exam=[...host.querySelectorAll('button')].find(button=>button.textContent==='Exam')!;
  expect(exam).toBeTruthy();await act(async()=>exam.click());
  expect(open).toHaveBeenCalledWith('Exam');
 }finally{await act(async()=>root.unmount());host.remove();}
});
