import {act, useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {createMemoryRouter, RouterProvider} from 'react-router'
import {expect,test,vi,beforeEach} from 'vitest'
import AppShell from '../../../src/app/AppShell'

// N102: v6Shell defaults on; this suite covers the legacy (flag-off) screen.
beforeEach(()=>{window.history.replaceState(null,'','/?flags=-v6Shell');});
const motionPreference=vi.hoisted(()=>({reduce:false}))
vi.mock('motion/react',async importOriginal=>({...await importOriginal<typeof import('motion/react')>(),useReducedMotion:()=>motionPreference.reduce}))
vi.mock('../../../src/ui/Ground',()=>({Ground:()=>null}))
vi.mock('../../../src/app/TabBar',()=>({default:()=>null}))
vi.mock('../../../src/app/DemoChip',()=>({default:()=>null}))

test.each([false,true])('incoming route mounts once through exit (reduced motion: %s)',async(reduce)=>{
 motionPreference.reduce=reduce
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})
 let mounts=0,unmounts=0
 function Editor(){
  const [text,setText]=useState('')
  useEffect(()=>{mounts++;return()=>{unmounts++}},[])
  return <input aria-label="Study note" value={text} onChange={e=>setText(e.target.value)}/>
 }
 const router=createMemoryRouter([{element:<AppShell/>,children:[
  {path:'/',element:<p>Home</p>},{path:'/editor',element:<Editor/>},
 ]}])
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 try{
  await act(async()=>root.render(<RouterProvider router={router}/>))
  await act(async()=>{await router.navigate('/editor')})
  // The route may still be entering. Every editor that becomes interactive must
  // be the final editor, rather than a transient copy in the exiting wrapper.
  const observed=host.querySelector('input')
  // Observe the real completed entrance rather than assuming an unloaded worker
  // can schedule both exit and entry frames within 600 ms.
  await vi.waitFor(async()=>{
   await act(async()=>{await new Promise(r=>requestAnimationFrame(r))})
   const incoming=host.querySelector('input')
   expect(incoming).not.toBeNull()
   if(!reduce)expect(incoming!.parentElement!.style.opacity).toBe('1')
  },{timeout:2500,interval:25})
  expect(mounts).toBe(1);expect(unmounts).toBe(0)
  const editor=host.querySelector('input')!
  expect(editor).not.toBeNull()
  if(observed)expect(editor).toBe(observed)
 }finally{await act(async()=>root.unmount());router.dispose();host.remove()}
})
