import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict'

import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {endSession,startSession} = await import('../../../supabase/functions/mcp/tools/write.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
  const {owner,project}=await f.student('sessions')
  const cp=await f.value("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,status,steps) values ($1,$2,'CP1',1,'Limits','Evaluate a limit','Correct result','in_progress',jsonb_build_array('Solve')) returning id value",[owner,project])
  const started=new Date(Date.now()-4*3600_000).toISOString()
  const session=await f.value("insert into sessions(user_id,project_id,checkpoint_id,number,goal,style,started_at,last_activity_at) values($1,$2,$3,1,'Convergence','socratic',$4,$4) returning id value",[owner,project,cp,started])
  await f.q("update projects set next_session_number=2 where id=$1",[project])
  const activity=await f.value("select to_jsonb(s)->>'last_activity_at' value from public.sessions s where s.id=$1",[session]);
  const projectId=project,checkpointId=cp,sessionId=session;
  const tables={
  projects:[{id:projectId,slug:'sessions',title:'Sessions',status:'active',style:'socratic',next_session_number:2}],
  checkpoints:[{id:checkpointId,project_id:projectId,code:'CP1',steps:['Solve'],status:'in_progress'}],
  sessions:[{id:sessionId,project_id:projectId,checkpoint_id:checkpointId,number:1,state:'open',last_activity_at:activity,started_at:started}],
  settings:[{connector_last_client:'claude'}]
}
const ctx=()=>({...fakeContext(tables,[],{project:true}),batch:[]})
const finishing=ctx(),starting=ctx(),secondEnd=ctx()
const startMsg=await startSession(starting,{project:'sessions',checkpoint:'CP1',goal:'Solve a second problem',client:'claude'})
const endMsg=await endSession(finishing,{project:'sessions',session:'S1',summary:'Finished the proof of convergence',goal_met:'yes'})
  const secondEndMsg=await endSession(secondEnd,{project:'sessions',session:'S1',summary:'Earlier draft',goal_met:'partial'});
  const batches={startMsg,endMsg,start:starting.batch,end:finishing.batch};
  const result=()=>f.value("select jsonb_build_object('summary',summary,'goal_met',goal_met,'minutes',minutes,'state',state) value from sessions where id=$1",[session])
  const apply=(tool,message,commands)=>{
    for(const cmd of commands)if(cmd.values?.user_id)cmd.values.user_id=owner;
    return f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5::jsonb) value',[owner,tool,'claude',message,JSON.stringify(commands)]),'service_role');
  };
  await apply('end_session',batches.endMsg,batches.end);
  const completed=await result();
  try {await apply('end_session',secondEndMsg,secondEnd.batch);}
  catch(error){assert.match(error.message,/changed|retry|conflict/i);}
  const afterSecondEnd=await result();
  try {await apply('start_session',batches.startMsg,batches.start);}
  catch(error){assert.match(error.message,/changed|retry|conflict/i);}
  assert.deepEqual([afterSecondEnd,await result()],[completed,completed],'stale explicit completion and stale interruption must both preserve the completed session');
  console.log('PASS completed session retained its summary, goal and minutes across stale interruption cleanup');
} finally {await f.db.close();}
