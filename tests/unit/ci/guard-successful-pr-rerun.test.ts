// @vitest-environment node
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {promisify} from 'node:util';
import {expect,it} from 'vitest';

const execute=promisify(execFile);
const labels=JSON.parse(readFileSync('ci/labels.json','utf8'));
const sha=(n:number)=>String(n).repeat(40).slice(0,40);
const sig='unit/tests/unit/route.test.ts::keeps the selected page :: expected N got N';
const marker=createHash('sha1').update(sig).digest('hex').slice(0,12);
const title='ci-registry (maintained by CI, not work)';

it.each([
 {name:'both exact runs succeeded on the same heads',status:'completed',conclusion:'success',same:true,allowed:true,expected:'closed'},
 {name:'a rerun is still in progress',status:'in_progress',conclusion:null,same:true,allowed:true,expected:'open'},
 {name:'both exact runs still fail',status:'completed',conclusion:'failure',same:true,allowed:true,expected:'open'},
 {name:'the successful run belongs to another head',status:'completed',conclusion:'success',same:false,allowed:true,expected:'open'},
 {name:'the run read is temporarily unavailable',status:'completed',conclusion:'success',same:true,allowed:false,expected:'open'},
])('reconciles when $name',async({status,conclusion,same,allowed,expected})=>{
 const at=new Date().toISOString();
 const contexts=Object.fromEntries([1,2].map(n=>['pr:'+n,{at,sha:sha(n),run:String(100+n)}]));
 const data={version:1,signatures:{[sig]:{first:at,contexts}}};
 const registry={title,number:10,body:'CI registry\n\n```json\n'+JSON.stringify(data)+'\n```',state:'closed'};
 const incident={title:'incident: '+sig,number:20,body:'<!-- sig:'+marker+' -->',state:'open',labels:[{name:'S1'}]};
 const tickets:{id:number;body:string;created_at:string;user:{login:string}}[]=[];
 const server=createServer(async(req,res)=>{
  const query=new URL(req.url!,'http://localhost'),route=query.pathname.replace('/repos/fixture/lemma','');
  let text='';for await(const bytes of req)text+=bytes;
  const send=(record:unknown,code=200)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(record))};
  if(req.method==='GET'&&route==='/labels')return send(labels);
  if(req.method==='GET'&&route==='/pulls')return send([1,2].map(number=>({number,head:{sha:sha(number)}})));
  if(req.method==='GET'&&route==='/issues')return send(query.searchParams.get('labels')==='ci-registry'?[registry]:[incident]);
  if(req.method==='GET'&&route.startsWith('/commits/'))return send({commit:{committer:{date:new Date(Date.parse(at)-600_000).toISOString()}}});
  if(req.method==='GET'&&route.startsWith('/actions/runs/')){
   if(!allowed)return send({message:'temporarily unavailable'},503);
   const id=Number(route.split('/').at(-1));
   return send({id,head_sha:sha(same?id-100:9),status,conclusion,run_attempt:2,updated_at:at});
  }
  if(route==='/issues/10/comments'){
   if(req.method==='GET')return send(tickets);
   if(req.method==='POST'){
    const ticket={id:51,body:JSON.parse(text).body,created_at:at,user:{login:'github-actions[bot]'}};
    tickets.push(ticket);return send(ticket,201);
   }
  }
  if(req.method==='DELETE'&&route==='/issues/comments/51'){tickets.length=0;return send({})}
  if(req.method==='GET'&&route==='/issues/10')return send({...registry,comments:tickets.length});
  if(req.method==='PATCH'&&route==='/issues/10'){Object.assign(registry,JSON.parse(text));return send(registry)}
  if(req.method==='POST'&&route==='/issues/20/comments')return send({id:33},201);
  if(req.method==='PATCH'&&route==='/issues/20'){Object.assign(incident,JSON.parse(text));return send(incident)}
  return send({message:'Unexpected fixture route '+route},404);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  await execute(process.execPath,['scripts/ci/incident.mjs','reconcile'],{env:{PATH:process.env.PATH,
   GITHUB_API_URL:'http://127.0.0.1:'+(server.address() as AddressInfo).port,GITHUB_TOKEN:'local-only',
   GITHUB_REPOSITORY:'fixture/lemma',GITHUB_RUN_ID:'999',GITHUB_SHA:sha(9)}});
  expect(incident.state).toBe(expected);
  const saved=JSON.parse(registry.body.match(/```json\n([\s\S]*?)\n```/)![1]);
  expect(Object.keys(saved.signatures[sig]?.contexts??{})).toHaveLength(expected==='closed'?0:2);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))}
});
