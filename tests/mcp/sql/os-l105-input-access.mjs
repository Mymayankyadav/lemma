// Read access follows the approval of a workflow input. Revoke ends it.
import {randomUUID, db, q, value, call, owner, other, client, task, member,
  setup, checks, equal, denied, signedIn, admin} from './fixtures/os-f14.mjs'

const manager = randomUUID(), helper = randomUUID()
const map = {plan:'Study',revision:1,port:'source',alias:'evidence',kind:'document'}
const details = name => ({name,size:101,mime:'application/pdf',sha256:'b'.repeat(64)})
const later = () => new Date(Date.now()+600000).toISOString()
const bind = async (version, allow, draft = randomUUID(), offer = null) => {
  const id = randomUUID()
  await signedIn(owner)
  const result = await call('workflow_input_bind',[task,id,draft,JSON.stringify(map),allow,version,offer && JSON.stringify(offer)])
  return offer ? {id,draft,...result} : {id,draft}
}
const access = async (id, phase = 'preview', run = null) => {
  await signedIn(owner)
  return (await call('workflow_input_access',[task,id,phase,run])).state
}
const open = async () => {
  await signedIn(owner)
  return call('workflow_input_open',[task])
}
const service = async (name, args) => {
  await admin()
  await db.exec('set role service_role')
  try { return await call(name,args) } finally { await admin() }
}
const reads = async (version, principal = client) => !!await service('drive_file_read',[owner,task,principal,version])
const grant = (file, participant = member) => service('drive_task_grant',[owner,task,participant,0,'file',file,'read',later()])
const live = () => value('select count(*)::int as result from lemma_life.drive_task_grants where revoked is null and expires>clock_timestamp()')
const store = path => q("insert into storage.objects(bucket_id,name,metadata) values ('drive-workspace',$1,$2)",
  [path,JSON.stringify({size:101,mimetype:'application/pdf'})])
async function admit(version) {
  const candidate = await service('drive_file_admission_candidate',[owner,task,manager,version])
  await store(candidate.object_path)
  equal(await service('drive_file_admit',[owner,task,manager,version,'b'.repeat(64),101]),true)
}
async function join(principal, role, reports = null) {
  await admin()
  await q('insert into auth.oauth_clients(id) values ($1)',[principal])
  await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values ($1,$2,$3,'active')",[owner,principal,role])
  const ref = await service('drive_task_join',[owner,task,principal,
    await service('drive_task_invite',[owner,task,null,role,'{}',null,reports]),role,'{}'])
  equal(await service('drive_task_confirm_participant',[owner,task,ref,true]),true)
  return ref
}
async function isolated(test) {
  await admin()
  await db.exec('begin')
  try { await test() } finally { await db.exec('rollback'); await admin() }
}

