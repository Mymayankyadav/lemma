import {newestNoteFirst,type NotePageQuery} from '../../../data/notePaging'
import type {ParkedThought,ThoughtApi} from '../../../data/parked-thoughts/contract'
import type {QuickCapture,QuickCaptureApi} from '../../../data/quick-captures/contract'
import {captureNote,thoughtNote,type KeptNote} from './keptNotes'

const size=50
type Reply<T>={items:T[];total:number;nextCursor:string|null}
type Buffer<T>={items:T[];total:number;cursor?:string|null}
type Read<T>=(query:NotePageQuery)=>Promise<Reply<T>>
type Result={items:KeptNote[];hasMore:boolean;total:number}
const empty=<T>():Buffer<T>=>({items:[],total:0})

/** A single owner and search own both cursors. Stage both reads before
 * consuming either buffer, so retry never skips half a page. */
export function createNotePages(thoughts:ThoughtApi,captures:QuickCaptureApi,current:()=>boolean,
  now:()=>Date,zone:string,query=''){
  let parked=empty<ParkedThought>(),saved=empty<QuickCapture>()
  const emitted=new Set<string>()
  function assertCurrent(){
    if(current())return
    parked=empty()
    saved=empty()
    emitted.clear()
    throw Error('Reopen your notes.')
  }
  async function fill<T extends {id:string}>(source:string,from:Buffer<T>,read?:Read<T>){
    if(!read)throw Error('Reopen your notes.')
    const items=from.items.slice()
    let {total,cursor}=from
    const cursors=new Set<string>()
    while(items.length<size&&cursor!==null){
      assertCurrent()
      if(cursor){
        if(cursors.has(cursor))throw Error('Could not load the next notes.')
        cursors.add(cursor)
      }
      const page=await read({cursor,limit:size-items.length,query})
      assertCurrent()
      for(const item of page.items){
        if(!emitted.has(source+item.id)&&!items.some(row=>row.id===item.id))items.push(item)
      }
      total=page.total
      cursor=page.nextCursor
      if(cursor!==null&&(!cursor||!page.items.length))throw Error('Could not load the next notes.')
    }
    return {items,total,cursor}
  }
  async function load():Promise<Result>{
    assertCurrent()
    const [a,b]=await Promise.all([
      fill('thought:',parked,thoughts.listRecentThoughts?.bind(thoughts)),
      fill('capture:',saved,captures.listOpenPage?.bind(captures)),
    ])
    assertCurrent()
    const at=now()
    const items=[...a.items.map(row=>thoughtNote(row,at,zone)),...b.items.map(row=>captureNote(row,at,zone))]
      .sort(newestNoteFirst).slice(0,size)
    for(const item of items)emitted.add(item.id)
    parked={...a,items:a.items.filter(row=>!emitted.has('thought:'+row.id))}
    saved={...b,items:b.items.filter(row=>!emitted.has('capture:'+row.id))}
    const hasMore=!!(parked.items.length||saved.items.length||a.cursor||b.cursor)
    return {items,hasMore,total:a.total+b.total}
  }
  let tail=Promise.resolve()
  return {next(){
    const page=tail.then(load)
    tail=page.then(()=>{},()=>{})
    return page
  }}
}
