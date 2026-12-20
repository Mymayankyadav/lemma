import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CORE, INTEGRATION, taskIdentity, coreChecks} from '../core-route.mjs';
import {renderSessions, SESSIONS_TITLE} from '../sessions.mjs';
import {evaluateScope} from '../scope.mjs';
import {stackLevels, checkLevels, previewSessions, alreadyPreviewed} from '../core-preview.mjs';
import {commands, expandPaths, focusedTests, focusedUnion, runRound} from '../core-focused.mjs';

const cfg = JSON.parse(readFileSync('ci/protected.json','utf8'));
const owner = {id:69465219, login:'Mymayankyadav'};
const ref = (ref,sha) => ({ref,sha,repo:{id:1434114168,full_name:CORE}});
const sha = i => i.toString(16).padStart(40,'0');
const flag = 'tests/unit/flags.test.ts';
const vitest = 'tests/unit/workflows/run.test.tsx';
const node = 'tests/mcp/workflows.test.mjs';
const sql = 'tests/mcp/sql/os-l70-workflows.mjs';
const deno = 'tests/mcp/n193-tutor-profile.test.ts';
const e2e = 'tests/e2e/life-today.spec.ts';
const focus = (...paths) => 'Focused tests: '+paths.join(', ');
function stack(n=2) {
  const board = {},open = [],changes = {};
  for (let i=1;i<=n;i++) {
    const id = 'OS-L'+(69+i), prior = open.at(-1);
    const next = {number:i,title:id+' Workflow', user:owner, state:'open', draft:false,
      head:ref('task/'+id,sha(i)),base:prior?structuredClone(prior.head):ref(INTEGRATION,sha(0)),
      labels:[{name:'ready'}],changed_files:1,
      body:'Task: '+id+' · Agent: lemma-'+i+'\n'+focus(...(i===1?[flag,vitest]:[node,flag]))};
    board[id] = {repo:'lemma',lane:'roadmap',scope:['src/**','supabase/migrations/**','tests/**'],
      lock:true,done:false,scope_open:false};
    open.push(next);
    changes[i] = [{filename:'src/run'+i+'.ts',patch:'@@\n+ok',status:'added'}];
  }
  const read = async path => {
    const m = /^\/pulls\/(\d+)$/.exec(path);
    if (m) return open[m[1]-1];
    const [,base] = /^\/compare\/(\w+)\.\.\.(\w+)\?per_page=1$/.exec(path);
    return {base_commit:{sha:base},merge_base_commit:{sha:base},status:'ahead',behind_by:0};
  };
  const many = path => changes[path.split('/')[2]];
  const scope = (pr,files,existingFunctions) => evaluateScope({number:pr.number,pr,body:pr.body,title:pr.title,
    board,files,protectedCfg:cfg,existingFunctions,baseNext:'',headNext:'',openPrs:open.filter(p => p.number!==pr.number)});
  return {number:n, head:sha(n),baseRef:open.at(-1).base.ref,open,board,changes,read,many,
    protectedPaths:cfg.paths, existing:new Set(),scope};
}
const plan = async ctx => checkLevels(await stackLevels(ctx),ctx);

test('stack validates every level and orders the deduplicated union bottom up', async () => {
  const c=stack();
  assert.deepEqual(await plan(c),[flag,vitest,node]);
  assert.deepEqual(await plan(stack(12)),[flag,vitest,node]);
  assert.equal(taskIdentity(c.open[0],c.board),'OS-L70');
  assert.equal(taskIdentity(c.open[1],c.board),null);
  assert.deepEqual(c.scope(c.open[1],c.changes[2],new Set()).failures.map(f=>f.rule),['CORE-BASE']);
  const preview=['preview-scope','core-preview'].map(name=>({name,head_sha:sha(2),conclusion:'success'}));
  assert.equal(coreChecks(preview,sha(2),0).scope,'missing or pending');
});

test('stale, broken, ambiguous, foreign, held, duplicate and deep stacks cannot run',async () => {
  await assert.rejects(plan(stack(13)),/12 levels/);
  await assert.rejects(plan(stack(1)),/stacked preview/);
  const cases = [
    c=>c.head=sha(100),c=>c.baseRef='task/other',c=>c.open[0].base=structuredClone(c.open[1].head),
    c=>c.open[0].base.ref='main',c=>c.open[0].base.ref='rules/new',c=>c.open[0].base.ref='integration/other',
    c=>c.open[0].head.sha=sha(12),c=>c.open.push(structuredClone(c.open[0])),c=>c.open[0].draft=true,
    c=>c.open[0].state='closed',c=>c.open[1].labels.push({name:'hold'}),c=>c.open[0].labels.push({name:'changes-requested'}),
    c=>c.open[0].head.repo.id++,c=>c.open[1].base.repo.full_name='another/repo',
    c=>c.open[1].user={id:2,login:'other'},c=>c.open[1].head.ref='main',
    c=>c.board['OS-L70'].done=true,c=>c.open[0].body='Task: OS-L71 · Agent: lemma-1\n'+focus(flag),
    c=>c.open[1].body=c.open[1].body.split('\n')[0],
    c=>{const read=c.read;c.read=async path=>({...await read(path),behind_by:1});},
  ];
  for (const apply of cases) { const c=stack(); apply(c); await assert.rejects(plan(c),String(apply)); }
});