try {
  await setup('os_l96_inputs.sql',{driveTasks:true, workflows:true, fileIntake:true})
  await join(manager,'workspace')
  const worker = await join(helper,'worker',member)

  // Two files, both staged and admitted through the existing service.
  const add = async name => {
    const input = await bind(null,false,randomUUID(),details(name))
    await store(input.staging)
    const {version} = input.binding
    await admit(version)
    const file = await value('select f.ref as result from lemma_life.drive_task_files f join lemma_life.drive_task_file_versions v on f.id=v.file_id where v.ref=$1',[version])
    return {input,version,file}
  }
  const lesson = await add('Lesson.pdf'), notes = await add('Notes.pdf')
  equal(await access(notes.input.id,'revoke'),'Expired — choose again')
  equal(await reads(lesson.version),false)
  await grant(lesson.file)
  await grant(notes.file)
  await grant(lesson.file,worker)

  // An unticked input holds the whole file for its reader and nobody else.
  equal(await access(lesson.input.id),'Waiting for read access')
  equal(await reads(lesson.version),false)
  equal(await reads(notes.version),true)
  equal(await reads(lesson.version,helper),true)
  await isolated(async () => {
    await service('drive_task_grant',[owner,task,member,0,'file',lesson.file,'offer',later()])
    const next = await service('drive_file_offer',[owner,task,client,'Lesson.pdf','b'.repeat(64),101,'application/pdf','derived',lesson.file])
    await store(next.path)
    await admit(next.version)
    equal(await reads(next.version),false)
    await bind(lesson.version,true)
    equal(await reads(next.version),false)
    await bind(next.version,true)
    equal(await reads(next.version),true)
  })

  // The owner can find that input again without its draft.
  const [held,...rest] = await open()
  equal(rest,[])
  equal({...held,expires:null},{id:lesson.input.id,port:'source',name:'Lesson.pdf',number:1,reader:'Main',
    allowed:false,run:null,expires:null})
  await signedIn(other)
  await denied(call('workflow_input_open',[task]))
  await db.exec('reset role')
  await db.exec('set role anon')
  await denied(call('workflow_input_open',[task]))

  // Ticking the box replaces the row, which is enough on its own.
  const allowed = await bind(lesson.version,true,lesson.input.draft)
  equal(await access(allowed.id),'Ready')
  equal(await reads(lesson.version),true)
  equal((await open()).map(row => [row.id,row.allowed]),[[allowed.id,true]])

  // A second workflow that is still unticked does not stop the first one.
  const second = await bind(lesson.version,false)
  equal(await reads(lesson.version),true)
  equal((await open()).map(row => row.id),[allowed.id,second.id])

  await admin()
  const port = {name:map.port,value_type:'document',unit:'none'}
  const plan = {input_schema:[port],resources:[{alias:map.alias,kind:'file',ports:[port]}],
    root:{nodes:[{node_id:'start'}]},budgets:{deadline_ms:60000}}
  await q("insert into lemma_life.workflow_plans(task_id,plan_id,revision,body) select id,'Study',1,$2 from lemma_life.drive_tasks where ref=$1",[task,JSON.stringify(plan)])
  await signedIn(owner)
  const launch = slot => call('workflow_start',[task,'Study',1,slot,'now',member,'binding-id',later(),'input-reference',false])
  const run = await launch('first')
  equal(await access(allowed.id,'launch',run),'Ready')
  equal(await reads(lesson.version),true)
  equal((await open()).find(row => row.id===allowed.id).run,run)

  // The approval lasts for that run. It says nothing about a later one.
  await isolated(async () => {
    await signedIn(owner)
    await call('workflow_stop',[task,run])
    equal(await reads(lesson.version),false)
    equal((await open()).map(row => row.id),[second.id])
    equal(await access(second.id,'revoke'),'Expired — choose again')
    await grant(lesson.file)
    equal(await reads(lesson.version),true)
  })
  for (const change of ["deadline=clock_timestamp()-interval '1 second'","state='paused'"]) await isolated(async () => {
    await q('update lemma_life.workflow_runs set '+change+' where run_id=$1',[run])
    equal(await reads(lesson.version),false)
    equal((await open()).map(row => row.id),[allowed.id,second.id])
  })

  // Revoke ends the read while the run is live, with either kind of grant.
  await isolated(async () => {
    await access(second.id,'revoke')
    await admin()
    // Only the live Drive session is a stand-in here.
    await db.exec(`create or replace function lemma_life.drive_live_session(t lemma_life.drive_tasks)
      returns boolean language sql security definer set search_path='' as 'select true'`)
    for (const target of ['null','1']) {
      await q("update lemma_life.drive_task_grants set revoked=clock_timestamp() where resource_ref=$1 and access='read' and participant_id=(select id from lemma_life.drive_task_participants where ref=$2)",[lesson.file,member])
      const ref = await grant(lesson.file)
      await q('update lemma_life.drive_task_grants set file_version='+target+' where ref=$1',[ref])
      equal(await reads(lesson.version),true)
      equal(await access(allowed.id,'revoke'),'Expired — choose again')
      equal(await reads(lesson.version),false)
    }
  })
  const before = await live()
  equal(await access(allowed.id,'revoke'),'Expired — choose again')
  equal(await access(allowed.id,'read',run),'Expired — choose again')
  equal(await reads(lesson.version),false)
  equal(await live(),before-1)
  equal(await reads(lesson.version,helper),true)
  equal(await reads(notes.version),true)
  equal(await access(allowed.id,'revoke'),'Expired — choose again')
  equal(await live(),before-1)

  // Revoke before a launch, then a fresh approval and a fresh Drive grant.
  equal(await access(second.id,'revoke'),'Expired — choose again')
  equal(await open(),[])
  const fresh = await bind(lesson.version,true)
  equal(await access(fresh.id),'Expired — choose again')
  equal(await reads(lesson.version),false)
  await grant(lesson.file)
  equal(await access(fresh.id),'Ready')
  equal(await reads(lesson.version),true)
  equal(await access(fresh.id,'revoke'),'Expired — choose again')
  equal(await reads(lesson.version),false)
  await grant(lesson.file)
  equal(await reads(lesson.version),true)

  // A file input ends with its run.
  await admin()
  await q("insert into lemma_life.workflow_plans(task_id,plan_id,revision,body) select id,'Study',2,$2 from lemma_life.drive_tasks where ref=$1",
    [task,JSON.stringify({...plan,revision:2,budgets:{deadline_ms:60000,steps:4}})])
  const single = async (allow = true, draft = randomUUID(), version = lesson.version) => {
    const id = randomUUID()
    await signedIn(owner)
    await call('workflow_input_bind',[task,id,draft,JSON.stringify({...map,revision:2}),allow,version,null])
    return {id,draft}
  }
  const begin = async (input, slot = randomUUID()) => {
    await signedIn(owner)
    const id = await call('workflow_start',[task,'Study',2,slot,'now',member,'binding-id',later(),'input-reference',false])
    equal(await access(input.id,'launch',id),'Ready')
    equal(await reads(lesson.version),true)
    return id
  }
  const finish = async (id, state) => {
    const lease = await service('workflow_claim',[owner,task,client,id,'binding-id',0])
    await service('workflow_advance',[owner,task,client,JSON.stringify({protocol_version:3,run_id:id,binding_id:'binding-id',
      revision:2,epoch:lease.epoch,expected_version:lease.version,lease_id:lease.lease_id,event_id:randomUUID(),
      checkpoint:{...lease.checkpoint,state},requests:[],receipts:[]})])
  }
  const overdue = field => async id => {
    await admin()
    await q('update lemma_life.workflow_runs set '+field+"=clock_timestamp()-interval '1 second' where run_id=$1",[id])
  }
  const stop = async id => {
    await signedIn(owner)
    await call('workflow_stop',[task,id])
  }
  const ends = {done:id => finish(id,'done'), failed:id => finish(id,'failed'), expired:id => finish(id,'expired'),
    stopped:stop, deadline:overdue('deadline'), 'run grant':overdue('grant_expires')}
  for (const [name,end] of Object.entries(ends)) await isolated(async () => {
    const input = await single(), id = await begin(input)
    await end(id)
    equal(await reads(lesson.version),false,name)
    equal(await access(input.id,'read',id),'Expired — choose again',name)
    equal(await reads(notes.version),true,name)
    equal(await reads(lesson.version,helper),true,name)
    await grant(lesson.file)
    equal(await reads(lesson.version),true,name)
    equal(await open(),[],name)
    // The next run has its own input.
    const next = await single(), following = await begin(next)
    await stop(following)
    equal(await reads(lesson.version),false,name)
  })

  // A paused run keeps its input, listed with Revoke.
  await isolated(async () => {
    const input = await single(), id = await begin(input)
    await signedIn(owner)
    equal(await call('workflow_set_paused',[task,id,0,0,true]),true)
    equal(await reads(lesson.version),true)
    equal((await open()).map(row => row.id),[input.id])
    equal(await access(input.id,'revoke'),'Expired — choose again')
    equal(await reads(lesson.version),false)
  })

  // Another choice replaces the input.
  for (const allow of [true,false]) await isolated(async () => {
    const input = await single()
    await single(allow,input.draft,notes.version)
    equal(await access(input.id),'Replaced — review again')
    equal(await reads(lesson.version),false)
    equal(await reads(notes.version),allow)
    equal((await open()).map(row => row.name),['Notes.pdf'])
    await grant(lesson.file)
    equal(await reads(lesson.version),true)
  })
  await isolated(async () => {
    const input = await single()
    await single(false,input.draft)
    equal(await reads(lesson.version),false)
    await single(true,input.draft,notes.version)
    equal(await reads(lesson.version),false)
    equal(await reads(notes.version),true)
    await grant(lesson.file)
    equal(await reads(lesson.version),true)
  })
  await isolated(async () => {
    const input = await single(), id = await begin(input)
    await single(false,input.draft,notes.version)
    equal(await access(input.id,'read',id),'Replaced — review again')
    equal(await reads(lesson.version),false)
  })
  // The same choice again with the tick needs no second Drive grant.
  await isolated(async () => {
    const input = await single()
    await single(true,input.draft)
    equal(await reads(lesson.version),true)
    await single(false,input.draft)
    equal(await reads(lesson.version),false)
    const allowed = await single(true,input.draft)
    equal(await reads(lesson.version),true)
    await stop(await begin(allowed))
    equal(await reads(lesson.version),false)
  })

  // A newer version replaces the file.
  await isolated(async () => {
    const input = await single(), id = await begin(input)
    await service('drive_task_grant',[owner,task,member,0,'file',lesson.file,'offer',later()])
    const next = await service('drive_file_offer',[owner,task,client,'Lesson.pdf','b'.repeat(64),101,'application/pdf','derived',lesson.file])
    await store(next.path)
    await admit(next.version)
    equal(await access(input.id,'read',id),'Replaced — review again')
    equal(await reads(lesson.version),false)
    equal(await reads(next.version),false)
    await grant(lesson.file)
    equal(await reads(next.version),true)
  })

  // Two inputs for one file.
  await isolated(async () => {
    const one = await single(), two = await single()
    const first = await begin(one), next = await begin(two)
    await finish(first,'done')
    equal(await reads(lesson.version),true)
    equal((await open()).map(row => row.id),[two.id])
    await single(false,one.draft,notes.version)
    equal(await reads(lesson.version),true)
    await stop(next)
    equal(await reads(lesson.version),false)
    await grant(lesson.file)
    equal(await reads(lesson.version),true)
  })

  // Listing and Revoke remain while the features are off.
  const last = await bind(lesson.version,false)
  await admin()
  await q("update public.settings set flags='{}' where user_id=$1",[owner])
  equal((await open()).map(row => row.id),[last.id])
  equal(await access(last.id,'revoke'),'Expired — choose again')
  equal(await open(),[])
  equal(await reads(lesson.version),false)
  console.log('PASS OS-L105 input access',checks,'database checks')
} finally {
  await db.close()
}
