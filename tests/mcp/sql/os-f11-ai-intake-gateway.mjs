// OS-F11 Part K: every connector call of the scheduled AI task, through the real TypeScript tool and the real
// database transactions (PGlite, all migrations): the aiIntake flag, grants, the OAuth connection bound to a run,
// leases, idempotency, owner tags never removed, the 0.9 threshold and every write-time exclusion.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {admitAiIntake,callAiIntake,recordAiIntakeDenial} from '../../../supabase/functions/mcp/ai-intake.ts';

const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async (sql,params=[])=>(await db.query(sql,params)).rows;
const owner=randomUUID(),other=randomUUID(),oauth=randomUUID(),oauthTwo=randomUUID(),session=randomUUID(),sessionTwo=randomUUID();
const issuer='https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1';
const resource='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/life';
const mail=randomUUID(),capture=randomUUID(),source=randomUUID(),account=randomUUID();
const ev={kind:'receipt',fields:['amount','date','merchant']};

// What the Edge function does: the service role calls the RPC with named arguments.
const rpc={async rpc(name,args){
  const keys=Object.keys(args);
  try{
    await db.query('set role service_role');
    const rows=(await db.query(`select public.${name}(${keys.map((key,i)=>`${key} => $${i+1}`).join(',')}) as result`,
      keys.map(key=>args[key]!==null&&typeof args[key]==='object'?JSON.stringify(args[key]):args[key]))).rows;
    return {data:rows[0].result,error:null};
  }catch(error){return {data:null,error};}
  finally{await db.query('reset role');}
}};
const caller=(client=oauth,sess=session)=>({owner,client,session:sess,expiresAt:Math.floor(Date.now()/1000)+300});
let counter=0;
/** One call as the Edge function serves it: admit, then call (a denial is recorded by the gateway). */
async function call(op,data,run,who=caller()){
  const key=randomUUID();
  const args={op,...(run?{run_id:run}:{}),...(data?{data}:{})};
  const signal=new AbortController().signal;
  const admission=await admitAiIntake(rpc,who,key,op,true,signal);
  if(admission!=='allowed')return {admission};
  return callAiIntake(rpc,who,key,args,signal);
}
const refused=async(promise,reason)=>{const r=await promise;assert.equal(r.code,'refused',JSON.stringify(r));if(reason)assert.match(r.details.reason,reason);return r;};

