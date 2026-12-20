// @vitest-environment node
import {describe, expect, it} from 'vitest'
import {readFileSync} from 'node:fs'
import {evaluateMerge, mergeTexts} from '../../../scripts/ci/approve.mjs'
import {computeAffected} from '../../../scripts/ci/affected.mjs'
import {evaluateScope} from '../../../scripts/ci/scope.mjs'
import {planE2e} from '../../../scripts/ci/e2e-plan.mjs'
import {CORE, INTEGRATION, FINAL_TITLE, integrationHistory, taskMessage, checkTaskBase, fullCycle, coreChecks} from '../../../scripts/ci/core-route.mjs'

const initial='9eb4b755f5a8640288a8ea8cc6372d7c336fddaf', main='a'.repeat(40), sync='b'.repeat(40)
const head='c'.repeat(40), squash='d'.repeat(40), blob='e'.repeat(40), extra='f'.repeat(40)
const owner={login:'Mymayankyadav',id:69465219,type:'User'}, repo={full_name:CORE,id:1434114168}
const cfg=JSON.parse(readFileSync('ci/protected.json','utf8'))
const id='OS-L70', title=id+' Persist runs', body='Task: '+id+' · Agent: lemma-1'
const task={repo:'lemma',lane:'roadmap',done:false,lock:true,dependencies:[],scope:['src/data/workflows/**'],scope_open:false,scope_unreadable:[]}
const path='src/data/workflows/run.ts'
const time=(n:number)=>new Date(Date.UTC(2026,11,19,0,n)).toISOString()
const comment=(text:string,n=2)=>({id:n,body:text,author_association:'OWNER',created_at:time(n),updated_at:time(n)})
const ready=(h=head)=>comment(`Ready · Head: ${h}\nAgent: lemma-2`)
const checks={'fast-gate':'success',scope:'success'}
const ref=(ref:string,sha:string)=>({repo:{...repo},ref,sha})
function candidate():any {
 const raw={title,body,user:owner,state:'open',number:2210,head:ref('task/OS-L70-runs',head),
  base:ref(INTEGRATION,sync),changed_files:1,commits:1,labels:[{name:'ready'}],draft:false}
 const pr={number:raw.number,title,body,baseRef:INTEGRATION,headRef:raw.head.ref,headRepo:CORE,
  headSha:head,draft:false,state:'open',labels:['ready']}
 return {pr,raw,repo:CORE,defaultBranch:'main',board:{[id]:{...task}},headCommitDate:time(1),
  comments:[ready()],checks:{...checks},e2eMode:'full',s0:[]}
}
const taskScope=(raw:any,files:any[],board:any={[id]:task})=>evaluateScope({
 title:raw.title,body:raw.body,pr:raw,number:raw.number,headSha:raw.head.sha,board,files,protectedCfg:cfg,
 baseNext:'',headNext:'',existingFunctions:new Set()})
