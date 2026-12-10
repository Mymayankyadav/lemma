// @vitest-environment node
/** Actual approve and e2e-plan CLIs, synthetic local GitHub transport. */
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {expect,it} from 'vitest';
const repo=process.cwd();
const preload=resolve('tests/unit/ci/fixtures/local-board-only.mjs');
const H='e'.repeat(40),headAt='2026-12-01T10:00:00Z';
const baseComments=[
 {id:1,body:`Ready · Agent: lemma-1\n---\nHead: ${H}`,created_at:'2026-12-01T10:01:00Z',updated_at:'2026-12-01T10:01:00Z',author_association:'COLLABORATOR'},
 {id:2,body:`Approve · Agent: lemma-2\n---\nHead: ${H}`,created_at:'2026-12-01T10:02:00Z',updated_at:'2026-12-01T10:02:00Z',author_association:'COLLABORATOR'},
];
async function scenario(fastWorker,deniedOnce=false){
 const labels=new Set(['needs-review']),comments=structuredClone(baseComments),requests=[],dispatchPlans=[],postponed=[];
 let address,merged=false;
 const checks=['fast-gate','scope','e2e-affected-3-of-4'].map((name,i)=>({id:100+i,name,head_sha:H,status:'completed',conclusion:'success',started_at:'2026-12-01T10:03:00Z'}));
 const run=(script,extra={})=>new Promise((ok,no)=>{
  const child=spawn(process.execPath,[script],{cwd:repo,env:{PATH:process.env.PATH,GITHUB_TOKEN:'synthetic-only',GITHUB_REPOSITORY:'fixture/lemma',GITHUB_API_URL:address,DEFAULT_BRANCH:'main',PR_NUMBER:'1',HEAD_SHA:H,ALL:'false',NODE_OPTIONS:'--import='+preload,...extra}});
  let output='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);child.on('error',no);child.on('exit',code=>code?no(Error(output)):ok(output));
 });
 const plan=async()=>{
  const output=await run('scripts/ci/e2e-plan.mjs');
  const mode=/mode=(\w+)/.exec(output)?.[1];dispatchPlans.push({mode,labels:[...labels],output});
  if(mode==='full')for(const i of [1,2,4])checks.push({id:200+i,name:`e2e-affected-${i}-of-4`,head_sha:H,status:'completed',conclusion:'success',started_at:'2026-12-01T10:04:00Z'});
 };
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const url=new URL(req.url,'http://localhost'),path=url.pathname.replace('/repos/fixture/lemma','');
  requests.push(req.method+' '+path+url.search);
  const send=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(status===204?'':JSON.stringify(data));};
  if(req.method==='GET'&&path==='')return send({default_branch:'main'});
  if(req.method==='GET'&&path==='/pulls/1')return send({number:1,title:'N999 Synthetic feature',body:'Agent: lemma-1 · Item: N999',state:'open',draft:false,head:{sha:H,ref:'test-feature',repo:{full_name:'fixture/lemma'}},base:{ref:'main'},labels:[...labels].map(name=>({name}))});
  if(req.method==='GET'&&path==='/issues/1/comments')return send(comments);
  if(req.method==='GET'&&path===`/commits/${H}`)return send({sha:H,commit:{committer:{date:headAt}}});
  if(req.method==='GET'&&path.endsWith('/check-runs'))return send({total_count:checks.length,check_runs:checks});
  if(req.method==='GET'&&path==='/issues')return send([]);
  if(req.method==='POST'&&path==='/actions/workflows/pr-gate.yml/dispatches'){
   if(deniedOnce){deniedOnce=false;return send({message:'workflow dispatch forbidden'},403);}
   if(fastWorker)await plan();else postponed.push(plan);
   return send(null,204);
  }
  if(req.method==='POST'&&path==='/issues/1/labels'){for(const name of JSON.parse(raw).labels)labels.add(name);return send([...labels].map(name=>({name})));}
  if(req.method==='DELETE'&&path.startsWith('/issues/1/labels/')){labels.delete(decodeURIComponent(path.split('/').at(-1)));return send([]);}
  if(req.method==='POST'&&path==='/issues/1/comments'){const comment={id:comments.length+1,...JSON.parse(raw),author_association:'MEMBER',created_at:'2026-12-01T10:05:00Z',updated_at:'2026-12-01T10:05:00Z'};comments.push(comment);return send(comment,201);}
  if(req.method==='PATCH'&&path.startsWith('/issues/comments/')){const comment=comments.find(c=>c.id===Number(path.split('/').at(-1)));Object.assign(comment,JSON.parse(raw));return send(comment);}
  if(req.method==='PUT'&&path==='/pulls/1/merge'){merged=true;return send({merged:true});}
  return send({message:'Unexpected local fixture route '+req.method+' '+path},404);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));address='http://127.0.0.1:'+server.address().port;
 try{
  const exerciseDenied=deniedOnce;
  const first=await run('scripts/ci/approve.mjs');
  if(exerciseDenied){expect(labels.has('full-e2e')).toBe(false);await run('scripts/ci/approve.mjs');}
  for(const queued of postponed.splice(0))await queued();
  const second=await run('scripts/ci/approve.mjs',{CI_BOT_TOKEN:'synthetic-only'});
  const result={fastWorker,labels:[...labels],dispatchPlans,merged,dispatches:requests.filter(x=>x.startsWith('POST /actions')).length,first,second,requests};
  return result;
 }finally{await new Promise(r=>server.close(r));}
}
it.each([['worker starts inside dispatch',true,false],['worker is queued',false,false],['first dispatch is denied',true,true]])(
 '%s', async (_case,fastWorker,denied)=>{
  const result=await scenario(fastWorker,denied);
  expect(result.dispatchPlans.map(plan=>plan.mode)).toEqual(['full']);
  expect(result.dispatches).toBe(denied?2:1);
  expect(result.merged).toBe(true);
 },30_000);
