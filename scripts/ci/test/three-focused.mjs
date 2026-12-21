import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CORE, INTEGRATION, FINAL_TITLE, fullCycle, integrationHistory, taskMessage } from '../core-route.mjs';
import { checkRunners, runRound } from '../core-focused.mjs';
import { focusPlan } from '../focused-plan.mjs';
import { focusDigest, threeRounds, taskRounds, taskHistory, earlierFinals } from '../focused-proof.mjs';

const head='a'.repeat(40), base='b'.repeat(40), number=2220, modeled={number,head,base};
const body='Task: OS-L70 · Agent: lemma-1\nFocused tests: tests/unit/flags.test.ts, tests/unit/workflows/';
const repo={id:1434114168,full_name:CORE};
const ref=(ref,sha)=>({ref,repo:{...repo},sha});
const time=n=>new Date(Date.UTC(2026,11,19,2,n)).toISOString();
const board={'OS-L70':{repo:'lemma',lock:true,lane:'roadmap',done:false,scope:['src/**']}};
const row=(name,a,b,conclusion='success')=>({name,started_at:time(a),completed_at:time(b),status:'completed',conclusion,
  run_id:121,run_attempt:1,head_sha:head,steps:[]});
function fixture(role='task',record=modeled){
  const {number,head,base}=record;
  const final=role==='final';
  const pr={number,body,title:final?FINAL_TITLE:'OS-L70 Workflow',user:{id:69465219,login:'Mymayankyadav'},
    base:ref(final?'main':INTEGRATION,base),head:ref(final?INTEGRATION:'task/OS-L70',head),labels:[],state:'open',draft:false};
  const run={id:121,run_attempt:1,head_sha:head,head_branch:pr.head.ref,event:'pull_request',
    repository:repo,head_repository:repo,created_at:time(1),status:'completed',conclusion:'success',
    workflow_id:final?406408827:123,path:'.github/workflows/'+(final?'pr-gate':'core-focused')+'.yml'};
  const prefix=final?'core-final-focus / ':'';
  const jobURL=id=>'https://github.com/'+CORE+'/actions/runs/121/job/'+id;
  const plan={...row(prefix+'focus-plan',4,5),id:788,html_url:jobURL(788)};
  const digest=focusDigest(number,pr.base.ref,head,body);
  const slots=[1,2,3].map(n=>({
    ...row(prefix+'core-focused-'+n,6,13),
    id:788+n,html_url:jobURL(788+n),steps:[
      {...row('Validate focused paths and runners',6,7),number:7},
      {...row('Core '+role+' PR '+number+' at '+head+' plan '+digest+' slot '+n,8,12),number:8},
      {...row('Every selected command exited',12,12),number:9},
    ],
  }));
  const job=slots[0],rounds=slots.map(j=>j.steps[1]),jobs=[plan,...slots];
  const checks=slots.map(j=>({...j,id:j.id+1000,details_url:j.html_url,app:{id:15368,slug:'github-actions'}}));
  const check=checks[0];
  const changes=row('changes',1,2);
  changes.steps.push({name:`Full core integration PR ${number} at ${head}`,conclusion:'success'});
  const suites=['smoke-e2e',...Array.from({length:16},(_,i)=>'e2e-affected-'+(i+1)+'-of-16'),
    ...Array.from({length:4},(_,i)=>'ui-audit / chromium UI gates ('+(i+1)+'/4)')].map(name=>row(name,14,16));
  const gate=row('fast-gate',17,18);
  if(final)jobs.push(changes,row('typecheck-lint',2,3),row('unit-affected',2,3),row('sql',2,3),...suites,gate);
  for(const j of [...jobs,...checks])j.head_sha=head;
  const many=async(path,key)=>{
    if(key==='jobs'){assert.equal(path,'/actions/runs/121/attempts/1/jobs');return jobs;}
    assert.equal(key,'workflow_runs');
    assert.equal(path,(final?'/actions/runs':'/actions/workflows/core-focused.yml/runs')+'?head_sha='+head+'&event=pull_request');
    return [run];
  };
  return {pr,role,number,head,body,board,run,plan,job,slots,rounds,jobs,check,checks,changes,suites,gate,many};
}

test('setup and command exit evidence distinguish a red run from unavailable tools or timeout',()=>{
  const paths=['tests/unit/a.test.ts','tests/mcp/a.test.mjs','tests/mcp/sql/a.mjs','tests/mcp/a.test.ts','tests/e2e/a.spec.ts'];
  const calls=[];
  checkRunners(paths,(exe,args)=>calls.push([exe,...args]));
  assert.equal(calls.length,5);assert.deepEqual(calls[3],['deno','--version']);
  assert.throws(()=>checkRunners(paths,()=>{throw Error('unavailable');}),/unavailable/);
  for(const result of [{status:1},{status:2},{status:null,error:Error('unavailable')},{status:null,signal:'SIGTERM'}]) {
    let exited=0, attempts=0;
    assert.throws(()=>runRound(paths,(_exe,_args,opts)=>{
      assert.equal(opts.env.GITHUB_OUTPUT,undefined);
      attempts++;
      return attempts===2 ? result : {status:0};
    },()=>exited++),/Failed focused/);
    assert.equal(attempts,5);assert.equal(exited,result.status===1?1:0);
  }
  for(const fn of [c=>c.job.steps[0].conclusion='failure',c=>c.job.steps.at(-1).conclusion='skipped',
      c=>c.job.steps.at(-1).number=8,c=>c.job.steps[0].completed_at=time(9),
      c=>c.job.steps.at(-1).started_at=time(11),c=>c.job.steps.shift()]){
    const c=failed();fn(c);assert.equal(threeRounds({...c,role:'final'}),null,String(fn));
  }
});

