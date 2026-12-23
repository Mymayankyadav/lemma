import {randomUUID} from 'node:crypto'

// Reuse the enrolled phone, signed transport, real Drive seat and owner
// grant of the OS-L70 fixture. Each position is independent of any page ID.
export async function exerciseGroups({db,q,call,value,owner,other,client,sessions,task,member,plan,
  signedIn,service,equal,denied,command,seat,signed,act,browser,tab}) {
  const alias='g_'+randomUUID()
  const node={kind:'group',node_id:'pages',effect:'read',alias,what:'date',
    changed_only:true,until:'all',if_missing:'skip',afterwards:'close'}
  const resource={kind:'tab_group',alias,version:1,grant_ref:alias,
    ports:[{name:'pages',value_type:'table',unit:'none'}]}
  const groupPlan={...plan,plan_id:'attended-group',trigger:{kind:'manual'},
    resources:[resource],permitted_operations:['read'],budgets:{...plan.budgets,reads:5},
    root:{nodes:[plan.root.nodes[0],node,{kind:'end',node_id:'finish',effect:'none',outputs:[]}]},output_schema:[]}
  const original=async sql=>{
    await db.exec('reset role')
    try { return await sql() } finally { await service() }
  }
  const flags=await original(()=>value('select flags as result from public.settings where user_id=$1',[owner]))
  const enabled=async on=>original(()=>q('update public.settings set flags=$1 where user_id=$2',
    [JSON.stringify(on ? {...flags,life:true,lineLook:true} : flags),owner]))
  const grant=new Date(Date.now()+25*60000).toISOString()
  const inputs=JSON.stringify({again:false,limit:12})
  const args=(slot,id=groupPlan.plan_id)=>[task,id,1,slot,new Date().toISOString(),member,browser,grant,'attended-input']
  const publish=plan=>call('workflow_publish',[task,JSON.stringify(plan)])
  const prepare=async (id=groupPlan.plan_id)=>{
    await signedIn(owner)
    const run=await call('workflow_start_inputs',[...args(randomUUID(),id),inputs])
    await service()
    return {run_id:run,binding_id:browser,epoch:0}
  }
  const context=auth=>({run_id:auth.run_id,epoch:0,version:0})
  const claim=auth=>signed('workflow_claim',auth)
  const advance=(batch,group)=>signed('workflow_advance',{batch,group})
  const step=(lease,state,steps=2,node_id=node.node_id,requests=[],receipts=[])=>command(lease,{
    binding_id:browser,checkpoint:{state,node_id,loop_path:[],steps,value_ref:randomUUID()},requests,receipts})
  const issue=(lease,fields={})=>step(lease,'pending',2,node.node_id,[{
    operation:'read',node_id:node.node_id,input_ref:'1'.repeat(64),ordinal:0,attempt:0,loop_path:[],delay_ms:0,ttl_ms:1200000,
    ...fields}])
  const pages=n=>Array.from({length:n},()=>({ref:randomUUID(),private:false}))
  const watch=(n=4)=>({phase:'start',visible:true,cookies:false,alias,source_version:1,pages:pages(n)})
  const present=group=>({...group,phase:'present'})
  const finish=(group,completed)=>({...group,phase:'finish',completed})
  const waiting=async auth=>{
    const initial=await claim(auth)
    await advance(step(initial,'running',1))
    const atNode=await claim(auth)
    await advance(step(atNode,'waiting'))
    return claim(auth)
  }
  const count=(run,name)=>original(()=>value('select count(*)::int as result from lemma_life.workflow_'+name+
    ' where run_id=$1',[run]))
  const setOld=(run)=>original(()=>q("update lemma_life.workflow_group_reads set last_seen=clock_timestamp()-interval '10 minutes' where run_id=$1",[run]))
  await signedIn(owner)
  await denied(db.exec('select * from lemma_life.workflow_group_reads'))
  equal(await publish(groupPlan),1)
  await denied(call('workflow_set_enabled',[task,groupPlan.plan_id,1,true]),'22023')
  const scheduled={...groupPlan,plan_id:'reminder-group',trigger:plan.trigger}
  equal(await publish(scheduled),1)
  equal(await call('workflow_set_enabled',[task,scheduled.plan_id,1,true]),true)
  await denied(call('workflow_start',[...args('scheduled',scheduled.plan_id),true]))
  equal(await call('workflow_set_enabled',[task,scheduled.plan_id,1,false]),false)
  const auth=await prepare()
  await denied(act('context',context(auth)))
  await enabled(true)
  await denied(call('workflow_claim',[owner,task,client,auth.run_id,browser,0]))
  await denied(call('workflow_claim',[other,task,client,auth.run_id,browser,0]))
  const choice=await signed('workflow_context',context(auth))
  equal(choice.capabilities,['group'])
  equal(choice.versions,{[alias]:1})
  equal(JSON.parse(choice.program).instructions[1].kind,'group')
  equal(JSON.parse(choice.program).instructions[1].effect,'read')
  const group=watch(5)
  const early=await claim(auth)
  await denied(act('advance',{batch:issue(early),group}))
  await advance(step(early,'running',1))
  const before=await claim(auth)
  await denied(act('advance',{batch:issue(before),group}))
  await advance(step(before,'waiting'))
  const ready=await claim(auth)
  const request=issue(ready)
  await denied(call('workflow_advance',[owner,task,client,JSON.stringify(request)]))
  await denied(act('advance',{batch:request}))
  await denied(act('advance',{batch:step(ready,'running',3,'finish')}))
  // Nothing before Start, no sixth page, duplicate position, Private
  // page, invisible read, extra authority, cookies or version substitution.
  for (const patch of [
    {phase:'present'},{visible:false},{visible:'true'},{source_version:2},{alias:'g_unknown'},
    {pages:[]},{pages:pages(6)},{pages:[group.pages[0],group.pages[0]]},
    {pages:[{...group.pages[0],private:true}]},{pages:[{ref:randomUUID()}]},
    {pages:[{...group.pages[0],url:'https://example.org'}]},{cookies:true},{cookies:null},
    {headers:{Cookie:'synthetic'}},{press:'button'},{type:'words'},{form:true},{save:true},{completed:1},
  ]) await denied(act('advance',{batch:request,group:{...group,...patch}}))
  for (const patch of [{operation:'press'},{operation:'write'},{operation:'type'},{operation:'stage'},
    {operation:'capture'},{attempt:1},{delay_ms:10},{ordinal:1},{node_id:'start'},{loop_path:[1]}])
    await denied(act('advance',{batch:issue(ready,patch),group}))
  await denied(act('advance',{batch:{...request,requests:[...request.requests,...request.requests]},group}))
  await denied(act('advance',{batch:request,group,profile:'private'}))
  equal(await count(auth.run_id,'wakes'),0,'nothing issued without an eligible Start')
  const issued=await advance(request,group)
  equal(issued.deliveries.length,1)
  equal(await advance(request,group),issued,'exact event replay never reissues the delivery')
  const reversed={...group,pages:[...group.pages].reverse()}
  await denied(act('advance',{batch:request,group:reversed}))
  await denied(act('claim',auth))
  await denied(act('claim',{...auth,group:present(reversed)}))
  await denied(act('claim',{...auth,group:{...present(group),visible:false}}))
  await denied(act('claim',{...auth,group:present(watch(5))}))
  await denied(act('claim',{...auth,group:present(group),tab_version:2}))
  await denied(act('claim',{...auth,group:present(group)},{device_id:randomUUID()}))
  await denied(call('workflow_claim',[owner,task,client,auth.run_id,browser,0]))
  await tab('t2')
  await denied(act('claim',{...auth,group:present(group)}))
  await tab()
  const occupied={...auth,group:present(group)}
  const first=await claim(occupied)
  equal(first.pending.map(p=>p.delivery_id),issued.deliveries)
  equal(first.pending[0].operation,'read')
  equal(await claim(occupied),null,'a concurrent observer cannot take a live lease')
  const delivery_id=issued.deliveries[0]
  await denied(act('effect',{...auth,lease_id:first.lease_id,delivery_id}))
  await denied(act('reconcile',{...auth,lease_id:first.lease_id,delivery_id}))
  const receipt={delivery_id,result_ref:randomUUID()}
  const received=lease=>step(lease,'running',2,'finish',[],[receipt])
  await original(()=>q("update lemma_life.workflow_runs set lease_until=clock_timestamp()+interval '5 seconds' where run_id=$1",[auth.run_id]))
  const fresh=await claim(occupied)
  equal(fresh.lease_id!==first.lease_id,true)
  equal(fresh.pending,first.pending,'renewal attests the same read and its original deadline')
  equal(await count(auth.run_id,'assignments'),1)
  equal(await count(auth.run_id,'wakes'),1)
  const end=finish(group,3)
  await denied(act('advance',{batch:received(first),group:end}))
  const done=received(fresh)
  await denied(call('workflow_advance',[owner,task,client,JSON.stringify(done)]))
  await denied(act('advance',{batch:done}))
  await denied(act('advance',{batch:done,group:finish(reversed,3)}))
  await denied(act('advance',{batch:done,group:finish(group,6)}))
  await denied(act('advance',{batch:done,group:{...end,visible:false}}))
  await denied(act('advance',{batch:done,group:{...end,cookies:true}}))
  await denied(act('advance',{batch:{...done,requests:request.requests},group:end}))
  await denied(act('advance',{batch:{...done,receipts:[{delivery_id,result_ref:'unsafe-result'}]},group:end}))
  await denied(act('advance',{batch:{...done,receipts:[{...receipt,delivery_id:randomUUID()}]},group:end}))
  await enabled(false)
  await denied(act('advance',{batch:done,group:end}))
  await enabled(true)
  const confirmed=await advance(done,end)
  equal(await advance(done,end),confirmed)
  await denied(act('advance',{batch:done,group:finish(group,4)}))
  equal(await count(auth.run_id,'effect_receipts'),1)
  equal(await original(()=>value('select completed as result from lemma_life.workflow_group_reads where run_id=$1',[auth.run_id])),3)
  const last=await claim(auth)
  await advance(step(last,'done',3,'finish'))
  const data=await original(()=>value("select string_agg(command::text,' ') as result from lemma_life.workflow_events where run_id=$1",[auth.run_id]))
  equal(group.pages.some(p=>data.includes(p.ref)),false,'the journal contains no selection nonces')

  // Stop before dispatch and after dispatch both fence the selected read.
  // With no presence for ten minutes a claim cannot restart the browser.
  for (const stop of ['queued','claimed','away','late_receipt']) {
    const target=await prepare()
    const selection=watch(1)
    const lease=await waiting(target)
    const ticket=await advance(issue(lease),selection)
    const here={...target,group:present(selection)}
    const dispatched=stop==='queued' ? null : await claim(here)
    if (stop==='away' || stop==='late_receipt') {
      await setOld(target.run_id)
      if (stop==='away') equal(await claim(here),null)
      else equal(await act('advance',{batch:step(dispatched,'running',2,'finish',[],[
        {delivery_id:ticket.deliveries[0],result_ref:randomUUID()}]),group:finish(selection,1)}),null)
      equal(await original(()=>value('select state as result from lemma_life.workflow_runs where run_id=$1',[target.run_id])),'expired')
    } else {
      equal(await signed('workflow_stop',{run_id:target.run_id,epoch:0}),{epoch:1})
      await denied(act('claim',here))
      if (dispatched) await denied(act('advance',{batch:step(dispatched,'running',2,'finish',[],[
        {delivery_id:ticket.deliveries[0],result_ref:randomUUID()}]),group:finish(selection,1)}))
    }
    equal(await count(target.run_id,'effect_receipts'),0)
    equal(await original(()=>value('select state as result from lemma_life.workflow_wakes where delivery_id=$1',[ticket.deliveries[0]])),'cancelled')
  }
  await enabled(false)
}
