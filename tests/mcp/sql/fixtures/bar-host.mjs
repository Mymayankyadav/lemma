import {randomUUID, db, q, call, owner, client, task, equal, signedIn, setup} from './os-f14.mjs'

export const flags={driveTasks:true,workflows:true,workflowHosts:true,actionBar:true,universalSearch:true,actionBarAgents:true}
export const service=()=>db.exec('set role service_role')
export const auth=[owner,client,randomUUID(),Math.floor(Date.now()/1000)+600]
export const hosts=()=>call('action_bar_hosts',[])
export const receipt=(id,cancel=false)=>call('action_bar_receipt',[id,cancel])
export const send=(fields,id,purpose='plan',text='Plan the next study session.',revision=7)=>
  call('action_bar_send',[fields.binding_id,id,revision,purpose,text])

export async function admit(tool,caller=auth) {
  const key=randomUUID()
  equal(await call('workflow_host_admit',[...caller,key,tool,true]),'allowed')
  return key
}
export async function claim(fields) {
  const key=await admit('workflow.claim')
  const job=await call('workflow_host_call',[...auth,key,'workflow.claim',fields])
  if (job?.kind!=='consult') return job
  const scope=await call('action_bar_payload',[...auth,key,fields.binding_id,job.request_id,job.lease_id])
  return {...job,scope,key}
}
export function response(job,kind='Unavailable') {
  return {envelope:{protocol_version:3,request_id:job.request_id,revision:job.scope.revision,epoch:job.epoch,
    candidate_ref:job.scope.candidate_ref,kind,result_ref:'response-1'},
    result:{schemaVersion:1,kind,reasonCode:'not_supported',message:'Lemma cannot do that yet.',safeAlternatives:[]}}
}
export const reportArgs=(fields,job)=>({...fields,request_id:job.request_id,lease_id:job.lease_id,epoch:job.epoch,
  revision:job.revision,outcome:'ok',result_ref:'response-1'})
export async function report(fields,job,reply=response(job),reason=null) {
  return call('action_bar_report',[...auth,await admit('workflow.report'),reportArgs(fields,job),reply,reason])
}
export async function install(test,provider='codex') {
  await setup(test,flags)
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',[auth[2],owner,client])
  await signedIn(owner)
  const fields={provider,mode:'manual',installation_ref:'test-install',workspace_ref:'test-workspace',host_task_ref:'test-task'}
  fields.binding_id=await call('workflow_host_test',[task,provider,fields.installation_ref,fields.workspace_ref,fields.host_task_ref,fields.mode])
  await service()
  const probe=await claim(fields)
  equal(probe.kind,'probe')
  const proof=await call('workflow_host_call',[...auth,await admit('workflow.report'),'workflow.report',
    {...reportArgs(fields,probe),result_ref:probe.input_ref}])
  await signedIn(owner)
  equal(await call('workflow_host_confirm',[fields.binding_id,proof.receipt_id]),true)
  equal((await hosts())[0].verified,null)
  return fields
}
export async function verify(fields) {
  const id=randomUUID()
  await send(fields,id,'probe','Test this connection only.')
  await service()
  const job=await claim(fields)
  equal(job.request_id,id)
  equal(job.scope.text,'Test this connection only.')
  equal((await report(fields,job)).status,'reported')
  await signedIn(owner)
  equal((await receipt(id)).status,'Reply ready')
  equal((await hosts())[0].verified,null)
  equal((await receipt(id,true)).epoch,1)
  equal(Boolean((await hosts())[0].verified),true)
}
