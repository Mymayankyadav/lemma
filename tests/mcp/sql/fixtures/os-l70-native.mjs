import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {tsImport} from 'tsx/esm/api'
import {exerciseGroups} from './line-groups.mjs'

// Synthetic interop bytes only. No signing keys, auth sessions or production data.
export let syntheticWire, scheduleWire
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
export async function exercisePhone({db,q,call,value,owner,other,client,sessions,task,member,plan,
  signedIn,service,equal,denied,command}) {
  await db.exec('reset role')
  const phone=randomUUID(), key=randomUUID(), browser=randomUUID()
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'})
  const {x,y}=publicKey.export({format:'jwk'})
  const point=(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex')
  const keyId=hash(publicKey.export({type:'spki',format:'der'}))
  await q("insert into public.app_devices(id,user_id,device_key,label,platform) values($1,$2,$3,'Fixture','android')",
    [phone,owner,randomUUID()])
  await q(`insert into public.life_device_keys(id,user_id,app_device_id,label,purpose,public_key,key_id)
    values($1,$2,$3,'Fixture','device',decode($5,'hex'),$4)`,
    [key,owner,phone,keyId,point])
  await q('insert into public.life_policy(user_id,enabled,generation) values($1,true,0)',[owner])
  await q(`insert into public.life_browser_sessions(id,user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
    select $1,$2,$3,$4,0,'drive',id,'Fixture','active',now()+interval '10 minutes'
    from public.life_clients where user_id=$2 and oauth_client_id=$5`,[browser,owner,phone,key,client])
  await q(`insert into lemma_life.drive_device_capabilities(user_id,device_id,device_key_id,reported_at,request_id,capabilities)
    values($1,$2,$3,now(),gen_random_uuid(),array['tab_profiles_v1','drive_task_v1'])`,[owner,phone,key])
  const seat={browser_session_ref:browser,generation:1,tab_ref:'t1',profile:'personal',tab_version:1}
  const statement=(action,args,fields={})=>JSON.stringify({task,domain:'lemma.drive-device.v1',action,args,device_id:phone,
    key_id:keyId,statement_id:randomUUID(),expires_at:new Date(Date.now()+120000).toISOString(),...fields})
  const transport=(json,user=owner,sid=sessions.get(user))=>call('workflow_phone_action',[user,sid,json])
  const act=(action,extra={},fields={})=>transport(statement('workflow_'+action,{...seat,...extra},fields))
  const {applyDriveStatement}=await tsImport('../../../../supabase/functions/mcp/drive/owner-statements.ts',import.meta.url)
  const {deviceStatementFrame}=await tsImport('../../../../supabase/functions/mcp/life-device-signature.ts',import.meta.url)
  const signed=async (op,params)=>{
    const statement_id=randomUUID()
    const json=JSON.stringify({device_id:phone,statement_id,task,op,args:{...seat,...params},
      expires_at:new Date(Date.now()+60000).toISOString()})
    const frame=deviceStatementFrame('lemma.drive-device.v1\0',owner,phone,statement_id,null,Buffer.from(hash(json),'hex'))
    const signature=sign('sha256',frame,privateKey).toString('base64')
    const sql={async rpc(name,params){
      if (!['drive_device_authority','workflow_phone_action'].includes(name)) throw new Error('Unknown SQL operation')
      const entries=Object.entries(params)
      const data=await value('select public.'+name+'('+entries.map(([key],index)=>key+'=> $'+(index+1)).join(',')+
        ') as result',entries.map(([,v])=>typeof v==='object' && v!==null?JSON.stringify(v):v))
      return {data,error:null}
    }}
    return applyDriveStatement({db:sql,caller:{p_owner:owner,p_auth_session:sessions.get(owner)},
      signal:new AbortController().signal,json,signature},false)
  }
  const drive=(action,args)=>call('drive_phone_action',[owner,sessions.get(owner),statement(action,args)])
  await service()
  equal((await drive('session_start',{generation:0,browser_session_ref:browser})).generation,1)
  const snapshot={profile:'personal',tab_version:1,site:'https://example.org',frame:'top',field:'page',recipient:'https://example.org'}
  const tab=(ref='t1',change={})=>drive('tab',{tab_ref:ref,generation:1,snapshot:{...snapshot,...change}})
  equal(await tab(),true)
  await exerciseGroups({db,q,call,value,owner,other,client,sessions,task,member,plan,
    signedIn,service,equal,denied,command,seat,signed,act,browser,tab})
  const workflow={...plan,plan_id:'phone-plan',resources:[],trigger:{kind:'manual'},
    root:{nodes:[plan.root.nodes[0],{kind:'end',node_id:'finish',effect:'none',outputs:[]}]},
    permitted_operations:[],output_schema:[]}
  const args={again:false,limit:12}
  const due=new Date().toISOString(), grant=new Date(Date.now()+240000).toISOString()
  const start=(slot,inputs=args,bind=browser)=>call('workflow_start_inputs',[task,workflow.plan_id,1,slot,due,member,bind,
    grant,'snapshot-phone',JSON.stringify(inputs)])
  await signedIn(owner)
  equal(await call('workflow_publish',[task,JSON.stringify(workflow)]),1)
  await denied(q('select * from lemma_life.workflow_phone_inputs'))
  await denied(act('list'))
  await denied(start('wrong',{again:'false',limit:12}),'22023')
  await denied(start('extra',{...args,token:'not a port'}),'22023')
  await denied(start('missing',{again:true}),'22023')
  await denied(start('invalid-binding',args,randomUUID()))
  equal(await value("select count(*)::int as result from lemma_life.workflow_occurrences where plan_id='phone-plan'"),0,
    'post-insert validation and snapshot are atomic')
  await signedIn(other)
  await denied(start('foreign'))
  await signedIn(owner)
  equal((await call('workflow_phone_context',[task])).browser_session_ref,browser)
  const run=await start('manual')
  equal(await start('manual'),run)
  await denied(start('manual',{...args,limit:13}),'23505')
  const selected={run_id:run,epoch:0,version:0}
  const auth={run_id:run,epoch:0,binding_id:browser}
  await service()
  const list=statement('workflow_list',seat)
  const listed=await transport(list)
  equal(listed,{runs:[{...selected,plan_id:'phone-plan',revision:1,state:'running',owner_paused:false,can_resume:false}]})
  await denied(transport(list),'23505')
  await denied(transport(statement('workflow_list',seat),other))
  await denied(transport(statement('workflow_list',seat),owner,sessions.get(other)))
  await denied(act('list',{}, {expires_at:new Date(0).toISOString()}))
  await denied(act('list',{}, {device_id:randomUUID()}))
  await denied(act('list',{}, {key_id:'1'.repeat(64)}))
  await denied(act('list',{browser_session_ref:randomUUID()}))
  await denied(act('list',{tab_version:2}))
  await denied(act('list',{profile:'private'}))
  await denied(act('list',{generation:2}))
  await denied(act('context',{...selected,epoch:1}))
  equal(await act('context',{...selected,version:1}),null)
  const context=await act('context',selected)
  equal(context.plan,workflow)
  equal(context.participant_ref,member)
  equal(context.input_ref,'snapshot-phone')
  equal('inputs' in context,false)
  equal(context.capabilities,[])
  await denied(act('claim',{...auth,binding_id:randomUUID()}))
  const signedContext=await signed('workflow_context',selected)
  equal(signedContext.program_digest,hash(signedContext.program))
  equal(JSON.parse(signedContext.program).plan_id,workflow.plan_id)
  equal(Object.hasOwn(signedContext,'inputs'),false)
  const lease=await signed('workflow_claim',auth)
  syntheticWire={context:signedContext,claim:lease,now_ms:Date.now(),owner,device:phone,task}
  equal(lease.inputs,args)
  equal(Date.parse(lease.lease_until)<=Date.parse(context.grant_expires),true)
  equal(await act('claim',auth),null)
  const batch=command(lease,{binding_id:browser,requests:[],checkpoint:{...lease.checkpoint,steps:1}})
  await denied(act('advance',{batch:{...batch,lease_id:randomUUID()}}))
  await denied(act('advance',{batch:command(lease,{binding_id:browser})}))
  equal(await tab('t2'),true)
  await denied(act('advance',{batch}))
  await denied(act('advance',{tab_ref:'t2',batch}))
  equal(await tab(),true)
  const result=await act('advance',{batch})
  equal(result.version,1)
  equal(await act('advance',{batch}),result)
  await db.exec('reset role')
  equal(await value('select inputs is null as result from lemma_life.workflow_phone_inputs where run_id=$1',[run]),true)
  equal(await value("select command::text like '%again%' as result from lemma_life.workflow_events where run_id=$1",[run]),false)
  await signedIn(owner)
  const pause=(version,flag)=>call('workflow_set_paused',[task,run,0,version,flag])
  equal(await pause(1,true),true)
  await service()
  equal((await act('list')).runs[0].can_resume,true)
  equal(await act('claim',auth),null)
  await signedIn(owner)
  equal(await pause(2,false),true)
  const receipt=await call('workflow_control_receipt',[task,run,1])
  await service()
  equal(await act('control_receipt',{...auth,from_version:1}),receipt)
  equal(await act('control_receipt',{...auth,from_version:0}),null)
  const next=await act('claim',auth)
  equal(next.inputs,{})
  equal(next.version,3)
  await db.exec('reset role')
  await q("update public.settings set flags='{\"driveTasks\":true}' where user_id=$1",[owner])
  await service()
  await denied(act('list'))
  await denied(act('advance',{batch:{...batch,lease_id:next.lease_id,expected_version:3,event_id:randomUUID()}}))
  equal(await act('stop',{run_id:run,epoch:0}),{epoch:1})
  equal(await act('stop',{run_id:run,epoch:0}),{epoch:1})
  await db.exec('reset role')
  await q("update public.settings set flags='{\"driveTasks\":true,\"workflows\":true}' where user_id=$1",[owner])
  await service()
  await denied(act('claim',auth))
  equal(await act('list'),{runs:[]})
  await db.exec('reset role')
  await signedIn(owner)
  // Keep the synthetic window away from local midnight, even when CI
  // crosses an actual UTC date boundary while the suite is running.
  const wall=new Date()
  const shifted=wall.getUTCHours()===23
  const now=new Date(wall.getTime()+(shifted?19800000:0))
  const minute=now.getUTCHours()*60+now.getUTCMinutes()
  const calendar={...workflow,plan_id:'phone-calendar',input_schema:[],trigger:{kind:'calendar',zone:shifted?'Asia/Kolkata':'UTC',
    weekdays:[1,2,3,4,5,6,7],minute_of_day:minute,latest_minute:Math.min(1439,minute+5),active:'skip',missed:'keep_one'}}
  equal(await call('workflow_publish',[task,JSON.stringify(calendar)]),1)
  const toggle=async flag=>{
    const result=await call('workflow_set_enabled',[task,calendar.plan_id,1,flag])
    if (flag) {
      await db.exec('reset role')
      await q('update lemma_life.workflow_schedules set enabled_at=$1 where task_id=(select id from lemma_life.drive_tasks where ref=$2) and plan_id=$3',
        [wall.toISOString(),task,calendar.plan_id])
      await signedIn(owner)
    }
    return result
  }
  equal(await toggle(true),true)
  equal(await call('workflow_set_enabled',[task,plan.plan_id,1,true]),true)
  await service()
  const dueReply=await signed('workflow_due',{})
  equal(dueReply.notifications,false)
  equal(dueReply.quiet_until_ms,null)
  equal(dueReply.unavailable.some(x=>x.reason==='needs_input' && x.plan_id===plan.plan_id),true)
  equal(dueReply.slots.length,1)
  const slot=dueReply.slots[0]
  equal(slot.plan_id,calendar.plan_id)
  equal(slot.active,'skip')
  equal(slot.missed,'keep_one')
  equal(slot.binding_id,browser)
  equal(slot.participant_ref,member)
  equal(slot.has_active_run,false)
  const selectedSlot={plan_id:slot.plan_id,revision:slot.revision,slot:slot.slot}
  const schedule=params=>signed('workflow_schedule_start',params)
  await denied(schedule({...selectedSlot,slot:'untrusted-slot'}))
  await denied(schedule({...selectedSlot,revision:2}))
  await signedIn(owner)
  equal(await toggle(false),false)
  await service()
  await denied(schedule(selectedSlot))
  await signedIn(owner)
  equal(await toggle(true),true)
  await db.exec('reset role')
  await q("update public.settings set notify=$1 where user_id=$2",[
    JSON.stringify({enabled:true,mode:'live',quiet:{start:'00:00',end:'00:00'}}),owner])
  await service()
  const dueAgain=await signed('workflow_due',{})
  equal(dueAgain.notifications,true)
  equal(dueAgain.quiet_until_ms,null)
  const once=await schedule(selectedSlot)
  equal(await schedule(selectedSlot),once)
  scheduleWire={owner,device:phone,task,seat,now_ms:Date.now(),due:dueAgain,selection:selectedSlot,receipt:once}
  equal((await signed('workflow_due',{})).slots.length,0)
  await signedIn(owner)
  equal(await toggle(false),false)
  await service()
  equal((await act('list')).runs[0].run_id,once.run_id)
  equal((await act('claim',{run_id:once.run_id,epoch:0,binding_id:browser})).inputs,{})
  equal(await act('stop',{run_id:once.run_id,epoch:0}),{epoch:1})
  // The storage catalog is disposable metadata. File bytes and hash validation
  // belong to driveWorkspace.admit, covered by its existing Node tests.
  await db.exec('reset role')
  await db.exec('create schema if not exists storage; create table if not exists storage.objects(bucket_id text,name text,metadata jsonb)')
  const manager=randomUUID()
  await q('insert into auth.oauth_clients(id) values($1)',[manager])
  await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Manager','active')",[owner,manager])
  const t=(await q('select id from lemma_life.drive_tasks where ref=$1',[task])).id
  await q("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) values($1,$2,'workspace','Manager','active',now())",[t,manager])
  const enrollment=randomUUID()
  await q(`insert into public.app_device_approval_keys(id,user_id,device_id,approval_key,revision)
    values($1,$2,$3,'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',1)`,[enrollment,owner,phone])
  const approvalKey=(await call('drive_device_authority',[owner,sessions.get(owner),phone,enrollment])).keyId
  const file=await value('select lemma_life.drive_owner_offer(t,$2) as result from lemma_life.drive_tasks t where t.id=$1',
    [t,JSON.stringify({name:'Checklist.txt',size:24,sha256:'a'.repeat(64),mime:'text/plain'})])
  const object=version=>q(`insert into storage.objects(bucket_id,name,metadata)
    select 'drive-workspace',object_path,jsonb_build_object('size',size,'mimetype',mime)
    from lemma_life.drive_task_file_versions where ref=$1`,[version])
  await object(file.version)
  equal(await call('drive_file_admit',[owner,task,manager,file.version,'a'.repeat(64),24]),true)
  const give=(resource,ref,access)=>call('drive_task_grant',[owner,task,member,1,resource,ref,access,grant])
  await give('file',file.file,'offer')
  const dest=await give('file',file.file,'upload')
  await q('update lemma_life.drive_task_grants set file_version=1 where ref=$1',[dest])
  const scope=await give('site',browser,'read_page')
  await q(`insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
    values($1,1,'t1','scope',$2,$3,$4)`,[t,scope,JSON.stringify({site:snapshot.site}),grant])
  const offer=await call('drive_file_offer',[owner,task,client,'Checklist.txt','b'.repeat(64),25,'text/plain','derived',file.file])
  await q(`insert into storage.objects(bucket_id,name,metadata)
    select 'drive-workspace',staging_path,jsonb_build_object('size',size,'mimetype',mime)
    from lemma_life.drive_task_file_versions where ref=$1`,[offer.version])
  await object(offer.version)
  const nodes=plan.root.nodes
  const draft={...workflow,plan_id:'phone-save',input_schema:[{name:'draft',value_type:'document',unit:'none'}],
    resources:[{alias:'workspace',kind:'workspace',version:1,grant_ref:'g'+dest,ports:[]},
      {alias:'selected_tab',kind:'tab',version:1,grant_ref:'g'+scope,ports:[]}],
    root:{nodes:[nodes[0],{...nodes.find(x=>x.kind==='stage'),document:{kind:'input',port:'draft'}},
      nodes.find(x=>x.kind==='request_approval'),nodes.find(x=>x.kind==='write'),workflow.root.nodes[1]]},
    permitted_operations:['stage','approval','write']}
  await signedIn(owner)
  equal(await call('workflow_publish',[task,JSON.stringify(draft)]),1)
  const begin=version=>call('workflow_start_inputs',[task,draft.plan_id,1,'save',due,member,browser,
    grant,'snapshot-save',JSON.stringify({draft:version})])
  await denied(begin(file.version))
  const saved=await begin(offer.version)
  await denied(q('select * from lemma_life.workflow_candidates'))
  await service()
  const pick={run_id:saved,epoch:0,version:0}
  const contextSave=await signed('workflow_context',pick)
  equal(contextSave.versions,{workspace:1,selected_tab:1})
  equal(contextSave.capabilities,['page_ready','stage','request_approval','write'])
  const authSave={run_id:saved,epoch:0,binding_id:browser}
  const admit=(who=manager)=>call('drive_file_admit',[owner,task,who,offer.version,'b'.repeat(64),25])
  await denied(admit(client))
  await denied(admit())
  const consume=()=>act('claim',authSave)
  const send=batch=>signed('workflow_advance',{batch})
  const issue=(held,operation,node_id,input_ref='input-test',receipts=[])=>command(held,{
    binding_id:browser,checkpoint:{state:operation==='approval'?'needs_owner':'pending',
      node_id,loop_path:[],steps:held.version+1,value_ref:randomUUID()},
    requests:[{node_id,operation,input_ref,loop_path:[],ordinal:0,attempt:0,delay_ms:0,ttl_ms:90000}],receipts,
  })
  const current=await consume()
  equal(current.inputs,{draft:offer.version})
  await denied(send(issue(current,'write','save')))
  const active=await send(issue(current,'stage','preview'))
  const staging=await consume()
  const handoff=(held,delivery_id)=>({...authSave,lease_id:held.lease_id,delivery_id})
  const staged=handoff(staging,active.deliveries[0])
  equal(await act('reconcile',staged),null)
  await denied(act('effect',{...staged,lease_id:randomUUID()}))
  const classify=await signed('workflow_effect',staged)
  equal(classify.state,'classifying')
  equal(await act('effect',staged),classify)
  const status=await drive('status',{})
  const card=status.pending_classifications.find(x=>x.ref===classify.request_ref)
  equal(card.digest,classify.digest)
  equal(card.candidate.version_ref,offer.version)
  equal(card.candidate.version,2)
  equal(card.candidate.sha256,'b'.repeat(64))
  equal(card.binding.file_version,1)
  const proof={ref:card.ref,revision:card.revision,digest:card.digest}
  equal(await tab('t1',{policy_request:proof,policy_facts:[]}),true)
  const ready=await act('reconcile',staged)
  equal(ready.result_ref,classify.stage_ref)
  const ack=row=>({delivery_id:row.delivery_id,result_ref:row.result_ref})
  await denied(send(issue(staging,'approval','review',randomUUID(),[ack(ready)])))
  const accept=(held,row,node_id)=>send(command(held,{binding_id:browser,
    checkpoint:{state:'running',node_id,loop_path:[],steps:held.version+1,value_ref:randomUUID()},
    requests:[],receipts:[ack(row)]}))
  equal((await accept(staging,ready,'review')).version,2)
  const afterStage=await consume()
  await denied(send(issue(afterStage,'approval','review',randomUUID())))
  const review=await send(issue(afterStage,'approval','review',card.ref))
  const reviewing=await consume()
  const approval=handoff(reviewing,review.deliveries[0])
  equal((await act('effect',approval)).state,'waiting')
  const decide=(fields={})=>call('drive_owner_apply',[owner,sessions.get(owner),statement('approve',{},{
    ...proof,generation:1,domain:'drive-decision-v1',enrollment_id:enrollment,key_id:approvalKey,...fields,
  })])
  await denied(decide())
  await denied(decide({candidate_digest:'a'.repeat(64)}))
  equal((await decide({candidate_digest:card.candidate.digest})).outcome,'approved')
  const decision=await act('reconcile',approval)
  equal(decision.state,'approved')
  equal(decision.result_ref,decision.decision_ref)
  await denied(call('drive_phone_execution',[owner,sessions.get(owner),statement('claim',{},{...proof,generation:1})]))
  await denied(admit())
  equal((await accept(reviewing,decision,'save')).version,4)
  const write=await send(issue(await consume(),'write','save','write-input'))
  const writing=await consume()
  const output=handoff(writing,write.deliveries[0])
  equal(await act('reconcile',output),null)
  const complete=result_ref=>send(command(writing,{binding_id:browser,
    checkpoint:{state:'done',node_id:'finish',loop_path:[],steps:6,value_ref:randomUUID()},
    requests:[],receipts:[{delivery_id:output.delivery_id,result_ref}]}))
  await denied(complete(offer.version))
  equal((await act('effect',output)).state,'waiting')
  await denied(admit(client))
  equal((await act('reconcile',output)).state,'waiting')
  await db.exec('reset role')
  await q("update lemma_life.drive_device_capabilities set capabilities='{}' where device_id=$1",[phone])
  await service()
  await denied(admit())
  await db.exec('reset role')
  await q("update lemma_life.drive_device_capabilities set capabilities=array['tab_profiles_v1','drive_task_v1'] where device_id=$1",[phone])
  await db.exec('reset role')
  await q("update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref=$1",[dest])
  await service()
  await denied(admit())
  await db.exec('reset role')
  await q('update lemma_life.drive_task_grants set revoked=null where ref=$1',[dest])
  await service()
  equal(await admit(),true)
  equal(await admit(),true)
  const recovery=await act('context',{...pick,version:5})
  equal(recovery.versions.workspace,2)
  equal(recovery.capabilities,['page_ready','reconcile'])
  const verified=await signed('workflow_reconcile',output)
  equal(verified.result_ref,offer.version)
  equal(verified.decision_ref,decision.decision_ref)
  await denied(act('effect',output))
  equal(await act('reconcile',output),verified)
  await denied(complete(file.version))
  equal((await complete(verified.result_ref)).version,6)
  equal((await act('list')).runs,[])
  await db.exec('reset role')
  await q("delete from storage.objects where bucket_id='drive-workspace' and split_part(name,'/',2)=$1",[task])
  await q("update lemma_life.drive_device_capabilities set capabilities='{}' where device_id=$1",[phone])
  await service()
  await denied(act('list'))
}