describe('CORE-ROUTE automatic task squash',()=>{
 it('both locked and ordinary board tasks land without a per-task review',()=>{
  for(const lock of [true,false]){
   const ctx=candidate();ctx.board[id].lock=lock
   const res=evaluateMerge(ctx)
   expect(res).toMatchObject({merge:true,needsReview:false,reviewRequired:false,approvals:[],task:id})
   expect(mergeTexts(res,body).commitMessage).toBe(taskMessage(id,body))
   expect(mergeTexts(res,body).commitMessage).not.toMatch(/Approved by/)
  }
 })
 it('requires the latest same-head Actions checks including ties and queued replacements',()=>{
  const runs=['fast-gate','scope'].map((name,i)=>({name,id:i+1,head_sha:head,app:{id:15368,slug:'github-actions'},
    started_at:time(2),completed_at:time(4),status:'completed',conclusion:'success'}))
  expect(coreChecks(runs,head,Date.parse(time(1)))).toEqual(checks)
  for(const bad of [{head_sha:extra},{app:{id:1,slug:'github-actions'}},{app:{id:15368,slug:'other'}},
    {status:'queued',started_at:null,completed_at:null},{conclusion:'failure'},{completed_at:null}]){
    const next={...runs[0],id:10,...bad}
    expect(coreChecks([...runs,next],head,Date.parse(time(1)))['fast-gate']).not.toBe('success')
  }
  expect(coreChecks(runs,head,Date.parse(time(3)))['fast-gate']).not.toBe('success')
  const newer={...runs[0],id:11,started_at:time(7),completed_at:time(8),conclusion:'failure'}
  expect(coreChecks([...runs,newer],head,Date.parse(time(1)),Date.parse(time(6)))).toEqual(checks)
 })
 it('uses all affected shards initially and rejects audit-only coverage',()=>{
  expect(planE2e({integration:true,pr:1,agent:'lemma-1',headSha:head})).toMatchObject({mode:'full',shards:[1,2,3,4]})
  expect(planE2e({integration:true,pr:1,agent:'lemma-1',headSha:head,all:true}).shards).toHaveLength(16)
  expect(evaluateMerge({...candidate(),e2eMode:'audit'})).toMatchObject({merge:false,fullE2e:true})
 })
 it('rejects a wrong route, missing board, mismatched identity and unsafe states',()=>{
  const mutations=[
   c=>c.pr.baseRef='main',c=>c.board=null,c=>c.board[id].repo='other',c=>c.board[id].lane='control',
   c=>c.board[id].done=true,c=>c.board[id].bundle='OS-F7',c=>c.raw.head.repo.id++,
   c=>c.raw.user={id:1,login:'other'},c=>c.raw.base.repo.full_name='alternate/repo',
   c=>c.pr.headRef=c.raw.head.ref='rules/fix', c=>c.pr.body=c.raw.body='Task: OS-L81 · Agent: lemma-1',
   c=>c.pr.headRepo='fork/lemma', c=>c.pr.draft=true,c=>c.pr.state='closed',c=>c.pr.labels=[],
   c=>c.pr.labels.push('hold'),c=>c.pr.labels.push('changes-requested'),c=>c.s0=[8],
   c=>c.checks.scope='missing',c=>c.checks['fast-gate']='skipped',
   c=>c.comments.push(comment('Changes requested · Agent: lemma-3: fix this',3))]
  for(const mutate of mutations){ const c=candidate();mutate(c);expect(evaluateMerge(c).merge,String(mutate)).toBe(false) }
 })
 it('trusts only unedited two-line Ready after this commit, allowing a continuation builder',()=>{
  for(const c of [null, ready(blob),comment(`Ready\n· Head: ${head}\nAgent: lemma-1`),
   comment(`Ready · Head: ${head}\n\nAgent: lemma-1`),comment('Ready · Agent: lemma-1\n---\nHead: '+head),
   {...ready(),author_association:'NONE'}, {...ready(),updated_at:time(3)}, {...ready(),created_at:time(1),updated_at:time(1)}]){
   const ctx=candidate();ctx.comments=c?[c]:[];expect(evaluateMerge(ctx).merge).toBe(false)
  }
 })
 it('keeps Scope, protected files, lockfiles, migration safety and rename sources checked',()=>{
  const p=candidate().raw
  expect(taskScope(p,[{filename:path,status:'added'}]).failures).toEqual([])
  for(const file of [{filename:path,previous_filename:'outside.ts',status:'renamed'},
    {filename:'ci/protected.json'}, {filename:'package-lock.json'}, {filename:path,previous_filename:'package-lock.json'},
    {filename:'supabase/migrations/test.sql',status:'added',patch:'@@ -0 +1 @@\n+drop table ledger;'}]){
    const scope=file.previous_filename==='outside.ts'?task.scope:['**']
    expect(taskScope(p,[file],{[id]:{...task,scope}}).failures.length,JSON.stringify(file)).toBeGreaterThan(0)
  }
  expect(taskScope(p,[]).failures.length).toBeGreaterThan(0)
 })
})

