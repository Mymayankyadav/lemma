import {describe,expect,it} from 'vitest'
import {QueryClient} from '@tanstack/react-query'
import {clearOfflineHandoff,hydrateOfflineSnapshot,isOfflineKey,readOfflineHandoff,snapshotFromClient,stageOfflineHandoff} from '../../../src/lib/offline-cache'

const owner='owner-a',other='owner-b'
const now=Date.now()
const queue={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false}
const keys=[
 ['home'],['projects'],['decks'],['review-items',queue],['cards','',null],
 ['v7-cards',{query:'',state:undefined}],['cards-page',{query:'',offset:0}],
 ['path-review-forecast',1,2],['next-study-due',1,2],['insights',30],
 ['atlas'],['proposals'],['subjects'],['tasks'],
 ['calendar-ranges','live:owner-a:1','2026-12-14','2026-12-15'],
 ['calendar-dues','live:owner-a:1','tasks'],
 ['progress-study','live:owner-a:1','2026-12-14','2026-12-15'],
 ['home','today-day','live',null,owner,1,'2026-12-14','Asia/Kolkata'],
] as const

describe('OS-F10D expanded study snapshot',()=>{
 it('hydrates real query key shapes including infinite card pages, with no network read',async()=>{
  const source=new QueryClient(),restored=new QueryClient()
  try{
   for(const [i,key] of keys.entries()){
    const data=key[0]==='v7-cards'?{pages:[{rows:[{front:'Cached card'}],nextOffset:null}],pageParams:[0]}:{value:i}
    source.setQueryData(key,data,{updatedAt:now})
    stageOfflineHandoff(owner,key,data,now,now)
   }
   expect(snapshotFromClient(source,now,owner).entries).toHaveLength(keys.length)
   expect(await hydrateOfflineSnapshot(owner,restored,now)).toBe(now)
   for(const key of keys)expect(restored.getQueryData(key)).toEqual(source.getQueryData(key))
   expect(restored.getQueryState(keys[0])?.dataUpdatedAt).toBe(now)
  }finally{clearOfflineHandoff(owner);source.clear();restored.clear()}
 })
 it('excludes the workspace, Life, Money, unrecognized filters and another owner’s scoped reads',()=>{
  const client=new QueryClient()
  const blocked=[
   ['home','workspace',owner,1],['life'],['money'],['calendar-ranges','live:owner-b:1','a','b'],
   ['home','today-day','live',null,other,1,'2026-12-14','Asia/Kolkata'],
   ['v7-cards',{query:'',connectorToken:'private'}],['cards','Bearer secret',null],
  ]
  try{
   for(const key of blocked){
    expect(isOfflineKey(key,owner)).toBe(false)
    client.setQueryData(key,{private:'must not persist'},{updatedAt:now})
   }
   const shared={title:'Study'}
   client.setQueryData(['home'],{projects:[shared,shared],life:{mail:'private'},money:{balance:10},todayWorkspace:{commands:['private']}},{updatedAt:now})
   expect(snapshotFromClient(client,now,owner).entries).toEqual([
    {key:['home'],data:{projects:[shared,shared]},savedAt:now},
   ])
   stageOfflineHandoff(owner,['home'],{title:'Owner A'},now,now)
   expect(readOfflineHandoff(other,now)).toBeNull()
   clearOfflineHandoff(owner)
   expect(readOfflineHandoff(owner,now)).toBeNull()
  }finally{clearOfflineHandoff(owner);client.clear()}
 })
})
