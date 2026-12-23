import {QuickCaptureError,type QuickCapture,type QuickCapturePageQuery} from './contract';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type Position=Pick<QuickCapture,'id'|'createdAt'>;
function position(createdAt:unknown,id:unknown):Position{
 if(typeof id!=='string'||!uuid.test(id)||typeof createdAt!=='string'||
   !timestamp.test(createdAt)||!Number.isFinite(Date.parse(createdAt)))throw invalid();
 // Keep the original microseconds. A Date round trip can skip the next row.
 return {createdAt,id};
}
function invalid(){return new QuickCaptureError('invalid','Open Notes again to continue.');}

/** Local continuation only. The server gets the authenticated owner's filter
 * and a validated position, never a query expression supplied by the caller. */
export function openCapturePage(scope:string,{limit=50,cursor,query=''}:QuickCapturePageQuery={}){
 if(typeof query!=='string'||query.includes('\0')||query.length>4000)throw invalid();
 const text=query.trim();
 const size=Number.isFinite(limit)?Math.max(1,Math.min(50,Math.trunc(limit))):50;
 let after:Position|undefined;
 if(cursor!=null){
  try{
   const parsed:unknown=JSON.parse(cursor);
   if(!Array.isArray(parsed)||parsed.length!==4||parsed[0]!==scope||parsed[1]!==text)throw invalid();
   after=position(parsed[2],parsed[3]);
  }catch{throw invalid();}
 }
 function next(items:QuickCapture[],remaining:number){
  const last=items.at(-1);
  if(!last||remaining<=items.length)return null;
  const {createdAt,id}=position(last.createdAt,last.id);
  return JSON.stringify([scope,text,createdAt,id]);
 }
 return {size,text,after,next};
}

export function newestFirst(a:Position,b:Position){
 return a.createdAt===b.createdAt?(a.id===b.id?0:a.id>b.id?-1:1):a.createdAt>b.createdAt?-1:1;
}
