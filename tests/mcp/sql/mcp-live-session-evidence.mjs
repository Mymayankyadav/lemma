import './fixtures/edge-imports.mjs';
import {openReaderDb} from './fixtures/reader.mjs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict';
const {get} = await import('../../../supabase/functions/mcp/tools/read.ts');
const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project}=await f.student('session-history')
 const cp=await f.value("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,steps)values($1,$2,'CP1',1,'Proof','Derive','Justify',$3) returning id value",[owner,project,JSON.stringify(['Reason'])])
 const session=await f.value("insert into sessions(user_id,project_id,checkpoint_id,number,goal,style)values($1,$2,$3,1,'Check a proof','socratic') returning id value",[owner,project,cp])
 const initial=await f.value("insert into session_events(user_id,session_id,checkpoint_id,kind,body,outcome) values($1,$2,$3,'evidence','Student could not justify a step','failed') returning id value",[owner,session,cp])
 async function read(step){
  const tables={}
  for(const table of ['settings','projects','checkpoints','sessions','session_events'])tables[table]=(await f.q('select to_jsonb(t) data from '+table+' t where user_id=$1',[owner])).map(x=>x.data)
  const c={...fakeContext(tables,[],{project:true}),userId:owner};
  const actual=[await get(c,{project:'session-history',what:'session',id:'S1'}),await get(c,{project:'session-history',what:'checkpoint',id:'CP1'})];
  const active=tables.session_events.filter(x=>!x.superseded_by&&!x.voided_at);
  for(const text of actual)for(const row of tables.session_events){
    assert.equal(text.includes(row.body),active.some(x=>x.id===row.id),step+': '+row.body);
  }
 }
 async function change(operation,id,patch){
  const data={schemaVersion:1,resource:'session_event_corrections',operationId:randomUUID(),operation,target:{id:String(id)},patch}
  return f.as(owner,()=>f.value('select public.'+(operation==='correct'?'correct':'void')+'_session_event($1::jsonb) value',[JSON.stringify(data)]))
 }
 await read('original')
 const corrected=await change('correct',initial,{reason:'Tutor attached the wrong observation',body:'Student gave a complete justification',outcome:'demonstrated'})
 await read('corrected')
 const voided=await change('void',corrected.revisedEventId,{reason:'Evidence belonged to another session'})
 await read('voided')
 console.log('PASS session and checkpoint show only live evidence after correction and void')
}finally{await f.db.close()}