test('every level rejects incomplete deltas, protected renames, undeclared dependencies and guard failures',async()=>{
  for (const file of [
    {filename:'outside.ts'}, {filename:'src/good',previous_filename:'ci/protected.json',status:'renamed'},
    {filename:'src/package-lock.json'}, {filename:'tests/drop.test.ts',status:'removed'},
    {filename:'tests/skipped.test.ts',status:'added',patch:'@@\n+it.skip("x",()=>{})'},
    {filename:'supabase/migrations/531.sql',status:'added',patch:'@@\n+DROP TABLE notes;'}
  ]) {
    for (const i of [1,2]) {
      const c=stack(); c.changes[i]=[file]; await assert.rejects(plan(c),file.filename);
    }
  }
  const c=stack(); c.open[0].changed_files=2; await assert.rejects(plan(c),/incomplete/);
  const d=stack(); d.board['OS-L70'].scope=['**'];
  d.changes[1]=[{filename:'src/safe',previous_filename:'scripts/ci/a',status:'renamed'}];
  await assert.rejects(plan(d),/Protected path/);
});

test('earlier functions belong to the next migration guard, with explicit body evidence still required',async()=>{
  const c=stack();
  for (const i of [1,2]) c.changes[i]=[{filename:'supabase/migrations/'+i+'.sql',status:'added',
    patch:'@@\n+CREATE OR REPLACE FUNCTION public.new_task() returns int LANGUAGE SQL AS $$ select 1 $$;'}];
  await assert.rejects(plan(c),/MIGRATION-ADDITIVE/);
  c.existing.clear();
  c.open[1].body+='\nReplaces function: new_task (reviewer verified signature and behaviour)';
  assert.deepEqual(await plan(c),[flag,vitest,node]);
});

test('long lists, safe selectors and directory expansion exactly cover tracked tests',()=>{
  const long=Array.from({length:70},(_,i)=>'tests/unit/workflows/example-'+i+'.test.ts');
  assert.deepEqual(focusedTests(focus(...long)),long);
  assert.deepEqual(focusedUnion([focus(flag,vitest),focus(node,flag)]),[flag,vitest,node]);
  const names=[flag,vitest,node,sql,deno,e2e];
  const files=new Map(names.map(name=>[name,'100644']));
  assert.deepEqual(expandPaths([flag,'tests/unit/workflows/',...names],files),names);
  assert.throws(()=>expandPaths(['tests/unit/missing/'],files),/Empty/);
  assert.throws(()=>expandPaths([flag],new Map()),/Missing/);
  assert.throws(()=>expandPaths([flag],new Map([[flag,'120000']])),/non-regular/);
  for (const body of ['',focus(''),focus(flag)+'\n'+focus(node),focus(flag)+',',focus('tests/unit/'),
      focus('--passWithNoTests'),focus('tests/unit/a/../xf.test.ts'),focus('tests/unit/*.test.ts'),
      focus('tests/mcp/helper.mjs'),focus(flag+';id'),focus('tests/unit/a.test.ts\nFocused tests: x'),
      focus('tests/unit/x.test.ts').repeat(450)]) assert.throws(()=>focusedTests(body));
});

test('family runners accept actual test arguments without a shell and finish the union after failure',()=>{
  const names=[flag,vitest,node,sql,deno,e2e],calls=[];
  const cmds=commands(names);
  assert.equal(cmds.length,5);
  assert.deepEqual(cmds[0].slice(-2),[flag,vitest]);
  assert.deepEqual(cmds[1],['node','--import','tsx','--test',node]);
  assert.deepEqual(cmds[2],['node',sql]);
  assert.equal(cmds[3][0],'deno');
  assert.equal(cmds[4].at(-1),'tests/e2e/life-today\\.spec\\.ts$');
  assert.throws(()=>runRound(names,(p,a,opts)=>{
    assert.equal(opts.shell,false); calls.push([p,...a]); return {status:calls.length===1?1:0};
  }),/Failed focused/);
  assert.deepEqual(calls,cmds);
});