test('both live planners bind ordered selectors, never require Ready before initial test execution',()=>{
  for (const role of ['task','final']) {
    const c=fixture(role), proof=focusPlan(c);
    assert.deepEqual(proof.paths,['tests/unit/flags.test.ts','tests/unit/workflows/']);
    assert.equal(proof.digest,focusDigest(number,c.pr.base.ref,head,body));
    for(const fn of [p=>p.head.sha=base,p=>p.user.id++,p=>p.base.repo.id++,p=>p.draft=true,
      p=>p.state='closed',p=>p.labels.push({name:'hold'}),p=>p.body='Task: OS-L70 · Agent: lemma-1',
      p=>p.base.ref='task/OS-L69']) {
      const x=fixture(role);fn(x.pr);assert.throws(()=>focusPlan(x));
    }
  }
});
test('the exact three distinct successful rounds on this head and this attempt are required',()=>{
  for(const role of ['task','final']){
    assert.equal(threeRounds(fixture(role)).state,'green');
    for(const fn of [
      c=>c.head=base,c=>c.body=body+', tests/unit/other.test.ts',c=>c.headAt=Date.parse(time(7)),
      c=>c.cutoff=Date.parse(time(11)),c=>c.job.steps.pop(),c=>c.job.steps.reverse(),
      c=>c.job.steps.push({...c.rounds[0]}),c=>c.rounds[1].name=c.rounds[0].name,
      c=>c.rounds[2].started_at=time(6),c=>c.rounds[1].conclusion='skipped',
      c=>c.plan.status='queued',c=>c.plan.run_attempt=2,c=>c.jobs.push({...c.plan}),
      c=>c.job.head_sha=base,c=>c.job.run_id=122,c=>c.job.status='in_progress',
      c=>c.job.conclusion='failure',c=>c.job.name='core-preview',c=>c.rounds[0].conclusion='failure',
    ]){
      const c=fixture(role);fn(c);assert.equal(threeRounds(c),null,String(fn));
    }
  }
});
const taskCheck=c=>taskRounds(c.pr,c.checks,Date.parse(time(0)),Date.parse(time(20)),c.many);
test('the merge check requires the real task workflow and Actions check with the same job URL',async()=>{
  assert.equal(await taskCheck(fixture()),true);
  for(const fn of [
    c=>c.check.app.id++,c=>c.check.name='core-preview',c=>c.check.status='queued',c=>c.check.details_url+='/x',
    c=>c.run.head_branch='task/OS-L71',c=>c.run.event='workflow_dispatch',c=>c.run.conclusion='failure',
    c=>c.run.head_repository={...repo,id:111},c=>c.run.path='.github/workflows/core-preview.yml',
    c=>c.pr.body=body+', tests/unit/additional.test.ts',c=>c.rounds[2].conclusion='cancelled'
  ]) {
    const c=fixture();fn(c);assert.equal(await taskCheck(c),false,String(fn));
  }
  const c=fixture();
  assert.equal(await taskRounds(c.pr,[...c.checks,{...c.check,status:'queued',started_at:null}],0,Infinity,c.many),false);
  assert.equal(await taskRounds(c.pr,c.checks,0,Date.parse(time(7)),c.many),false);
});
test('reversed timestamps, mismatched job URLs and nonascending step numbers carry no credit',async()=>{
  for(const fn of [
    c=>c.check.completed_at=time(5),c=>c.check.started_at=time(14),c=>c.run.created_at=time(16),
    c=>c.job.id++,c=>c.job.id=undefined,c=>c.rounds[0].number=0,c=>c.rounds[1].number=7,
    c=>c.job.steps.reverse().forEach((s,i)=>s.number=i+1),c=>c.job.steps.forEach((s,i)=>s.number=9-i),
    c=>c.check.details_url=c.job.html_url='https://github.com/'+CORE+'/actions/runs/121/job/999',
    c=>c.check.details_url=c.job.html_url='https://github.com/other/repo/actions/runs/121/job/789'
  ]){
    const c=fixture();fn(c);assert.equal(await taskCheck(c),false,String(fn));
  }
  const c=fixture();c.check.started_at=time(5);c.check.completed_at=time(14);
  assert.equal(await taskCheck(c),true);
});
const full=c=>fullCycle(number,head,c.many,{body:c.pr.body});
function failed(){
  const c=fixture('final');
  c.run.conclusion=c.rounds[1].conclusion=c.slots[1].conclusion=c.gate.conclusion='failure';
  for(const s of c.suites)s.conclusion='skipped';
  return c;
}
test('full integration cannot start until three passes and still requires every full-suite job',async()=>{
  assert.equal(await full(fixture('final')),'green');
  for(const fn of [c=>c.suites[2].started_at=time(9),c=>c.suites[1].conclusion='skipped',
      c=>c.plan.conclusion='failure',c=>c.changes.steps=[],c=>c.job.steps.pop(),
      c=>c.pr.body=body+', tests/unit/later.test.ts',c=>c.jobs.pop()]) {
    const c=fixture('final');fn(c);assert.equal(await full(c),null,String(fn));
  }
  const c=fixture('final');c.run.conclusion=c.suites[5].conclusion=c.gate.conclusion='failure';
  assert.equal(await full(c),'red');
});
test('a failed focused chain never permits a repair, even with a complete preflight',async()=>{
  const red=failed();
  assert.equal(threeRounds({...red,role:'final'}).state,'red');
  assert.equal(await full(red),null);
  assert.equal(await fullCycle(number,head,red.many,{}),null);
  for(const job of red.suites)job.conclusion='success';
  assert.equal(await full(red),null);
  assert.equal(await fullCycle(number,head,red.many,{}),null);
  for(const fn of [
    c=>c.rounds[2].conclusion='cancelled',c=>c.rounds[0].status='queued',c=>c.rounds[1].conclusion='success',
    c=>c.plan.conclusion='failure',c=>c.rounds[1].name='other',c=>c.rounds[2].name=c.rounds[0].name,
    c=>c.job.steps.pop(),c=>c.run.conclusion='cancelled',c=>c.suites[0].conclusion='failure',
    c=>c.changes.steps=[],c=>c.gate.conclusion='success',c=>c.job.head_sha=base,
    c=>c.jobs.find(j=>j.name==='sql').conclusion='failure'
  ]) {
    const c=failed();fn(c);assert.equal(await full(c),null,String(fn));
  }
  const c=fixture('final');
  c.suites[2].conclusion=c.run.conclusion=c.gate.conclusion='failure';
  c.pr.body='another head now owns this integration PR';
  assert.equal(await full(c),null);
  assert.equal(await fullCycle(number,head,c.many,{}),'red');
  c.rounds[2].name=c.rounds[2].name.replace(/plan \w+ /,'plan '+'b'.repeat(64)+' ');
  assert.equal(await fullCycle(number,head,c.many,{}),null);
});
test('completed preflight failures preserve the remaining diagnostics and can only end red',async()=>{
  const checks=[
    ['typecheck-lint','Check core CI planning and proof rules'],
    ['typecheck-lint','Run npx tsc -b'],
    ['typecheck-lint','Build the full integration'],
    ['typecheck-lint','Run node scripts/ci/lint.mjs'],
    ['typecheck-lint','Block v7 token, contrast and colour-blind regressions'],
    ['unit-affected','Unit tests (everything, shared code changed)'],
    ['sql','SQL tests (all blocking scripts; the timing check notif1b-stress runs in perf-report)']
  ];
  for(const [name,stepName] of checks) {
    const c=fixture('final'), pre=c.jobs.find(j=>j.name===name);
    pre.conclusion=c.run.conclusion=c.gate.conclusion='failure';
    pre.steps=[row(stepName,2,3,'failure')];
    assert.equal(await full(c),'red',name);
    c.suites[0].conclusion='skipped';assert.equal(await full(c),null);
    c.suites[0].conclusion='success';pre.conclusion='cancelled';assert.equal(await full(c),null);
    pre.conclusion='skipped';assert.equal(await full(c),null);
    pre.conclusion='failure';pre.completed_at=time(8);assert.equal(await full(c),null);
    const red=failed(), job=red.jobs.find(j=>j.name===name);
    job.conclusion='failure';job.steps=[row(stepName,2,3,'failure')];
    assert.equal(await full(red),null);
    job.steps[0].name='Run npm ci';assert.equal(await full(red),null);
    job.steps[0].name=stepName;job.steps[0].status='in_progress';assert.equal(await full(red),null);
    job.steps[0].status='completed';job.steps[0].completed_at=time(4);assert.equal(await full(red),null);
    job.steps[0].completed_at=time(3);job.steps.push(row('Run npm ci',2,3,'failure'));
    assert.equal(await full(red),null);
    job.steps.pop();job.conclusion='timed_out';assert.equal(await full(red),null);
  }
});
test('only a valid changes plan and terminal noncancelled checks start the final focus job',()=>{
  const gate=readFileSync('.github/workflows/pr-gate.yml','utf8');
  const start=gate.split('  core-final-focus:')[1].split('    permissions:')[0];
  assert.match(start,/always\(\) && !cancelled\(\)/);
  assert.match(start,/needs.changes.result == 'success'/);
  assert.match(start,/needs.changes.outputs.final == 'true'/);
  for(const name of ['unit-affected','typecheck-lint','sql'])
    assert.ok(start.includes("(needs."+name+".result == 'success' || needs."+name+".result == 'failure')"));
});
test('workflow keeps pre-Ready execution separate from landing and delays each full e2e job',()=>{
  const read=path=>readFileSync(path,'utf8');
  const wf=read('.github/workflows/core-focused.yml'), gate=read('.github/workflows/pr-gate.yml');
  assert.match(read('.github/workflows/review-merge.yml'),/workflows: .*'Core focused runs'/);
  assert.equal(wf.match(/run: node scripts\/ci\/core-focused.mjs/g).length,2);
  assert.match(wf,/steps.selected.outputs.exited == 'true'/);
  assert.match(wf,/fail-fast: false\s+matrix:\s+slot: \[1, 2, 3\]/);
  assert.match(wf,/name: core-focused-\$\{\{ matrix.slot \}\}/);
  assert.match(wf,/cancel-in-progress: false/);
  assert.match(wf,/timeout-minutes: 45/);
  assert.match(gate,/cancel-in-progress: .*?!\(github.head_ref == 'integration\/lemma'/);
  assert.match(gate,/node --test scripts\/ci\/test\/\*.mjs/);
  assert.match(wf,/FOCUS_PREPARE: 'true'/);
  assert.equal(wf.match(/steps.prepared.outcome == 'success'/g).length,1);
  assert.doesNotMatch(wf,/['"]ready['"]|: write|secrets\.|workflow_dispatch|pull_request_target/);
  assert.match(wf,/branches: \['integration\/lemma'\]/);
  assert.equal(gate.match(/needs.core-final-focus.result == 'success'/g).length,3);
  assert.match(gate,/\["unit-affected","sql","core-final-focus"\]/);
  assert.match(read('scripts/ci/approve.mjs'),/!await taskRounds\(pr,runs,headAt\)/);
  assert.match(read('scripts/ci/core-route.mjs'),/await taskRounds\(task,checks,headAt,merged,many\)/);
});

function historicalReplay(squash='c'.repeat(40),record=modeled){
  const {number,head,base}=record;
  const initial='9eb4b755f5a8640288a8ea8cc6372d7c336fddaf', blob='d'.repeat(40);
  const f=fixture('task',record), owner={...f.pr.user,type:'User'};
  const merged={...f.pr,commits:1,changed_files:1,merged_at:time(20),merged_by:owner,
    state:'closed',merged:true,merge_commit_sha:squash};
  const task='OS-L70', path='src/workflows/changed.ts';
  const final={user:owner,state:'open',title:FINAL_TITLE,commits:1,number:2221,head:ref(INTEGRATION,squash),base:ref('main',base)};
  const repaired='e'.repeat(40), changedBlob='f'.repeat(40);
  const entry=path=>({type:'blob',mode:'100644',sha:blob,path});
  const markers=[entry('scripts/ci/core-route.mjs'),entry('scripts/ci/focused-proof.mjs')];
  const checks=['scope','fast-gate'].map(name=>({...f.check,name}));
  const routes={
    '/pulls?state=open&base=main&head=Mymayankyadav%3Aintegration%2Flemma':[final],
    '/pulls?state=closed&base=integration%2Flemma':[merged],
    '/pulls/2221/commits':[{sha:squash,parents:[{sha:base}],commit:{verification:{verified:true},committer:{name:'GitHub'},
      message:`${f.pr.title} (#${number})\n\n${taskMessage(task,body)}`}}],
    ['/pulls/'+number]:merged,
    [`/pulls/${number}/files`]:[{filename:path,status:'added',sha:blob}],
    [`/pulls/${number}/commits`]:[{sha:head,commit:{message:'Agent: lemma-1'}}],
    [`/issues/${number}/comments`]:[{id:1,body:'Ready · Head: '+head+'\nAgent: lemma-2',
      created_at:time(16),updated_at:time(16),author_association:'OWNER'}],
    ['/commits/'+head]:{sha:head,commit:{committer:{date:time(0)}}},
    ['/commits/'+head+'/check-runs?filter=all']:checks,
    [`/compare/${initial}...${base}?per_page=1`]:{status:'ahead',behind_by:0,base_commit:{sha:initial},merge_base_commit:{sha:initial}},
  };
  const read=async (key,name)=>{
    if(key.startsWith('/actions/runs?head_sha='+squash))return [parent.run];
    if(key==='/actions/runs/'+parent.run.id+'/attempts/1/jobs')return parent.jobs;
    if(key.startsWith('/actions/'))return f.many(key,name);
    if(key.startsWith('/git/commits/')){const sha=key.split('/').at(-1);return {sha,tree:{sha}};}
    if(key.startsWith('/git/trees/')){
      const sha=key.split('/').at(-1).slice(0,40);
      const file=sha===repaired?{...entry(path),sha:changedBlob}:entry(path);
      return {sha,truncated:false,tree:sha===base?markers:[...markers,file]};
    }
    assert.ok(key in routes,key);return routes[key];
  };
  const parent=failed();
  parent.run.head_sha=squash;
  parent.run.id=122;
  for(const j of parent.jobs){
    j.head_sha=squash;
    j.run_id=parent.run.id;
    if(j.html_url)j.html_url=j.html_url.replace('/runs/121/','/runs/122/');
  }
  for(const [i,s] of parent.rounds.entries()){
    s.name='Core final PR 2221 at '+squash+' plan '+focusDigest(2221,'main',squash,body)+' slot '+(i+1);
  }
  parent.changes.steps[0].name='Full core integration PR 2221 at '+squash;
  return {initial,squash,f,merged,task,path,final,repaired,changedBlob,entry,markers,checks,routes,read,parent};
}

test('historical task replay requires the original passes after sync and a genuine full cycle before repair',async()=>{
  const {squash,f,task,path,final,repaired,changedBlob,markers,checks,routes,read,parent}=historicalReplay();
  const replay=()=>integrationHistory(final,{[task]:{...board[task],done:true,scope_open:false}},async()=>{},['scripts/ci/**'],read,read);
  await assert.rejects(replay(),/Missing original three/);
  checks.push(...f.checks);
  assert.deepEqual((await replay()).ids,[task]);
  f.rounds[2].conclusion='failure';
  await assert.rejects(replay(),/Missing original three/);
  f.rounds[2].conclusion='success';
  const repair={sha:repaired,parents:[{sha:squash}],commit:{message:'Fix tested task\n\nAgent: chat-912454#wnmf'}};
  routes['/commits/'+repaired]={...repair,files:[{filename:path,status:'modified',sha:changedBlob}]};
  routes['/pulls/2221/commits'].push(repair);
  final.head.sha=repair.sha;
  final.commits=2;
  // The failed focus is real. A withheld full run cannot authorize the repair.
  assert.equal(threeRounds({...parent,role:'final',number:2221,head:squash}).state,'red');
  await assert.rejects(replay(),/a completed full cycle on its parent/);
  parent.rounds[1].conclusion=parent.slots[1].conclusion='success';
  await assert.rejects(replay(),/a completed full cycle on its parent/);
  for(const suite of parent.suites)suite.conclusion='success';
  parent.suites[1].conclusion='failure';
  assert.deepEqual((await replay()).ids,[task]);
  routes['/pulls/2221/commits'].pop();
  final.head.sha=squash;
  final.commits=1;
  f.rounds[2].conclusion='failure';
  markers.pop();
  assert.deepEqual((await replay()).ids,[task]);
});

test('each runner starts after the plan, independent of the other two completion times',async()=>{
  for(const order of [[1,2,3],[2,1,3],[3,1,2],[1,3,2],[2,3,1],[3,2,1]]){
    const c=fixture();
    for(const [i,n] of order.entries()){
      c.slots[n-1].completed_at=c.checks[n-1].completed_at=time(13+i);
    }
    c.jobs.splice(1,3,...order.map(n=>c.slots[n-1]));
    c.checks.reverse();
    assert.equal(await taskCheck(c),true);
    assert.equal(threeRounds(c).end,Date.parse(time(15)));
  }
  for(const change of [
    c=>c.jobs.splice(2,1),c=>c.jobs.push({...c.job}),c=>c.slots[1].name=c.slots[2].name,
    c=>c.slots[1].id=c.slots[2].id,c=>c.slots[1].html_url=c.slots[2].html_url,
    c=>c.checks[1].details_url=c.checks[2].details_url,c=>c.checks[1].id=c.checks[2].id,
    c=>c.job.check_run_url='https://api.github.com/repos/'+CORE+'/check-runs/12345',
    c=>c.run.run_attempt=2,c=>c.slots[2].run_attempt=2,c=>c.slots[2].started_at=time(2),
    c=>c.slots[2].conclusion='timed_out',c=>c.slots[2].steps[2].status='queued',
    c=>c.slots[2].steps.push(row('Post checkout',12,13,'failure')),
    c=>c.slots[2].steps.push({...c.rounds[2]}),c=>c.jobs.push({...c.job,name:'core-focused-4'}),
    c=>c.checks.push({...c.check,name:'core-focused-4'}),c=>c.plan.html_url=c.job.html_url,
    c=>c.run.repository={...repo,id:1},c=>c.checks[1].app.slug='non-actions',
    c=>c.checks[2].started_at=null,c=>c.slots[1].completed_at=null,
    c=>c.pr.base.ref='task/OS-L69',c=>c.pr.body=body.replace(', ',',  '),
  ]){
    const c=fixture();change(c);assert.equal(await taskCheck(c),false,String(change));
  }
});

function prior(c,selection=body.replace(', ',',  ')){
  const old=fixture(c.role);
  old.run.id=120;
  const key=focusDigest(number,old.pr.base.ref,head,selection);
  for(const j of old.jobs) {
    j.run_id=120;
    if(!j.html_url) continue;
    j.id+=100;
    j.html_url='https://github.com/'+CORE+'/actions/runs/120/job/'+j.id;
  }
  old.rounds.forEach((s,i)=>s.name='Core '+c.role+' PR '+number+' at '+head+' plan '+key+' slot '+(i+1));
  old.checks.forEach((check,i)=>{
    check.id+=100;
    check.details_url=old.slots[i].html_url;
  });
  c.checks.push(...old.checks);
  c.many=async (path,key)=>{
    if(key==='workflow_runs')return [c.run,old.run];
    if(path==='/actions/runs/120/attempts/1/jobs')return old.jobs;
    assert.equal(path,'/actions/runs/121/attempts/1/jobs');
    return c.jobs;
  };
  return old;
}

test('same-head selection changes keep previous failures and incomplete slots visible',async()=>{
  const c=fixture();
  assert.equal(await taskCheck(c),true);
  const key=focusDigest(number,INTEGRATION,head,body);
  assert.equal(focusDigest(number,INTEGRATION,head,body+'\nNotes revised'),key);
  assert.notEqual(focusDigest(number,INTEGRATION,head,body.replace(', ',',  ')),key);
  assert.notEqual(focusDigest(number,INTEGRATION,head,body+', tests/unit/flags.test.ts'),key);
  assert.equal((await taskHistory(c.pr,c.checks,0,Infinity,c.many,122)).latest.key,key);
  prior(c);
  assert.equal(await taskCheck(c),true);
  c.pr.body=body.replace(', ',',  ');
  assert.equal(await taskCheck(c),false);
  for(const change of [
    old=>old.run.status='in_progress',old=>old.run.conclusion='cancelled',old=>old.run.run_attempt=2,
    old=>old.jobs.pop(),old=>old.rounds[1].name='missing',old=>old.slots[1].status='in_progress',
    old=>old.checks[1].status='queued',old=>old.checks[0].details_url+='/changed',
    old=>old.checks[2].conclusion=old.slots[2].conclusion=old.rounds[2].conclusion=old.run.conclusion='failure',
  ]){
    const next=fixture();change(prior(next));assert.equal(await taskCheck(next),false,String(change));
  }
  const lost=fixture();prior(lost);
  lost.many=async (path,key)=>{
    if(key==='workflow_runs')return [lost.run];
    return lost.jobs;
  };
  assert.equal(await taskCheck(lost),false);
});

test('skipped duplicate event cannot supply evidence and cannot discard an older success',async()=>{
  const c=fixture(),old=prior(c,body);
  c.checks.splice(0,3);
  c.slots.forEach(j=>j.conclusion='skipped');
  assert.equal(await taskCheck(c),true);
  old.rounds[0].conclusion='failure';
  assert.equal(await taskCheck(c),false);
  const empty=fixture();
  empty.slots.forEach(j=>j.conclusion='skipped');
  empty.checks.length=0;
  assert.equal(await taskCheck(empty),false);
});

test('a second final integration cannot erase an earlier failure or bypass an unfinished cohort',async()=>{
  const c=fixture('final');
  prior(c);
  assert.equal(await full(c),'green');
  for(const change of [
    old=>old.run.conclusion='failure',old=>old.run.status='in_progress',old=>old.run.run_attempt=2,
    old=>old.rounds[0].conclusion='failure',old=>old.job.steps.pop(),old=>old.plan.conclusion='cancelled',
    old=>old.slots[1].status='queued',old=>old.run.path='.github/workflows/core-preview.yml',
  ]){
    const latest=fixture('final'),old=prior(latest);
    change(old);
    assert.equal(await earlierFinals(number,head,[old.run],latest.run.id,latest.many),false);
    assert.equal(await full(latest),null,String(change));
  }
});

test('failed focused Playwright slots keep only diagnostics after the exit witness',()=>{
  const workflow=readFileSync('.github/workflows/core-focused.yml','utf8');
  const label='Keep focused Playwright failures';
  const [runner,upload,...extra]=workflow.split('      - name: '+label+'\n');
  assert.ok(upload && !extra.length);
  assert.ok(runner.includes('run: echo "Every selected command exited on this runner"'));
  assert.doesNotMatch(runner.slice(runner.indexOf('        id: selected')),/continue-on-error/);
  assert.match(upload,/uses: actions\/upload-artifact@v4/);
  assert.ok(upload.includes("if: ${{ failure() && !cancelled() && steps.selected.outcome == 'failure' && contains(env.FOCUS_PATHS, 'tests/e2e/') }}"));
  assert.ok(upload.includes('name: focused-playwright-${{ github.event.pull_request.head.sha }}-slot-${{ matrix.slot }}-attempt-${{ github.run_attempt }}'));
  assert.match(upload,/continue-on-error: true/);
  assert.deepEqual(upload.split('path: |\n')[1].split('          if-no-files-found:')[0].trim().split(/\s+/),[
    'test-results/*/trace.zip','test-results/*/test-failed-*.png','test-results/*/error-context.md']);
  assert.match(upload,/if-no-files-found: ignore\s+retention-days: 3\s*$/);
  for(const role of ['task','final']){
    const c=fixture(role);
    c.slots.forEach(job=>job.steps.push({...row(label,12,13,'skipped'),number:10}));
    assert.equal(threeRounds(c).state,'green');
    c.job.conclusion=c.rounds[0].conclusion='failure';
    c.job.steps.at(-1).conclusion='success';
    assert.equal(threeRounds(c).state,'red');
    c.job.steps.splice(2,1);
    assert.equal(threeRounds(c),null);
  }
});

const previousMain='75ba1702aa259112204228e6900541f79b2580ae';
const utcMain='c1274cc9f041e261840eb30d0970a635bff329d5';
const utcPath='tests/mcp/audit/native-delivery.test.ts';

// Replay a verified squash followed by a direct, two-parent sync.
function utcHistory({prior=previousMain,record,incoming=record?.parents[1].sha??utcMain,linked=true,dirty=false}={}){
  const h=historicalReplay(record?.parents[0].sha);
  const {initial,squash,f,merged,task,path,final,entry,markers,checks,routes}=h;
  const sync=record??{sha:'5'.repeat(40),parents:[{sha:squash},{sha:incoming}],commit:{message:'Sync\n\nAgent: chat-912454#wnmf'}};
  const commits=routes['/pulls/2221/commits'];
  merged.base.sha=commits[0].parents[0].sha=prior;
  commits.push(sync);
  final.head.sha=sync.sha;
  final.base.sha=incoming;
  final.commits=2;
  checks.push(...f.checks);
  const ahead=sha=>({status:'ahead',behind_by:0,base_commit:{sha},merge_base_commit:{sha}});
  routes['/compare/'+initial+'...'+prior+'?per_page=1']=ahead(initial);
  routes['/compare/'+prior+'...'+incoming+'?per_page=1']=ahead(prior);
  routes['/compare/'+utcMain+'...'+incoming+'?per_page=1']=linked?ahead(utcMain):{status:'diverged',behind_by:1};
  const old={...entry(utcPath),sha:'3ff7ac56e8ab1e1f5fd9c85381e367998e503077'};
  const next={...entry(utcPath),sha:'cece77dea3b428edf1d1b10a5ef8a4bf8f513f1b'};
  const delta=entry(dirty?utcPath:path);
  if(dirty)Object.assign(routes['/pulls/2220/files'][0],{filename:utcPath,status:'modified'});
  const before=dirty?[...markers,delta]:[...markers,old,delta];
  const main=[...markers,next,entry('scripts/ci/test/three-focused.mjs')];
  const result=dirty?[...main]:[...main,delta];
  const trees={[prior]:[...markers,old],[squash]:before,[head]:before,[incoming]:main,[sync.sha]:result};
  const read=async(key,name)=>{
    const tree=sync.commit.tree;
    if(tree && key==='/git/commits/'+sync.sha)return {sha:sync.sha,tree};
    if(!key.startsWith('/git/trees/'))return h.read(key,name);
    const sha=key.split('/').at(-1).slice(0,40);
    return {sha,truncated:false,tree:trees[tree?.sha===sha?sync.sha:sha]};
  };
  const done={...board[task],done:true,scope_open:false,scope:['src/**',utcPath]};
  const replay=()=>integrationHistory(final,{[task]:done},async()=>{},['scripts/ci/**'],read,read);
  return {replay,old,next,main,result,sync,entry,routes};
}

test('#2221 sync admits the approved clock transition directly or through later main',async()=>{
  for(const incoming of [utcMain,'7'.repeat(40)]){
    assert.deepEqual((await utcHistory({incoming}).replay()).ids,['OS-L70']);
  }
});

test('#2221 sync rejects unrelated ancestry, a different prior main and local edits',async()=>{
  await assert.rejects(utcHistory({incoming:'7'.repeat(40),linked:false}).replay(),/Cannot prove approved main ancestry/);
  for(const options of [{prior:base},{dirty:true}]){
    await assert.rejects(utcHistory(options).replay(),/Not an approved CI-only sync/);
  }
});

test('#2221 sync pins both entries, the path and the complete direct merge',async()=>{
  for(const change of [
    c=>c.old.sha=base,c=>c.next.sha=base,c=>c.old.mode='100755',c=>c.next.mode='120000',
    c=>c.old.type='commit',c=>c.next.type='commit',c=>c.old.path=c.next.path=utcPath+'.other',
    c=>{const extra=c.entry('tests/mcp/audit/other.ts');c.main.push(extra);c.result.push(extra);},
  ]){
    const c=utcHistory();
    change(c);
    await assert.rejects(c.replay(),/Not an approved CI-only sync/);
  }
  const drift=utcHistory();
  drift.result.push(drift.entry('src/extra.ts'));
  await assert.rejects(drift.replay(),/Main sync tree mismatch/);
  const agent=utcHistory();
  agent.sync.commit.message='Agent: lemma-1';
  await assert.rejects(agent.replay(),/exact direct Agent/);
});

// Published commit metadata. The surrounding task, final PR and file entries
// use the modeled UTC history above so this regression needs no Git checkout.
function publishedSync(){
  return {
    sha:'64d623a2c307ef273f775ec7625d3e7aa6a31caa',
    parents:[{sha:'feee9c4ac9d87dc098deb01dcdbb0712dad64c51'},{sha:'4ce1a3335896c4863ae735f156d2c78d6fe6827b'}],
    commit:{
      tree:{sha:'d7fbda8fbf92a671c83c56c00a86c8050189ac36'},
      message:'Sync the approved retention and UTC fixture rules from main\n\n'+
        'Brings #2221, #2227 and #2228 into integration/lemma so core task scope checks and planners can run on current rules.\n\n'+
        'Agent: claude-C-core-sync-1',
    },
  };
}

test('replay accepts the published 64d623a2 sync with its original actor only',async()=>{
  assert.deepEqual((await utcHistory({record:publishedSync()}).replay()).ids,['OS-L70']);
  const other='9'.repeat(40);
  for(const mutate of [
    c=>c.sha=other,
    c=>c.commit.tree.sha=other,
    c=>delete c.commit.tree,
    c=>c.parents[0].sha=other,
    c=>c.parents[1].sha=other,
    c=>c.parents.reverse(),
    c=>c.commit.message='Agent: chat-912454#wnmf',
    c=>c.commit.message+='\nAgent: claude-C-core-sync-1',
    c=>c.commit.message=c.commit.message.replace('sync-1','sync-2'),
    c=>c.commit.message='Co-Authored-By: GPT\n'+c.commit.message,
  ]){
    const record=publishedSync();
    mutate(record);
    await assert.rejects(utcHistory({record}).replay(),/exact direct Agent/);
  }
});

test('the historical actor cannot authorize an alias, unapproved main, product edit or incomplete overlay',async()=>{
  const replay=options=>utcHistory({record:publishedSync(),...options});
  const alias=replay();
  alias.routes['/pulls?state=closed&base=integration%2Flemma'].push({merge_commit_sha:alias.sync.sha,merged_at:time(25)});
  await assert.rejects(alias.replay(),/no task alias/);
  await assert.rejects(replay({linked:false}).replay(),/Cannot prove approved main ancestry/);
  const product=replay();
  product.main.push(product.entry('src/unrelated.ts'));
  await assert.rejects(product.replay(),/Not an approved CI-only sync/);
  const fixture=replay();
  fixture.next.sha='8'.repeat(40);
  await assert.rejects(fixture.replay(),/Not an approved CI-only sync/);
  const wrongTree=replay();
  wrongTree.result.pop();
  await assert.rejects(wrongTree.replay(),/Main sync tree mismatch/);
});

// The two pinned landings, with their published identities. Everything around them is modeled.
const handMerged={number:2243,head:'e52122ac8a5a6a62173d806cc30c606f5a5a2066',base:'e5cb88061144d325738cc840eed8d617210b2ded',
  squash:'06a9041af15e82e2b2eba50660aa12a0e26e6f20',tree:'48dbc19f356a9d2fe96ac001901c55dfd0bb1b66'};
const overlapped={number:2247,head:'5c72f932e7cc184ad9506f4ae983c0c680ca801c',base:'f8f0ea9aac2c7daa41accdbd65f7ff1e152c97cf',
  squash:'5c6f60ac8ca94054cc1e188a1f673ac824c7cdbe',tree:'a275580c763921bfaad597e1d1ba1c188b3784fa'};
const shared='src/features/ritual/v7/CloseDayV7.tsx';
function landing(record){
  const h=historicalReplay(record.squash,record), {number,head,base,squash,tree}=record, {f,task,final,routes,checks,markers,entry}=h;
  checks.push(...f.checks);
  const c=routes['/pulls/2221/commits'][0];
  c.commit.tree={sha:tree};
  const trees={[base]:[...markers],[head]:[...markers,entry(h.path)],[squash]:[...markers,entry(h.path)]};
  const read=async(key,name)=>{
    if(!key.startsWith('/git/trees/'))return h.read(key,name);
    const sha=key.split('/').at(-1).slice(0,40);
    return {sha,truncated:false,tree:trees[sha]};
  };
  const replay=()=>integrationHistory(final,{[task]:{...board[task],done:true,scope_open:false}},async()=>{},['scripts/ci/**'],read,read);
  return {...h,record,c,trees,replay,ready:routes[`/issues/${number}/comments`],files:routes[`/pulls/${number}/files`],commits:routes[`/pulls/${number}/commits`]};
}
const other='9'.repeat(40);
// The same landing under any other identity is an ordinary task and needs all its own evidence.
const identities=['number','head','base','squash','tree'].map(key=>[key,key==='number'?2222:other]);

function byHand(record=handMerged){
  const x=landing(record);
  x.c.commit.message='A direct squash\n\n* Note\n\nAgent: lemma-1';
  x.ready.length=0;
  x.checks.find(c=>c.name==='fast-gate').conclusion='skipped';
  return x;
}

test('the hand-merged note #2243 replays without the bot message, Ready or fast-gate',async()=>{
  assert.deepEqual((await byHand().replay()).ids,['OS-L70']);
  for(const [key,value] of identities)
    await assert.rejects(byHand({...handMerged,[key]:value}).replay(),/Missing signed task squash/,key);
});

test('#2243 still needs a signed GitHub squash, Scope, three focused passes and its exact files',async()=>{
  for(const [mutate,message] of [
    [x=>x.c.commit.verification.verified=false,/Missing signed task squash/],
    [x=>x.c.commit.committer.name='Someone',/Missing signed task squash/],
    [x=>x.checks.find(c=>c.name==='scope').conclusion='failure',/original green scope/],
    [x=>x.f.rounds[1].conclusion='failure',/three focused passes/],
    [x=>x.files[0].filename='docs/outside.md',/Outside the listed task Scope/],
    [x=>x.trees[x.squash].push(x.entry('src/unreviewed.ts')),/Squash differs/],
    [x=>x.commits.length=0,/Incomplete task commit list/],
  ]){
    const x=byHand();
    mutate(x);
    await assert.rejects(x.replay(),message,String(mutate));
  }
});

function overlap(record=overlapped){
  const x=landing(record), file=sha=>({type:'blob',mode:'100644',sha,path:shared});
  const versions={[x.record.base]:'8fba5f98e72cddccfac9a756687c931d261b3e70',[x.record.head]:'404029927a59ac34038e223041cae98763e41686',
    [x.squash]:'7129875b71d3d8b24e8a77cdd49a8fea86f0a7d5'};
  for(const [sha,blob] of Object.entries(versions))x.trees[sha]=[...x.markers,file(blob)];
  Object.assign(x.files[0],{filename:shared,status:'modified',sha:versions[x.record.head]});
  return {...x,shared:sha=>x.trees[sha].find(e=>e.path===shared)};
}

test('#2247 may hold the lines #2246 landed first in one file, at three exact versions',async()=>{
  assert.deepEqual((await overlap().replay()).ids,['OS-L70']);
  for(const [key,value] of identities)
    await assert.rejects(overlap({...overlapped,[key]:value}).replay(),/Squash differs/,key);
  for(const mutate of [
    x=>x.shared(x.record.base).sha=other,
    x=>x.shared(x.record.head).sha=x.files[0].sha=other,
    x=>x.shared(x.squash).sha=other,
    x=>x.shared(x.squash).mode='100755',
    x=>x.trees[x.squash].push(x.entry('src/unreviewed.ts')),
    x=>x.trees[x.squash].shift(),
  ]){
    const x=overlap();
    mutate(x);
    await assert.rejects(x.replay(),/Squash differs/,String(mutate));
  }
  for(const [mutate,message] of [
    [x=>x.ready.length=0,/current-head Ready/],
    [x=>x.checks.find(c=>c.name==='fast-gate').conclusion='skipped',/original green fast-gate/],
  ]){
    const x=overlap();
    mutate(x);
    await assert.rejects(x.replay(),message);
  }
});

test('a branch past 250 commits is read whole from its comparison with the landing parent',async()=>{
  const long=(count,mutate=()=>{})=>{
    const x=landing({...modeled,squash:'c'.repeat(40),tree:'c'.repeat(40)});
    const all=Array.from({length:count},(_,i)=>({sha:i===count-1?head:(i+1).toString(16).padStart(40,'0'),
      commit:{message:'Agent: '+(i===0?'lemma-9':'lemma-1')}}));
    x.merged.commits=count;
    // GitHub drops the oldest commits from the pull request list and keeps the head.
    x.commits.splice(0,1,...all.slice(-250));
    if(count>250)x.routes[`/compare/${base}...${head}`]=all;
    mutate(x,all);
    return x;
  };
  for(const count of [250,251,259]){
    const result=await long(count).replay();
    assert.deepEqual(result.ids,['OS-L70']);
    // The oldest commit's author, the builder and whoever posted Ready.
    assert.deepEqual(['lemma-9','lemma-1','lemma-2'].filter(a=>!result.authors.has(a)),[],String(count));
  }
  for(const mutate of [
    (x,all)=>all.shift(),
    (x,all)=>all[0]=all[1],
    (x,all)=>all.reverse(),
    (x,all)=>all.at(-1).sha=other,
    x=>x.merged.commits++,
  ])await assert.rejects(long(251,mutate).replay(),/Incomplete task commit list/,String(mutate));
});