const marker='scripts/ci/core-route.mjs'
const entry=(path:string,sha=blob)=>({path,sha,type:'blob',mode:'100644'})
function fixture():any {
 const c=candidate(),board=c.board
 board[id].done=true
 const parent=(sha:string)=>({sha})
 const merge={sha:sync,parents:[parent(initial),parent(main)],commit:{message:'inherit approved main rules\n\nAgent: chat-912454#wnmf'}}
 const landed={sha:squash,parents:[parent(sync)],commit:{verification:{verified:true},committer:{name:'GitHub'},
   message:title+' (#2210)\n\n'+taskMessage(id,body)}}
 const merged={...c.raw,state:'closed',merged:true,merged_by:owner,merged_at:time(6),merge_commit_sha:squash}
 const pr={number:2220,title:FINAL_TITLE,state:'open',draft:true,commits:2,user:owner,base:ref('main',main),head:ref(INTEGRATION,squash)}
 const trees:any={[initial]:[entry('README.md')],[main]:[entry('README.md'),entry(marker)],
   [sync]:[entry('README.md'),entry(marker)], [head]:[entry('README.md'),entry(marker),entry(path)],
   [squash]:[entry('README.md'),entry(marker),entry(path)]}
 const routes:any={
  '/pulls?state=open&base=main&head=Mymayankyadav%3Aintegration%2Flemma':[structuredClone(pr)],
  '/pulls?state=closed&base=integration%2Flemma':[structuredClone(merged)],'/pulls/2220/commits':[merge,landed],
  '/pulls/2210':merged,'/issues/2210/comments':[ready()],['/commits/'+head]:{sha:head,commit:{committer:{date:time(1)}}},
  ['/commits/'+head+'/check-runs?filter=all']:['scope','fast-gate'].map(name=>({name,head_sha:head,app:{id:15368,slug:'github-actions'},
    started_at:time(2),completed_at:time(4),status:'completed',conclusion:'success'})),
  '/pulls/2210/files':[{filename:path,status:'added',sha:blob}],'/pulls/2210/commits':[{sha:head,commit:{message:'Agent: lemma-3'}}],
  '/git/ref/heads/main':{ref:'refs/heads/main',object:{sha:main}},
  [`/compare/${initial}...${main}?per_page=1`]:{base_commit:parent(initial),merge_base_commit:parent(initial),behind_by:0,status:'ahead'},
  [`/compare/${main}...${sync}?per_page=1`]:{base_commit:parent(main),merge_base_commit:parent(main),behind_by:0,status:'ahead'}}
 for(const [sha,tree] of Object.entries(trees)){
  routes['/git/commits/'+sha]={sha,tree:{sha}}
  routes['/git/trees/'+sha+'?recursive=1']={sha,truncated:false,tree}
 }
 const get=async (key:string)=>{if(!(key in routes))throw Error('Unexpected fixture API '+key);return routes[key]}
 const replay=async(taskPr:any,files:any[])=>{
  const result=taskScope(taskPr,files,{[id]:{...board[id],done:false}})
  if(result.failures.length)throw Error(JSON.stringify(result.failures))
 }
 return {pr,merged,board,routes,trees,landed,merge,get,run:()=>integrationHistory(pr,board,replay,cfg.paths,get,get)}
}

function cycle(f:any,h=squash){
 const run={id:111,run_attempt:1,workflow_id:406408827,event:'pull_request',path:'.github/workflows/pr-gate.yml',
  head_sha:h,head_branch:INTEGRATION,repository:repo,head_repository:repo,status:'completed',conclusion:'success'}
 const matrix=Array.from({length:16},(_,i)=>`e2e-affected-${i+1}-of-16`)
 const ui=Array.from({length:4},(_,i)=>`ui-audit / chromium UI gates (${i+1}/4)`)
 const jobs=['changes','typecheck-lint','unit-affected','smoke-e2e','sql','fast-gate',...matrix,...ui].map(name=>({
  name,head_sha:h,run_attempt:1,run_id:111,status:'completed',conclusion:'success',steps:name==='changes'?
  [{name:`Full core integration PR 2220 at ${h}`,conclusion:'success'}]:[]}))
 f.routes[`/actions/runs?head_sha=${h}&event=pull_request`]=[run]
 f.routes['/actions/runs/111/attempts/1/jobs']=jobs
 return {run,jobs}
}
function repaired():any {
 const f=fixture(), r=f.routes
 const marker=cycle(f)
 const c={sha:extra,parents:[{sha:squash}],commit:{message:'fix the tested route\n\nAgent: chat-912454#wnmf'}}
 const files=[{filename:path,status:'modified',sha:extra}]
 f.pr.commits=3
 f.pr.head.sha=extra
 r['/pulls?state=open&base=main&head=Mymayankyadav%3Aintegration%2Flemma'][0].head.sha=extra
 r['/pulls/2220/commits'].push(c)
 r['/commits/'+extra]={...c,files}
 r['/git/commits/'+extra]={sha:extra,tree:{sha:extra}}
 r['/git/trees/'+extra+'?recursive=1']={sha:extra,truncated:false,tree:[entry('README.md'),entry('scripts/ci/core-route.mjs'),entry(path,extra)]}
 return {...f,marker,c,files}
}

