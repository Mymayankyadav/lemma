import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import './fixtures/edge-imports.mjs'
const {readNotificationRecords}=await import('../../../supabase/functions/mcp/tools/notification-read.ts')
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('many-records')
 for(let first=1;first<=10052;first+=100)await f.q("insert into notify_holds(user_id,scope,\"until\") select $1,'study-'||lpad(i::text,5,'0'),now()+interval '1 day' from generate_series($2::int,$3::int) i",[owner,first,Math.min(10052,first+99)])
 const c={userId:owner,db:{from:table=>{
  if(table!=='notify_holds')throw Error(table)
  let ownerFilter
  const query={select:()=>query,eq:(k,v)=>{if(k!=='user_id')throw Error(k);ownerFilter=v;return query},order:()=>query,range:async(first,last)=>{
   const rows=await f.q('select scope,"until",created_at,version,count(*)over()::int as total from notify_holds where user_id=$1 order by scope offset $2 limit $3',[ownerFilter,first,last-first+1])
   return {data:rows,count:rows[0].total,error:null}
  }}
  return query
 }}}
 let cursor=null,returned=0,count=null,page=0
 for(;;){
  page++
  let result
  try{result=JSON.parse(await readNotificationRecords(c,{what:'notify_holds',limit:50,...(cursor?{cursor}:{})},'get'))}catch(e){
   console.log(JSON.stringify({page,returned,total:count,remaining:count-returned,forwardedIssuedCursor:true,error:e.message}));break
  }
  count=result.total;returned+=result.items.length;cursor=result.nextCursor
  if(page===1||page>=200)console.log(JSON.stringify({page,returned,total:count,issuedNext:Boolean(cursor),first:result.items[0].scope,last:result.items.at(-1).scope}))
  if(!cursor)break
 }
 assert.equal(returned,10052,'every previously issued cursor must advance');assert.equal(cursor,null);
}finally{await f.db.close()}
