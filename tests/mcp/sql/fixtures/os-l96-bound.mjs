import {assert, randomUUID, db, q, value, call, owner, other, client, task, member,
  equal, denied, signedIn, admin} from './os-f14.mjs'

// Each deliberately invalid fixture is isolated from the other states
// and the caller's existing grant, revocation and deletion assertions.
async function isolated(test) {
  await db.exec('begin')
  try { await test() } finally { await db.exec('rollback') }
}
const list = async run => (await call('workflow_run_views',[task,run]))[0]
const fields = row => [task,row.run_id,row.generation,row.epoch,row.version,row.plan_id,row.revision]
const pause = row => call('workflow_set_paused',[task,row.run_id,row.epoch,row.version,true])
const bound = args => call('workflow_input_bound',args)
const resume = args => call('workflow_input_resume',args)
const receipt = row => call('workflow_control_receipt',[task,row.run_id,row.version])

export async function verifyBound({run,third,version,bind,grant,check,map,plan}) {
  const current = await list(run)
  const running = await bound(fields(current))
  equal(running.ready,true)
  equal(running.rows.map(row=>[row.id,row.version,row.port,row.alias]),[[third,version,map.port,map.alias]])
  assert.doesNotMatch(JSON.stringify(running),/staging|object_path|grant_ref|checkpoint|lease_id/)
  equal(await resume(fields(current)),false)
  equal(await pause(current),true)
  const paused = await list(run), key=fields(paused)
  equal(paused.state,'paused')
  equal(await bound(key),running)
  equal((await check(third,'read',run)).state,'Expired — choose again')
  equal(await list(run),paused)
  await signedIn(other)
  await denied(bound(key))
  await denied(resume(key))
  await signedIn(owner)
  await denied(bound(['other-task',...key.slice(1)]))
  for (const [index,invalid] of [[1,randomUUID()],[2,paused.generation+1],[3,paused.epoch+1],
    [4,paused.version-1],[5,'Other'],[6,2],[3,null],[4,null]]) {
    const changed=key.with(index,invalid)
    equal(await bound(changed),null)
    equal(await resume(changed),false)
  }
  equal(await list(run),paused)

  async function blocked(change) {
    await isolated(async()=>{
      await admin()
      await change()
      await signedIn(owner)
      equal((await bound(key))?.ready===true,false)
      equal(await resume(key),false)
      await admin()
      equal(await q('select state,version,epoch from lemma_life.workflow_runs where run_id=$1',[run]),
        {state:'paused',version:paused.version,epoch:paused.epoch})
      equal(await value("select count(*)::int as result from lemma_life.workflow_events where run_id=$1 and command->>'kind'='owner_resume'",[run]),0)
    })
  }
  for (const assignment of [
    "checkpoint=jsonb_set(checkpoint,'{steps}','1')",
    "checkpoint=jsonb_set(checkpoint,'{value_ref}',to_jsonb('other-input'::text))",
    "owner_resume_state='pending'", 'owner_resume_state=null',
    'participant_epoch=participant_epoch+1', "deadline=now()-interval '1 second'",
  ]) await blocked(()=>q('update lemma_life.workflow_runs set '+assignment+' where run_id=$1',[run]))
  await blocked(()=>q("update lemma_life.workflow_events set command=command-'generation' where run_id=$1 and version=$2",[run,paused.version]))
  await blocked(()=>q("update public.life_clients set status='disabled' where user_id=$1 and oauth_client_id=$2",[owner,client]))
  await blocked(()=>q("update lemma_life.drive_task_grants set expires=now()-interval '1 second' where ref=$1",[grant]))
  await blocked(()=>q("update lemma_life.drive_task_grants set file_version=1 where ref=$1",[grant]))
  await blocked(()=>call('drive_task_revoke_grant',[owner,task,grant]))
  await blocked(()=>q('update lemma_life.workflow_input_bindings set approved=false where id=$1',[third]))
  await blocked(()=>q('update lemma_life.workflow_input_bindings set reader_epoch=reader_epoch+1 where id=$1',[third]))
  await blocked(()=>q('update lemma_life.drive_task_file_versions set admitted=null,admitted_by=null where ref=$1',[version]))
  await blocked(()=>q("update lemma_life.workflow_input_bindings set alias='Missing' where id=$1",[third]))
  await blocked(()=>q('delete from lemma_life.workflow_input_bindings where id=$1',[third]))
  await blocked(async()=>{
    await signedIn(owner)
    equal((await bind(randomUUID(),version)).binding.state,'Ready')
    equal((await check(third)).state,'Replaced — review again')
  })
  await blocked(async()=>{
    const assignment=await q("insert into lemma_life.workflow_assignments(task_id,run_id,node_id,loop_path,ordinal,operation,input_ref) select task_id,run_id,'write','{}',0,'write','pending-input' from lemma_life.workflow_runs where run_id=$1 returning task_id,id",[run])
    await q("insert into lemma_life.workflow_wakes(task_id,run_id,assignment_id,attempt,due_at,expires_at,state) values($1,$2,$3,0,now(),now()+interval '20 seconds','claimed')",[assignment.task_id,run,assignment.id])
  })
  await isolated(async()=>{
    await call('workflow_stop',[task,run])
    equal(await bound(key),null)
    equal(await resume(key),false)
  })

  // The native harness uses two independent authenticated transactions.
  // PGlite only establishes deterministic replay protection.
  if (db.native) {
    const claims=await value("select current_setting('request.jwt.claims') as result")
    const attempt=()=>db.transaction(async connection=>{
      await connection.query("select set_config('request.jwt.claims',$1,true)",[claims])
      await connection.query('set local role authenticated')
      return call('workflow_input_resume',key,connection)
    })
    equal((await Promise.all([attempt(),attempt()])).sort(),[false,true])
  } else {
    equal(await resume(key),true)
    equal(await resume(key),false)
  }
  const restored=await list(run), ack=await receipt(paused)
  equal(restored.state,'running')
  equal(restored.version,paused.version+1)
  equal(restored.epoch,paused.epoch)
  equal(ack.controls,[{version:restored.version,kind:'owner_resume',epoch:restored.epoch}])
  equal(await bound(key),null)
  equal((await check(third,'read',run)).state,'Ready')
  const nextPair=[
    {version:restored.version+1,kind:'owner_pause',epoch:restored.epoch},
    {version:restored.version+2,kind:'owner_resume',epoch:restored.epoch},
  ]
  await isolated(async()=>{
    equal(await pause(restored),true)
    equal(await resume(fields(await list(run))),true)
    const chain=await receipt(paused)
    equal(chain.checkpoint,ack.checkpoint)
    equal(chain.controls.length,3)
    equal(chain.controls,[...ack.controls,...nextPair])
  })
  for (const state of ['waiting','pending','needs_owner']) await isolated(async()=>{
    await admin()
    const original=await q("update lemma_life.workflow_runs set state=$2,checkpoint=jsonb_set(checkpoint,'{state}',to_jsonb($2::text)),lease_id=gen_random_uuid(),lease_until=now()+interval '5 seconds' where run_id=$1 returning checkpoint",[run,state])
    await signedIn(owner)
    equal(await pause(restored),true)
    const waiting=await list(run)
    equal((await bound(fields(waiting))).ready,true)
    equal(await resume(fields(waiting)),true)
    equal((await list(run)).state,state)
    equal((await receipt(waiting)).checkpoint,original.checkpoint)
    // The earlier resume recorded another checkpoint and cannot be
    // presented as part of this new continuous control history.
    equal((await receipt(restored)).controls,nextPair)
    equal(await receipt(paused),null)
    if (state==='needs_owner') equal((await check(third,'read',run)).state,'Expired — choose again')
    await admin()
    equal(await q('select owner_resume_state,lease_id,lease_until from lemma_life.workflow_runs where run_id=$1',[run]),
      {owner_resume_state:null,lease_id:null,lease_until:null})
  })
  await multiplePorts(plan,map,version,check)
}

