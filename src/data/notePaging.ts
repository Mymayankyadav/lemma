import {authOwner} from './authBoundary';

export type NotePageQuery={limit?:number;cursor?:string|null;query?:string};
type Position={createdAt:string;id:string};
type Table='quick_captures'|'parked_thoughts';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const demoId=/^[\w-]{1,128}$/;
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
function invalid(){return Error('Open Notes again to continue.');}
function position(createdAt:unknown,id:unknown,local:boolean):Position{
 if(typeof id!=='string'||!(local?demoId:uuid).test(id)||typeof createdAt!=='string'||
   !timestamp.test(createdAt)||!Number.isFinite(Date.parse(createdAt)))throw invalid();
 return {createdAt,id};
}

function remainder(value:string){
 const digits=/\.\d{3}(\d{1,3})/.exec(value)?.[1];
 return digits?Number(digits.padEnd(3,'0')):0;
}
/** Date.parse handles explicit UTC offsets but loses the last three digits from PostgreSQL. */
export function newestNoteFirst(a:Position,b:Position){
 return Date.parse(b.createdAt)-Date.parse(a.createdAt)||remainder(b.createdAt)-remainder(a.createdAt)||
  (a.id===b.id?0:a.id>b.id?-1:1);
}

/** Local continuation only. The server gets the authenticated owner's filter
 * and a validated position, never an expression supplied by the caller. */
function openPage(scope:string,local:boolean,{limit=50,cursor,query=''}:NotePageQuery={}){
 if(typeof query!=='string'||query.includes('\0')||query.length>4000)throw invalid();
 const text=query.trim();
 const size=Number.isFinite(limit)?Math.max(1,Math.min(50,Math.trunc(limit))):50;
 let after:Position|undefined;
 if(cursor!=null){
  try{
   const parsed:unknown=JSON.parse(cursor);
   if(!Array.isArray(parsed)||parsed.length!==4||parsed[0]!==scope||parsed[1]!==text)throw invalid();
   after=position(parsed[2],parsed[3],local);
  }catch{throw invalid();}
 }
 function next(items:Position[],remaining:number){
  const last=items.at(-1);
  if(!last||remaining<=items.length)return null;
  const {createdAt,id}=position(last.createdAt,last.id,local);
  return JSON.stringify([scope,text,createdAt,id]);
 }
 return {size,text,after,next};
}

export function demoNotePage<T extends Position&{status:string}>(table:Table,rows:T[],words:(item:T)=>string,query?:NotePageQuery){
 const {size,text,after,next}=openPage('demo/'+table,true,query);
 const term=text.toLowerCase();
 const open=rows.filter(item=>item.status==='open'&&words(item).toLowerCase().includes(term)).sort(newestNoteFirst);
 const remaining=after?open.filter(item=>newestNoteFirst(item,after)>0):open;
 const items=structuredClone(remaining.slice(0,size));
 return {items,total:open.length,nextCursor:next(items,remaining.length)};
}

export async function liveNotePage<T extends Position>(table:Table,read:(row:Record<string,unknown>)=>T,query?:NotePageQuery){
 const user=authOwner();
 if(!user)throw Error('Sign in to open Notes.');
 const {getMoneyOwnerSession}=await import('./money/session');
 const session=await getMoneyOwnerSession();
 if(session.owner!==user||!session.sessionId)throw Error('The signed-in account changed.');
 session.assertCurrent();
 const scope=[table,user,session.generation,session.sessionId].join('/');
 const {size,text,after,next}=openPage(scope,false,query);
 function rows(head=false){
  const base=session.client.from(table).select('*',{count:'exact',head}).eq('user_id',user).eq('status','open');
  // PostgreSQL's literal prefix quotes the entire string, including %, *, parentheses and backslashes.
  return text?base.regexIMatch(table==='quick_captures'?'body':'text','***='+text):base;
 }
 const page=rows();
 if(after)page.or('created_at.lt.'+after.createdAt+',and(created_at.eq.'+after.createdAt+',id.lt.'+after.id+')');
 const result=await page.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(size);
 session.assertCurrent();
 if(result.error||!result.data||result.count===null)throw Error('Could not load Notes.');
 const items=result.data.map(row=>{
  if(row.user_id!==user||row.status!=='open')throw Error('Could not load Notes.');
  const value=read(row);
  // Keep exact instants even when an older adapter returns a millisecond timestamp.
  return {...value,...position(row.created_at,value.id,false)};
 });
 const nextCursor=next(items,result.count);
 if(!after)return {items,total:result.count,nextCursor};
 const total=await rows(true);
 session.assertCurrent();
 if(total.error||total.count===null)throw Error('Could not count Notes.');
 return {items,total:total.count,nextCursor};
}