test('an open, non-draft stack with selectors and no labels can preview before Ready',async()=>{
  const c=stack();
  for (const p of c.open) p.labels=[];
  assert.deepEqual(await plan(c),[flag,vitest,node]);
  const source=readFileSync('.github/workflows/core-preview.yml','utf8');
  const scope=source.split('\n  core-preview:')[0];
  assert.match(source,/pull_request:\n    branches: \['task\/\*\*'\]\n    types: \[opened, synchronize,/);
  assert.match(scope,/!github.event.pull_request.draft/);
  assert.match(scope,/ref: main/);
  assert.match(scope,/node scripts\/ci\/core-preview.mjs/);
  assert.match(source,/needs: \[preview-scope\]/);
  assert.match(source,/needs.preview-scope.result == 'success'/);
  assert.match(source,/ref: \$\{\{ env.TESTED_HEAD \}\}/);
  assert.equal(source.match(/persist-credentials: false/g).length,3);
  assert.doesNotMatch(source,/['"]ready['"]|fast-gate|: write|secrets\.|pull_request_target/);
  assert.doesNotMatch(readFileSync('scripts/ci/core-preview.mjs','utf8'),/['"]ready['"]/);
  assert.doesNotMatch(scope,/npm ci|core-focused|name: scope/);
  assert.match(readFileSync('.github/workflows/scope.yml','utf8'),/!startsWith\(github.event.pull_request.base.ref \|\| inputs.base, 'task\/'\)/);
});

test('stacked preview runs one blocking union before its diagnostic upload',()=>{
  const workflow=readFileSync('.github/workflows/core-preview.yml','utf8');
  const [runner,upload,...extra]=workflow.split('      - name: Keep preview Playwright failures\n');
  assert.ok(upload && !extra.length);
  assert.doesNotMatch(runner,/continue-on-error|upload-artifact/);
  assert.equal(workflow.split('run: node scripts/ci/core-focused.mjs').length,2);
  assert.equal(workflow.split('uses: actions/upload-artifact').length,2);
  assert.ok(runner.endsWith('      - name: Run the stacked union once on the exact head\n'+
    '        id: selected\n        run: node scripts/ci/core-focused.mjs\n'));
});

test('stacked preview keeps only existing Playwright diagnostics after a failed e2e selection',()=>{
  const workflow=readFileSync('.github/workflows/core-preview.yml','utf8');
  const upload=workflow.split('      - name: Keep preview Playwright failures\n')[1];
  assert.ok(upload);
  assert.ok(upload.startsWith("        if: ${{ failure() && !cancelled() && steps.selected.outcome == 'failure' && contains(env.FOCUS_PATHS, 'tests/e2e/') }}\n"));
  assert.match(upload,/uses: actions\/upload-artifact@v4\n        continue-on-error: true\n        with:\n/);
  assert.ok(upload.includes('name: preview-playwright-${{ github.event.pull_request.head.sha }}-run-${{ github.run_id }}-attempt-${{ github.run_attempt }}\n'));
  assert.deepEqual(upload.split('path: |\n')[1].split('          if-no-files-found:')[0].trim().split(/\s+/),[
    'test-results/*/trace.zip','test-results/*/test-failed-*.png','test-results/*/error-context.md']);
  assert.match(upload,/if-no-files-found: ignore\s+retention-days: 3\s*$/);
});

test('only a unique closed, well-formed registry is usable, including genuine empty state',async()=>{
  const issue = {title:SESSIONS_TITLE(),state:'closed',body:renderSessions({})};
  assert.deepEqual(previewSessions([issue]),{});
  for(const rows of [[],[issue,issue],[{...issue,pull_request:{}}],[{...issue,state:'open'}],
    [{...issue,body:'bad'}],[{...issue,body:issue.body+issue.body}]]) assert.throws(()=>previewSessions(rows));
  for(const map of [null,[],{other:{}},{'chat-1':{tag:'okok',seen:null}},{'chat-1':{tag:'!',seen:'2026'}}])
    assert.throws(()=>previewSessions([{...issue,body:renderSessions(map)}]));
  const sessions = previewSessions([{...issue,body:renderSessions({'chat-1':{tag:'old1',seen:new Date().toISOString()}})}]);
  const c=stack();
  c.open[0].body=c.open[0].body.replace('lemma-1','chat-1#new2');
  c.scope=(pr,files,existingFunctions)=>evaluateScope({number:pr.number,pr,body:pr.body,title:pr.title,
    board:c.board,files,protectedCfg:cfg,existingFunctions,baseNext:'',headNext:'',openPrs:[],sessions});
  await assert.rejects(plan(c),/SESSION-LOCK/);
});

test('successful, failed or pending previous previews consume the head, skipped jobs do not',()=>{
  const prior={name:'core-preview',head_sha:sha(2),app:{id:15368},details_url:'https://github.com/a/b/actions/runs/12/job/742'};
  for (const conclusion of ['success','failure','cancelled',null]) {
    assert.equal(alreadyPreviewed([{...prior,conclusion}],sha(2),'123'),true);
  }
  for (const patch of [{name:'fast-gate'},{app:{id:10}},{head_sha:sha(1)},{conclusion:'skipped'}]) {
    assert.equal(alreadyPreviewed([{...prior,...patch}],sha(2),'123'),false);
  }
  assert.equal(alreadyPreviewed([prior],sha(2),'12'),false);
});