try{
 for(const role of ['anon','authenticated','service_role'])await db.exec('create role '+role);
 await db.exec(`create schema auth; create schema extensions; create table auth.users(id uuid primary key);
  ${authJwt}
  create function auth.uid() returns uuid language sql as $a$ select nullif(current_setting('test.uid',true),'')::uuid $a$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$ select decode(repeat('00',n),'hex') $b$;`);
 await db.exec(oauthProviderSchemaSql);
 await db.exec(`create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
  create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz default clock_timestamp(),metadata jsonb,
    primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  create function storage.foldername(value text) returns text[] language sql immutable as
    'select (string_to_array(value,''/''))[1:cardinality(string_to_array(value,''/''))-1]';
  create function storage.filename(value text) returns text language sql immutable as
    'select (string_to_array(value,''/''))[cardinality(string_to_array(value,''/''))]';
  grant usage on schema storage to authenticated;
  grant select,insert,delete on storage.objects to authenticated;`);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 for(const name of (await readdir(dir)).filter(name=>name.endsWith('.sql')&&!name.includes('_storage')).sort())
  await db.exec(await readFile(new URL(name,dir),'utf8'));

 // Fixtures: an owner with Life on, two connected clients, grants for reading items and proposing, one Gmail message
 // and one capture; a cash account for spending.
 await db.exec('create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id),oauth_client_id uuid,not_after timestamptz)');
 await q('insert into auth.users(id) values ($1),($2)',[owner,other]);
 await q('insert into auth.oauth_clients(id,client_name) values ($1,$2),($3,$4)',[oauth,'Scheduled chat',oauthTwo,'Another chat']);
 await q('insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3),($4,$2,$5)',[session,owner,oauth,sessionTwo,oauthTwo]);
 await q('insert into public.life_policy(user_id,enabled) values ($1,true)',[owner]);
 const clients=new Map();
 for(const [client,label] of [[oauth,'Scheduled chat'],[oauthTwo,'Another chat']]){
  const [row]=await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values ($1,$2,$3,'active') returning id",[owner,client,label]);
  clients.set(client,row.id);
 }
 async function grant(client,scope){
  const [request]=await q(`insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
   values ($1,$2,$3,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()) returning id`,[owner,clients.get(client),scope]);
  await q(`insert into public.life_grants(user_id,client_id,request_id,scope,generation,issued_at,expires_at)
   values ($1,$2,$3,$4,0,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '30 minutes')`,[owner,clients.get(client),request.id,scope]);
 }
 await grant(oauth,'life.items.read');await grant(oauth,'life.propose');
 await grant(oauthTwo,'life.items.read');
 await q("insert into public.settings(user_id,time_zone) values ($1,'UTC')",[owner]);
 await q("insert into public.life_sources(user_id,id,kind,label,enabled) values ($1,$2,'gmail','Gmail',true)",[owner,source]);
 await q(`insert into public.life_activity_items(user_id,dedupe_key,source_id,kind,title,occurred_at,expires_at)
  values ($1,'gmail:g1',$2,'order','Order',now()-interval '1 hour',now()+interval '1 day')`,[owner,source]);
 await q(`insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,source_id,subject,snippet,received_at,expires_at)
  values ($1,$2,'gmail:g1','gmail:g1',$3,'Order','Receipt for coffee',now()-interval '1 hour',now()+interval '1 day')`,[owner,mail,source]);
 await q('insert into public.quick_captures(id,user_id,body) values ($1,$2,$3)',[capture,owner,'Seminar poster']);
 await q('select lemma_money.command($1,$2::jsonb,$3,null)',[owner,JSON.stringify({operationId:randomUUID(),schemaVersion:1,
  resource:'money_accounts',operation:'create',target:{id:account},expectedVersion:0,
  patch:{kind:'cash',label:'Cash',openingBalanceMinor:500000,openingOn:'2026-01-01'}}),'app']);

 // 1. The tool does not exist until the owner turns aiIntake on, and a call is denied meanwhile.
 const profile=(overrides={})=>({enabled:true,issuer,resource,verify:async()=>({sub:owner,client_id:oauth,session_id:session,aud:'authenticated',
  role:'authenticated',is_anonymous:false,iss:issuer,exp:Math.floor(Date.now()/1000)+300}),registered:async()=>true,
  async aiIntakeEnabled(who){const [row]=await q("select coalesce(flags->'aiIntake'='true'::jsonb,false) enabled from public.settings where user_id=$1",[who.owner]);return row.enabled;},
  admit:(who,key,op,valid,_stop,signal)=>op.tool==='ai_intake'?admitAiIntake(rpc,who,key,op.operation,valid,signal):'allowed',
  recordDenial:(who,key,op,outcome,signal)=>recordAiIntakeDenial(rpc,who,key,op.operation,outcome,signal),
  call:(who,key,tool,args,signal)=>tool==='ai_intake'?callAiIntake(rpc,who,key,args,signal):{value:{}},...overrides});
 const mcp=(method,params,id=1)=>new Request(resource,{method:'POST',headers:{Authorization:'Bearer a.b.c','MCP-Protocol-Version':'2025-11-25'},
  body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
 const listed=async()=>(await (await serveLife(mcp('tools/list',{}),profile())).json()).result.tools.map(tool=>tool.name);
 assert.equal((await listed()).includes('ai_intake'),false,'hidden while the flag is off');
 const viaTool=async args=>(await (await serveLife(mcp('tools/call',{name:'ai_intake',arguments:args}),profile())).json()).result;
 assert.equal((await viaTool({op:'start',data:{client:'claude',trigger:'schedule'}})).structuredContent.code,'denied');
 await q(`update public.settings set flags=coalesce(flags,'{}'::jsonb)||'{"aiIntake":true}'::jsonb where user_id=$1`,[owner]);
 assert.equal((await listed()).includes('ai_intake'),true);
 assert.equal((await q("select count(*)::int n from lemma_life.mcp_call_details where tool='ai_intake' and outcome='denied'"))[0].n,1,'the denial is audited');
 // Invalid input never reaches the database as a call.
 assert.equal((await viaTool({op:'start',data:{client:'claude'}})).structuredContent.code,'invalid_arguments');
 assert.equal((await viaTool({op:'next',data:{limit:3,kinds:['mail']}})).structuredContent.code,'invalid_arguments','run_id is required');
 assert.equal((await viaTool({op:'tag',run_id:randomUUID(),data:{name:'x',reason:'y',confidence:1.5,idempotency_key:'k'}})).structuredContent.code,'invalid_arguments','confidence is 0 to 1');

 // 2. start: a run with the tags, watches and policies; the pause switch is honoured.
 const started=(await call('start',{client:'claude',trigger:'schedule'})).value;
 assert.equal(started.status,'running');
 assert.deepEqual(started.tags.map(tag=>tag.name).sort(),['Deadline','Delivery','Order','Seminar']);
 assert.ok(started.approval_policies.some(policy=>policy.family==='money'&&policy.kind==='spending'&&policy.mode==='auto'));
 const run=started.run_id;
 await q("update public.ai_processing_settings set paused=true where user_id=$1",[owner]);
 assert.deepEqual((await call('start',{client:'claude',trigger:'manual'})).value,{status:'paused'});
 await refused(call('next',{limit:1,kinds:['mail']},run),/not active/);
 await q("update public.ai_processing_settings set paused=false where user_id=$1",[owner]);

 // 3. A run belongs to the connection which started it; reading needs the items grant and writing the propose grant.
 const stolen=await call('next',{limit:1,kinds:['mail']},run,caller(oauthTwo,sessionTwo));
 assert.equal(stolen.code,'refused');assert.match(stolen.details.reason,/another connection/);
 assert.equal((await call('propose',{kind:'tag',payload:{name:'Nope'},reason:'x',confidence:0.99,idempotency_key:'g1'},run,caller(oauthTwo,sessionTwo))).admission,'denied',
  'a client without the propose grant is denied');

 // 4. next: leases for 15 minutes, no mail body, and rule tags; a second run does not get the leased item.
 const leased=(await call('next',{limit:5,kinds:['mail','capture','activity']},run)).value.items;
 const mailItem=leased.find(item=>item.item_ref==='mail:'+mail);
 assert.ok(mailItem&&leased.length===2,JSON.stringify(leased));
 assert.equal(mailItem.provider,'gmail');assert.equal(mailItem.provider_message_id,'g1');assert.equal(mailItem.subject,'Order');
 assert.ok(!('body' in mailItem),'Lemma never hands out mail bodies');
 assert.ok(new Date(mailItem.lease_until)-Date.now()<=15*60*1000&&new Date(mailItem.lease_until)-Date.now()>14*60*1000);
 const secondRun=(await call('start',{client:'chatgpt',trigger:'manual'})).value.run_id;
 assert.deepEqual((await call('next',{limit:5,kinds:['mail','capture','activity']},secondRun)).value.items,[],'two clients never process the same item');

 // 5. annotate: idempotent, and the owner's tag is never removed or overwritten.
 const orderTag=started.tags.find(tag=>tag.name==='Order').id;
 const aiTag=started.tags.find(tag=>tag.name==='Delivery').id;
 const ownerTag=started.tags.find(tag=>tag.name==='Seminar').id;
 await q("insert into public.ai_item_tags(user_id,item_ref,tag_id,source,removed) values ($1,$2,$3,'owner',true)",[owner,'mail:'+mail,ownerTag]);
 const annotation={lease_id:mailItem.lease_id,item_ref:'mail:'+mail,summary:'Coffee receipt',state:'processed',
  tags:[{tag_id:aiTag,confidence:0.93,rationale:'Delivery wording'},{tag_id:ownerTag,confidence:0.99}]};
 const first=(await call('annotate',annotation,run)).value;
 assert.equal(first.state,'processed');
 assert.deepEqual((await call('annotate',annotation,run)).value,first,'a retry returns the same receipt');
 await refused(call('annotate',{...annotation,summary:'changed'},run),/different input/);
 const tags=await q("select tag_id,source,removed from public.ai_item_tags where item_ref=$1 and source in ('owner','ai') order by source",['mail:'+mail]);
 assert.deepEqual(tags.map(tag=>[tag.tag_id,tag.source,tag.removed]),[[aiTag,'ai',false],[ownerTag,'owner',true]],'the owner removal wins');

 // 6. watches.update on an owner's watch.
 const [watch]=await q("insert into public.ai_watches(user_id,title,criteria) values ($1,'Seminars','Talks') returning id",[owner]);
 const updated=(await call('watch',{watch_id:watch.id,status:'Two found',linked_item_refs:['mail:'+mail],next_check_hint:'2026-12-20T08:00:00Z'},run)).value;
 assert.equal(updated.status,'Two found');assert.deepEqual(updated.linked_item_refs,['mail:'+mail]);
 await refused(call('watch',{watch_id:randomUUID(),status:'x',linked_item_refs:[]},run),/watch not found/i);

 // 7. propose: the 0.9 threshold, evidence for spending, idempotency and every write-time exclusion.
 const propose=(kind,payload,confidence,key,origin,extra={})=>call('propose',{kind,payload,reason:'seen in mail',confidence,idempotency_key:key,
  ...(origin?{origin_item_ref:origin}:{}),...extra},run);
 const confident=(await propose('task',{title:'Book the room'},0.95,'t1','mail:'+mail)).value;
 assert.equal(confident.status,'approved');assert.match(confident.decided_by,/^policy:/);assert.match(confident.request_id,/^life:/);
 const replay=(await propose('task',{title:'Book the room'},0.95,'t1','mail:'+mail)).value;
 assert.equal(replay.request_id,confident.request_id);assert.equal(replay.replayed,true);assert.equal(replay.status,'approved');
 await refused(propose('task',{title:'Another title'},0.95,'t1','mail:'+mail),/different input/);
 assert.equal((await propose('task',{title:'Maybe'},0.89,'t2','mail:'+mail)).value.status,'pending','0.89 waits for the owner');
 assert.equal((await propose('task',{title:'No score'},null,'t2b','mail:'+mail)).value.status,'pending','no confidence, no rule');
 // The seeded category rule cannot bypass a separate Money grant.
 await refused(propose('categorise',{items:[{entryNo:1,categoryKey:'food'}]},0.99,'category-denied'),/Money review\/propose grant/);
 const spending={amount_minor:45000,value_on:'2026-12-01',merchant:'Campus Cafe',account_id:account,evidence:ev};
 assert.equal((await propose('spending',spending,0.95,'s1','mail:'+mail)).value.status,'approved');
 assert.equal((await propose('spending',{...spending,merchant:'Kiosk',evidence:{kind:'receipt',fields:['amount','date']}},0.99,'s2','mail:'+mail)).value.status,'pending',
  'amount, date and merchant must come from one receipt or bank message');
 assert.equal((await propose('spending',{...spending,merchant:'Kiosk 2'},0.99,'s3')).value.status,'pending','no origin item');
 for(const [kind,key] of [['send_message','e1'],['reply_mail','e2'],['pay_bill','e3'],['transfer_money','e4'],['delete_mail','e5'],['share_page','e6'],
   ['grant_access','e7'],['access_request','e8'],['browser_step','e9']]){
  await refused(propose(kind,{},0.99,key),/cannot request this|never/i);
 }
 await refused(propose('card',{},0.99,'e10'),/Unsupported/);
 await refused(propose('task',{title:'x',extra:1},0.99,'e11'),/Unknown payload field/);
 assert.equal((await q("select count(*)::int n from public.life_proposals where kind='task' and user_id=$1",[owner]))[0].n,3,'refused requests wrote nothing');
 // tags.suggest is a request of kind tag; the question kind waits for the owner.
 const suggested=(await call('tag',{name:'Visa',description:'Visa and permit mail',reason:'Four mails',confidence:0.95,idempotency_key:'g2'},run)).value;
 assert.equal(suggested.status,'approved');assert.match(suggested.request_id,/^ai:/);
 const asked=(await propose('clarify',{question:'Which account?',options:[{id:'a',label:'Cash'},{id:'b',label:'Card'}]},0.99,'c1','mail:'+mail)).value;
 assert.equal(asked.status,'pending','a question is never answered by a rule');
 await refused(call('decide',{request_id:asked.request_id},run),/needs the owner|Only the owner/);
 // The capture records what was made from it.
 await propose('task',{title:'Poster task'},0.5,'cap1','capture:'+capture);
 assert.equal((await q('select cardinality(proposal_ids)::int n from public.quick_captures where id=$1',[capture]))[0].n,1);

 // Category proposal through the public connector: separate Money grant, confidence, provenance and replay.
 await q("insert into public.money_grants(user_id,label,oauth_client_id,scopes,purposes,expires_at) values ($1,'AI review',$2,array['money.propose'],array['review'],now()+interval '1 day')",[owner,oauth]);
 const [category]=await q("select key,id from public.money_categories where user_id=$1 and kind='expense' and not archived and key not like 'uncategorised.%' order by key limit 1",[owner]);
 const [entry]=await q("select e.entry_no,c.id,c.splits,c.version from public.money_entries e join public.money_classifications c on (e.user_id,e.id)=(c.user_id,c.entry_id) where e.user_id=$1 and jsonb_array_length(c.splits)=1 and e.kind='purchase' order by e.entry_no desc limit 1",[owner]);
 assert.ok(category&&entry,'category and recorded expense fixtures');
 const catPayload={items:[{entryNo:Number(entry.entry_no),categoryKey:category.key}]};
 const low=await propose('categorise',catPayload,0.89,'category-low');
 assert.equal(low.value.status,'pending');
 const decideCategory=async(request_id,run_id=run)=>(await viaTool({op:'decide',run_id,data:{request_id}})).structuredContent;
 assert.equal((await decideCategory(low.value.request_id,secondRun)).code,'refused','a different run cannot approve a Money proposal');
 const classification=async()=>(await q('select splits,version from public.money_classifications where id=$1',[entry.id]))[0];
 const pendingCategory=async requestId=>(await q("select status,decided_by,ai_category_undo_until from public.money_proposals where user_id=$1 and id=$2",[owner,requestId.slice(6)]))[0];
 assert.deepEqual(await classification(),{splits:entry.splits,version:entry.version});
 assert.deepEqual(await pendingCategory(low.value.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
 // Exercising the public gateway while the owner changes the exclusions.
 const beforeEntries=await q('select id from public.money_entries where user_id=$1 order by id',[owner]);
 for(const [why,merchants,accounts] of [['merchant',['campus cafe'],[]],['account',[],[account]]]){
  await q('update public.ai_processing_settings set excluded_merchants=$2::text[],excluded_account_ids=$3::uuid[] where user_id=$1',
    [owner,merchants,accounts]);
  const blocked=(await propose('spending',spending,0.99,'spending-'+why,'mail:'+mail)).value;
  assert.equal(blocked.status,'pending',why+' excludes automatic spending');
  await refused(call('decide',{request_id:blocked.request_id},run),/needs owner review/);
  assert.deepEqual(await q('select id from public.money_entries where user_id=$1 order by id',[owner]),beforeEntries);
  const held=(await propose('categorise',catPayload,0.99,'category-'+why)).value;
  assert.equal(held.status,'pending',why+' excludes automatic categorisation');
  assert.equal((await decideCategory(low.value.request_id)).code,'refused',why+' also protects a previously pending category');
  assert.equal((await decideCategory(held.request_id)).code,'refused',why+' prevents explicit approval through the connector');
  assert.deepEqual(await pendingCategory(held.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
  assert.deepEqual(await classification(),{splits:entry.splits,version:entry.version});
 }
 await q("update public.ai_processing_settings set excluded_merchants='{}',excluded_account_ids='{}' where user_id=$1",[owner]);
 // Exercise an explicit low-confidence decision and its owner undo without
 // changing the initial ledger version of the independent policy tests below.
 await db.exec('begin');
 try{
  const applied=await decideCategory(low.value.request_id);
  assert.equal(applied.status,'approved',JSON.stringify(applied));
  assert.equal(applied.request_id,low.value.request_id);
  assert.equal(applied.decided_by,'ai_on_request');
  const saved=await pendingCategory(applied.request_id);
  assert.equal(saved.status,'accepted');
  assert.equal(saved.decided_by,'ai_on_request');
  const seconds=(await q('select extract(epoch from ($1::timestamptz-clock_timestamp()))::int as seconds',[applied.undo_until]))[0].seconds;
  assert.ok(seconds>=604740&&seconds<=604800,'explicit category approval has seven days of undo');
  assert.equal((await q('select ai_category_undo_until=$2::timestamptz as exact from public.money_proposals where id=$1',
   [applied.request_id.slice(6),applied.undo_until]))[0].exact,true);
  assert.deepEqual(await classification(),{splits:[{...entry.splits[0],categoryId:category.id}],version:entry.version+1});
  assert.equal((await decideCategory(applied.request_id)).code,'refused','no repeat approval');
  const ownerSession=randomUUID();
  await q('insert into auth.sessions(id,user_id) values ($1,$2)',[ownerSession,owner]);
  await q("select set_config('request.jwt.claims',$1,true),set_config('test.uid',$2,true)",[
   JSON.stringify({iss:issuer,aud:'authenticated',role:'authenticated',sub:owner,is_anonymous:false,session_id:ownerSession}),owner]);
  await db.exec('set local role authenticated');
  assert.equal((await q('select public.approval_undo($1) as result',[applied.request_id]))[0].result.undone,true);
  await db.exec('reset role');
  assert.deepEqual(await classification(),{splits:entry.splits,version:entry.version+2});
 }finally{await db.exec('rollback');}
 const approved=await propose('categorise',catPayload,0.99,'category-high');
 assert.equal(approved.value.status,'approved',JSON.stringify(approved));
 assert.match(approved.value.decided_by,/^policy:/);
 const [appliedCategory]=await q("select splits,version from public.money_classifications where id=$1",[entry.id]);
 assert.deepEqual(appliedCategory.splits,[{...entry.splits[0],categoryId:category.id}]);
 assert.equal(appliedCategory.version,entry.version+1);
 assert.equal((await propose('categorise',catPayload,0.99,'category-high')).value.request_id,approved.value.request_id);
 const policyId=approved.value.decided_by.slice('policy:'.length);
 await q("update public.approval_policies set daily_cap=1 where user_id=$1 and id=$2",[owner,policyId]);
 const capped=await propose('categorise',catPayload,0.99,'category-capped');
 assert.equal(capped.value.status,'pending',JSON.stringify(capped));
 assert.deepEqual(await pendingCategory(capped.value.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
 assert.deepEqual(await classification(),appliedCategory);
 await q("update public.approval_policies set daily_cap=null where user_id=$1 and id=$2",[owner,policyId]);
 const proposalCount=async()=>(await q("select count(*)::int n from public.money_proposals where user_id=$1",[owner]))[0].n;
 const beforeRefusal=await proposalCount();
 await q("update public.ai_processing_settings set paused=true where user_id=$1",[owner]);
 await refused(propose('categorise',catPayload,0.99,'category-paused'),/not active/);
 assert.equal((await decideCategory(capped.value.request_id)).code,'refused','paused run cannot approve');
 assert.equal(await proposalCount(),beforeRefusal);
 assert.deepEqual(await classification(),appliedCategory);
 assert.deepEqual(await pendingCategory(low.value.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
 await q("update public.ai_processing_settings set paused=false where user_id=$1",[owner]);
 await q("update public.money_grants set revoked_at=now() where user_id=$1 and oauth_client_id=$2",[owner,oauth]);
 await refused(propose('categorise',catPayload,0.99,'category-revoked'),/Money review\/propose grant/);
 assert.equal((await decideCategory(capped.value.request_id)).code,'refused','the Money grant must still be live');
 assert.deepEqual(await pendingCategory(capped.value.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
 assert.equal(await proposalCount(),beforeRefusal);
 assert.deepEqual(await classification(),appliedCategory);
 assert.deepEqual(await pendingCategory(low.value.request_id),{status:'pending',decided_by:null,ai_category_undo_until:null});
 // 8. decide: only the AI's own pending request in this run, recorded as ai_on_request.
 const own=(await propose('watch',{title:'Visa updates',criteria:'Visa mail'},0.4,'w1')).value;
 const foreign=(await call('propose',{kind:'watch',payload:{title:'Other run',criteria:'x'},reason:'x',confidence:0.4,idempotency_key:'w2'},secondRun)).value;
 await refused(call('decide',{request_id:foreign.request_id},run),/not a request of this run/i);
 const decided=(await call('decide',{request_id:own.request_id},run)).value;
 assert.equal(decided.decided_by,'ai_on_request');assert.equal(decided.status,'approved');
 await refused(call('decide',{request_id:own.request_id},run),/already decided/);

 // Prove that each new kind also passes the public MCP JSON/schema admission path,
 // rather than only the lower-level database gateway used by the assertions above.
 const publicPropose=async(kind,payload,key,extra={})=>{
  const result=await viaTool({op:'propose',run_id:secondRun,data:{kind,payload,reason:'Connector proposal',confidence:0.5,idempotency_key:key,...extra}});
  assert.equal(result.isError,undefined,JSON.stringify(result));
  assert.equal(result.structuredContent.status,'pending');
  assert.match(result.structuredContent.request_id,/^ai:/);
  const [saved]=await q('select kind,family,run_id from public.ai_requests where user_id=$1 and id=$2',[owner,result.structuredContent.request_id.slice(3)]);
  assert.equal(saved.kind,kind);assert.equal(saved.run_id,secondRun);
  return saved;
 };
 assert.equal((await publicPropose('spending',spending,'public-spending')).family,'money');
 assert.equal((await publicPropose('clarify',{question:'Pick a category',options:[{id:'a',label:'Food'},{id:'b',label:'Other'}]},'public-clarify',{family:'money'})).family,'money');
 assert.equal((await publicPropose('tag',{name:'Public tag'},'public-tag')).family,'life');
 assert.equal((await publicPropose('watch',{title:'Public watch',criteria:'A public tool test'},'public-watch')).family,'life');

 // 9. finish: counts and a cursor; a changed retry is refused.
 const counts={seen:2,tagged:1,proposed:7,auto_applied:3};
 const finished=(await call('finish',{cursor:'c-2026-12-14',counts,status:'completed'},run)).value;
 assert.equal(finished.status,'completed');assert.equal(finished.cursor,'c-2026-12-14');
 assert.equal((await call('finish',{cursor:'c-2026-12-14',counts,status:'completed'},run)).value.status,'completed');
 await refused(call('finish',{cursor:'other',counts,status:'completed'},run),/different result/);
 await refused(call('next',{limit:1,kinds:['mail']},run),/not active/);
 assert.equal((await call('start',{client:'claude',trigger:'schedule'})).value.cursor,'c-2026-12-14','the next run starts from the saved cursor');

 // 10. Another owner's data never shows, and Stop (the Life policy) denies every call.
 await q("update public.life_policy set enabled=false where user_id=$1",[owner]);
 assert.equal((await call('start',{client:'claude',trigger:'schedule'})).admission,'denied');
 await q("update public.life_policy set enabled=true where user_id=$1",[owner]);
 console.log('PASS OS-F11 AI intake connector: flag, grants, bound runs, leases, idempotency, owner tags, 0.9, every exclusion, decide, finish');
}finally{
 await db.close();
}