describe('CORE-ROUTE provenance',()=>{
 it('replays a pure approved main sync and a completed task without needing a review',async()=>{
  const f=fixture(), result=await f.run()
  expect(result).toMatchObject({locked:true,ids:[id]})
  expect([...result.authors]).toEqual(expect.arrayContaining(['lemma-1','lemma-2','lemma-3']))
  await expect(checkTaskBase(f.merged,cfg.paths,f.get)).resolves.toBeUndefined()
 })
 it('supports an initial fast-forward to approved main',async()=>{
  const f=fixture();f.pr.commits=1;f.routes['/pulls/2220/commits'].shift();f.landed.parents[0].sha=main
  expect((await f.run()).ids).toEqual([id])
 })
 it('fails closed on stale rules and incomplete or untrusted history',async()=>{
  const changes=[
   f=>f.pr.number++,f=>f.pr.title='OS-L70 wrong',f=>f.pr.head.repo.id++,f=>f.pr.commits++,
   f=>f.board[id].pr=f.pr.number,f=>f.merged.merged=false,f=>f.merged.merged_by={id:4},f=>f.merged.head.sha=extra,
   f=>f.routes['/pulls?state=closed&base=integration%2Flemma'].push(f.merged),
   f=>f.routes['/issues/2210/comments']=[ready(extra)],f=>f.merged.changed_files=2,
   f=>f.routes['/pulls/2210/commits']=[],f=>f.landed.parents[0].sha=initial,f=>f.landed.commit.message='manual squash',
   f=>f.landed.commit.verification.verified=false,f=>f.merge.parents[1].sha=initial,f=>f.merge.commit.message='unsigned',
   f=>f.routes[`/compare/${initial}...${main}?per_page=1`].behind_by=1,
   f=>f.routes['/commits/'+head+'/check-runs?filter=all'][0].completed_at=time(8),
   f=>f.routes['/commits/'+head+'/check-runs?filter=all'][1].conclusion='skipped',
   f=>f.trees[main].push(entry('src/extra.ts')),f=>f.trees[sync].push(entry('src/unreviewed.ts')),
   f=>f.trees[squash].push(entry('scripts/ci/hidden.mjs')),f=>f.trees[squash].pop(),
   f=>f.trees[squash][2].mode='100755',f=>f.routes['/git/trees/'+head+'?recursive=1'].truncated=true]
  for(const mutate of changes){const f=fixture();mutate(f);await expect(f.run(),String(mutate)).rejects.toThrow()}
  const f=fixture();f.trees[sync].pop();await expect(checkTaskBase(f.merged,cfg.paths,f.get)).rejects.toThrow(/Sync/)
 })
})

const order=(i:number)=>'R-Integration-ddddddd-'+i
const approval=(i:number,h=squash)=>comment(`Approve\nOrder: ${order(i)} · Head: ${h} · Agent: codex-${order(i)}`,i+2)
function final(locked=true):any{
 const c=candidate()
 return {...c,pr:{...c.pr,title:FINAL_TITLE,number:2220,headRef:INTEGRATION,headSha:squash,baseRef:'main',body:''},
  fullCycle:'green',history:{locked,ids:[id],authors:new Set(['lemma-1'])},orders:new Set([order(1),order(2)]),
  comments:[ready(squash),approval(1),approval(2)]}
}
describe('CORE-ROUTE owner-only end review',()=>{
 it('reports one approval or two different orders when locked, never a merge',()=>{
  const c=final()
  expect(evaluateMerge(c)).toMatchObject({merge:false,ownerReady:true,needed:2})
  c.comments.pop()
  expect(evaluateMerge(c)).toMatchObject({merge:false,ownerReady:false,needsReview:true})
  c.history.locked=false
  expect(evaluateMerge(c)).toMatchObject({merge:false,ownerReady:true,needed:1})
 })
 it('blocks stale, repeated, untrusted, author, held and draft final review',()=>{
  for(const change of [c=>c.comments[1]=approval(1,head),c=>c.comments[1]=approval(2),c=>c.comments[1].author_association='NONE',
    c=>c.history.authors.add('codex-'+order(1)),c=>c.orders.delete(order(2)),c=>c.pr.labels.push('hold'),
    c=>c.pr.draft=true,c=>c.pr.headRef='task/OS-L70',c=>c.pr.title=title,c=>c.checks.scope='failure',c=>c.history=null,c=>c.fullCycle='red',c=>c.fullCycle=null,c=>c.e2eMode='none']){
    const c=final();change(c);expect(evaluateMerge(c),String(change)).toMatchObject({merge:false,ownerReady:false})
  }
 })
 it('guards deployment including manual dispatch on main alone',()=>{
  for(const file of ['pages','supabase','main-batch']){
   const text=readFileSync('.github/workflows/'+file+'.yml','utf8')
   expect(text).toContain('branches: [main]')
   expect(text).toContain("if: github.ref == 'refs/heads/main'")
   expect(text).not.toContain(INTEGRATION)
  }
 })
})

