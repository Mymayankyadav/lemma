import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict';
import './fixtures/edge-imports.mjs'
const {readNotificationRecords}=await import('../../../supabase/functions/mcp/tools/notification-read.ts')
import {randomUUID} from 'node:crypto'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('cursor')
 const base='数学研究小组复习代数几何拓扑分析概率论的定理证明'
 for(const query of ['a'.repeat(80),base.repeat(4).slice(0,80)]){
  for(const suffix of ['-01','-02']){
   const data={schemaVersion:1,resource:'notify_holds',operationId:randomUUID(),operation:'create',target:{},patch:{scope:query+suffix,until:'2037-08-15T12:00:00Z'}}
   const receipt=await f.as(owner,()=>f.value('select public.notify_command($1) value',[data]))
   if(receipt.status!=='ok')throw Error(JSON.stringify(receipt))
  }
  const db={from(table){
    assert.equal(table,'notify_holds');
    let scopeOwner,pattern;
    const q={select(){return q;},eq(k,v){assert.equal(k,'user_id');scopeOwner=v;return q;},
      ilike(k,v){assert.equal(k,'scope');pattern=v;return q;},order(k){assert.equal(k,'scope');return q;},
      async range(first,last){
        const records=await f.q('select scope,until,version,count(*) over() as n from notify_holds where user_id=$1 and scope ilike $2 order by scope limit $3 offset $4',[scopeOwner,pattern,last-first+1,first]);
        return {data:records,count:Number(records[0]?.n??0),error:null};
      }};
    return q;
  }};
  const c={userId:owner,db},args={resource:'notify_holds',query,limit:1};
  const first=JSON.parse(await readNotificationRecords(c,args,'search'));
  assert.equal(first.total,2);assert.equal(first.items[0].scope,query+'-01');assert.ok(first.nextCursor);
  let second,error;
  try{second=JSON.parse(await readNotificationRecords(c,{...args,cursor:first.nextCursor},'search'));}
  catch(e){error=e.message;}
  assert.equal(error,undefined,'the producer must accept its own continuation for '+new TextEncoder().encode(query).length+' bytes');
  assert.equal(second.items[0].scope,query+'-02');assert.equal(second.nextCursor,null);
  await assert.rejects(()=>readNotificationRecords(c,{...args,query:'different',cursor:first.nextCursor},'search'),/cursor/i);
  console.log('PASS two result pages for '+query.length+' code units and '+new TextEncoder().encode(query).length+' bytes');

 }
}finally{await f.db.close()}
