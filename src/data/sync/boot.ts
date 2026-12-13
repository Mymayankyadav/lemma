import type {QueryClient} from '@tanstack/react-query'
import {LemmaError,type LemmaApi} from '../api'

type BootApi=Pick<LemmaApi,'getHome'|'listProjects'|'getDeckTree'>
/** Launch independent canonical reads without waiting for any of them or
 * blocking the first render. A fresh hydrated entry is reused by TanStack. */
export async function prefetchNotebookBoot(client:QueryClient,api:BootApi,current:()=>boolean,includeHome=true):Promise<void>{
 if(!current())return
 const guarded=<T>(read:()=>Promise<T>)=>async()=>{
  if(!current())throw new LemmaError('auth','The notebook account changed.')
  const data=await read()
  if(!current())throw new LemmaError('auth','The notebook account changed.')
  return data
 }
 await Promise.all([
  ...(includeHome?[client.prefetchQuery({queryKey:['home'],queryFn:guarded(()=>api.getHome())})]:[]),
  client.prefetchQuery({queryKey:['projects'],queryFn:guarded(()=>api.listProjects())}),
  client.prefetchQuery({queryKey:['decks'],queryFn:guarded(()=>api.getDeckTree())}),
 ])
}