describe('One scoped fix per completed integration run',()=>{
 it('recognizes one real attempt and reruns normal task Scope for a signed fix',async()=>{
  const f=repaired()
  expect(await fullCycle(2220,squash,f.get)).toBe('green')
  expect((await f.run()).ids).toEqual([id])
  f.marker.run.conclusion='failure';f.marker.jobs[6].conclusion='failure'
  expect(await fullCycle(2220,squash,f.get)).toBe('red')
  expect((await f.run()).ids).toEqual([id])
 })
 it('rejects an unrelated run, mixed attempts, hidden paths, unscoped and unsigned fixes',async()=>{
  const cases=[f=>f.marker.run.event='workflow_dispatch',f=>f.marker.run.workflow_id++,
   f=>f.marker.run.head_sha=extra,f=>f.marker.run.head_branch='main',f=>f.marker.run.conclusion='cancelled',
   f=>f.marker.jobs[0].steps=[],f=>f.marker.jobs[6].run_attempt=2,f=>f.marker.jobs.pop(),
   f=>f.marker.jobs[7].conclusion='skipped',f=>f.marker.jobs[5].status='in_progress',
   f=>f.c.commit.message='unsigned',f=>f.c.commit.message='Co-Authored-By: Claude\n'+f.c.commit.message,
   f=>f.c.parents[0].sha=main,f=>f.files[0].filename='src/outside.ts',f=>f.board[id].scope_open=true,
   f=>f.files[0].previous_filename='src/original.ts',f=>f.files[0].filename='package-lock.json',
   f=>f.routes['/git/trees/'+extra+'?recursive=1'].tree.push(entry('hidden.ts'))]
  for(const mutate of cases){const f=repaired();mutate(f);await expect(f.run(),String(mutate)).rejects.toThrow()}
 })
 it('cannot spend a parent run again after one repair',async()=>{
  const f=repaired(), second='1'.repeat(40)
  f.pr.commits++;f.pr.head.sha=second
  f.routes['/pulls?state=open&base=main&head=Mymayankyadav%3Aintegration%2Flemma'][0].head.sha=second
  f.routes['/pulls/2220/commits'].push({...f.c,sha:second,parents:[{sha:extra}]})
  f.routes[`/actions/runs?head_sha=${extra}&event=pull_request`]=[]
  await expect(f.run()).rejects.toThrow(/completed full cycle/)
 })
 it('selects the full suite even for an ignored file before the Ready label',()=>{
  const map=JSON.parse(readFileSync('ci/test-map.json','utf8'))
  const perf=JSON.parse(readFileSync('ci/perf-checks.json','utf8'))
  const small=computeAffected({changed:['CURRENT.md'],map,perf,fullIntegration:true})
  const all=computeAffected({changed:['package-lock.json'],map,perf})
  expect(small).toMatchObject({all:true,sql:true,unit:all.unit,e2e:all.e2e})
  expect(small.unit.length).toBeGreaterThan(0);expect(small.e2e.length).toBeGreaterThan(0)
  const y=readFileSync('.github/workflows/pr-gate.yml','utf8')
  expect(y).toContain("github.head_ref == 'integration/lemma' && github.base_ref == 'main' && !github.event.pull_request.draft")
  expect(y).toContain("if: github.event_name == 'pull_request' && env.CORE_FINAL != 'true'")
  expect(y).toContain('Full core integration PR ${{ github.event.pull_request.number }} at ${{ github.event.pull_request.head.sha }}')
  expect(readFileSync('.github/workflows/ready-label.yml','utf8')).toContain("github.event.pull_request.head.ref != 'integration/lemma'")
 },20000)
})