async function multiplePorts(plan,map,version,check) {
  for (const scenario of ['complete','missing','duplicate','wrong-unit']) await isolated(async()=>{
    const name='Pair'
    const low='11000000-0000-4000-8000-000000000001'
    const high='99000000-0000-4000-8000-000000000001'
    const input={name:'appendix',value_type:'document',unit:'none'}
    const body={...plan,input_schema:[...plan.input_schema,input],resources:[...plan.resources,
      {alias:'notes',kind:'file',ports:[{...input,unit:scenario==='wrong-unit'?'minutes':'none'}]}]}
    await admin()
    await q("insert into lemma_life.workflow_plans(task_id,plan_id,revision,body) select id,$1,1,$2 from lemma_life.drive_tasks where ref=$3",[name,JSON.stringify(body),task])
    await signedIn(owner)
    const run=await call('workflow_start',[task,name,1,scenario,'now',member,'binding-id',
      new Date(Date.now()+600000).toISOString(),'input-reference',false])
    const attach=async(id,port,alias)=>{
      await call('workflow_input_bind',[task,id,randomUUID(),JSON.stringify({...map,plan:name,port,alias}),true,version,null])
      equal((await check(id,'launch',run)).state,'Ready')
    }
    await attach(high,map.port,map.alias)
    if (scenario!=='missing') await attach(low,input.name,'notes')
    if (scenario==='duplicate') await attach(randomUUID(),map.port,map.alias)
    equal(await pause(await list(run)),true)
    const row=await list(run), key=fields(row)
    const result=await bound(key)
    if (scenario==='complete') {
      equal(result.ready,true)
      equal(result.rows.map(item=>item.id),[high,low])
      equal(await resume(key),true)
    } else {
      equal(result.ready,false)
      equal(await resume(key),false)
      equal(await list(run),row)
    }
  })
}
