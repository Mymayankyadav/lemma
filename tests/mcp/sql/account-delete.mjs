// N103: owner cascade and browser-denied deletion request SQL contracts.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),q=async(sql,params=[])=>(await db.query(sql,params)).rows;
// Give the SQL gate a stable assertion ID: its summary otherwise reports only
// "Expected values to be strictly equal" without the failing test location.
function checkEqual(actual,expected,message){
 const caller=new Error().stack?.split('\n')[2]||'';
 let line=Number(caller.match(/:(\d+):\d+\)?$/)?.[1]||0),label='';
 while(line>0){label=String.fromCharCode(65+(line-1)%26)+label;line=Math.floor((line-1)/26);}
 return assert.equal(actual,expected,message??('ACCOUNT_DELETE_CHECK_'+(label||'UNKNOWN')));
}
const A='11111111-1111-1111-1111-111111111111';
const B='22222222-2222-2222-2222-222222222222';
const hash=value=>createHash('sha256').update(value).digest('hex');
const moneyResult=async(sql,params=[])=>(await q(sql,params))[0].value;
const moneyCommand=(resource,operation,id,expectedVersion,patch={})=>({
 operationId:randomUUID(),schemaVersion:1,resource,operation,target:{id},expectedVersion,patch,
});
const deletionInProgress={code:'42501',message:/Account deletion is in progress/};
const runMoney=command=>moneyResult('select public.money_command($1::jsonb) value',[command]);
async function applyMoney(command){
 const receipt=await runMoney(command);
 checkEqual(receipt.status,'applied',`${command.resource}.${command.operation}: ${receipt.message}`);
 return receipt;
}
async function moneyOwner(owner){
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[owner]);
}
async function seedMoney(owner,day){
 const account=randomUUID(),payee=randomUUID(),execution=randomUUID(),amount=45000,opening=2148000;
 await moneyOwner(owner);
 await applyMoney(moneyCommand('money_accounts','create',account,0,{
  label:'Cash account',kind:'cash',balanceMinor:opening,openingOn:'2000-01-01',
 }));
 const [{id:category}]=await q("select id from public.money_categories where key='home.rent'");
 const history=await q(`select ((date_trunc('month',$1::date)-make_interval(months=>age))::date+7)::text as history_day
  from generate_series(1,3) age`,[day]);
 for(const month of history){
  await applyMoney(moneyCommand('money_entries','create_manual',randomUUID(),0,{
   accountId:account,valueOn:month.history_day,amountMinor:-50000,categoryId:category,
  }));
 }
 await applyMoney(moneyCommand('money_payees','create',payee,0,{label:'Fixture recipient',vpa:'receiver@okbank'}));
 await db.exec('set role service_role');
 const request={kind:'purchase',title:'Book',amountMinor:amount};
 const context=await moneyResult('select public.money_evaluation_context($1,$2::jsonb) value',[owner,request]);
 const proof={...request,watermark:context.watermark,expiresAt:context.expiresAt,verdict:'buy',
  rules:[{label:'Reserve',hard:true,passed:true}],options:[{key:'buy',feasible:true}],questions:[]};
 const decision=await moneyResult('select public.money_evaluation_save($1,$2::jsonb,$3::jsonb,$4::jsonb) value',
  [owner,request,context,proof]);
 await moneyOwner(owner);
 await applyMoney(moneyCommand('money_decisions','choose',decision.id,1,{chosenKey:'buy'}));
 await applyMoney(moneyCommand('money_executions','prepare',execution,0,{decisionId:decision.id,channel:'upi_intent',payeeId:payee}));
 await applyMoney(moneyCommand('money_executions','handoff',execution,1));
 const {reference}=await moneyResult('select public.money_execution_status(p_execution_id=>$1) value',[execution]);
 const statement={accountId:account,fileName:'Bank.csv',fileHash:hash(owner),template:'cash-csv',
  openingMinor:opening,closingMinor:opening-amount,fromOn:day,toOn:day,
  rows:[{valueOn:day,amountMinor:-amount,balanceMinor:opening-amount,narrationText:'Book',reference}]};
 await db.exec('set role service_role');
 const batch=await moneyResult('select public.money_import_preview_service($1,$2::jsonb) value',[owner,statement]);
 checkEqual(batch.status,'parsed','trusted bank statement must be parsed');
 await moneyOwner(owner);
 const receipt=await applyMoney(moneyCommand('money_import_batches','commit',batch.id,batch.version));
 const entry=receipt.changed.find(row=>row.resource==='money_entries').id;
 checkEqual((await moneyResult('select public.money_entry_read($1) value',[entry])).grade,
  'confirmed','trusted import must post confirmed ledger evidence');
 const broker=randomUUID(),holding=randomUUID();
 await applyMoney(moneyCommand('money_accounts','create',broker,0,{
  label:'Broker',kind:'investment',balanceMinor:0,openingOn:'2000-01-01',
 }));
 await applyMoney(moneyCommand('invest_holdings','create',holding,0,{label:'ETF',kind:'etf',assetClass:'equity',accountId:broker}));
 await applyMoney(moneyCommand('invest_trades','record_trade',randomUUID(),0,{
  holdingId:holding,cashAccountId:account,side:'buy',tradeOn:day,units:'1',price:'100.50',feeMinor:10,
 }));
 await applyMoney(moneyCommand('supply_items','create',randomUUID(),0,{label:'Pens',area:'Desk',unit:'pcs',quantity:'4'}));
 await db.exec('reset role');
 return {account,statement};
}
try{
 await db.exec('create role anon;create role authenticated;create role service_role;'+
  'create schema auth;create schema extensions;'+
  'create table auth.users(id uuid primary key)');
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $auth$"+
  "select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,"+
  "nullif(current_setting('test.uid',true),'')::uuid) $auth$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql "+
  "as $bytes$select decode(repeat('00',n),'hex')$bytes$");
 await db.exec("grant usage on schema auth to authenticated;"+
  "grant execute on function auth.uid() to authenticated");
 const directory=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(directory)).filter(n=>n.endsWith('.sql')&&
  n!=='20261029164332_lemma_storage.sql').sort();
 assert(names.includes('20261207062300_account_delete_guard.sql'));
 for(const name of names)await db.exec(await readFile(new URL(name,directory),'utf8'));
 await q('insert into auth.users(id) values($1),($2)',[A,B]);
 for(const id of [A,B])
  await q("insert into public.settings(user_id,connector_secret) values($1,$2)",
   [id,id===A?'a'.repeat(48):'b'.repeat(48)]);
 // Exercise a representative multi-level owner data graph, not merely
 // settings and actions: projects -> notes -> cards -> reviews. The second
 // owner must retain every record after the first owner is deleted.
 const records=[
  {user:A,subject:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   project:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
   note:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
   card:'11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',slug:'owner-a'},
  {user:B,subject:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   project:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
   note:'ffffffff-ffff-4fff-8fff-ffffffffffff',
   card:'22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb',slug:'owner-b'}
 ];
 for(const fixture of records){
  const {user,subject,project,note,card,slug}=fixture;
  await q('insert into public.subjects(id,user_id,name,glyph,hue) '+
   'values($1,$2,$3,$4,$5)',[subject,user,'Owner '+slug,'∑','amber']);
  await q('insert into public.projects(id,user_id,slug,subject_id,title,goal) '+
   'values($1,$2,$3,$4,$5,$6)',[project,user,slug,subject,
    'Private '+slug,'Delete only the target owner']);
  await q('insert into public.notes(id,user_id,project_id,front,back) '+
   'values($1,$2,$3,$4,$5)',[note,user,project,'Owner note '+slug,'Private answer']);
  await q('insert into public.cards(id,user_id,note_id,ord) '+
   'values($1,$2,$3,1)',[card,user,note]);
  await q('insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) '+
   "values($1,$2,3,0,100,'{}'::jsonb)",[user,card]);
  const [{id:sitting}]=await q(`insert into public.exam_sittings
   (user_id,project_id,title,time_zone,objective,sources,blueprint,status,phase,card_mode)
   values($1,$2,'Final','UTC','expected_marks','[]','[]','planned','map','later') returning id`,[user,project]);
  await db.exec('set role service_role');
  await q('select public.log_exam_decision($1,$2,now(),$3)',[user,sitting,{
   inputs_hash:'a'.repeat(64),inputs:{},candidates:[{action:'teach'}],
   chosen:{action:'teach',rationale:'Timed lesson'},qualitative:{},predictions:[],policy:'selector-v1',shadow:true,
  }]);
  await db.exec('reset role');
 }
 // Both owners have posted ledger facts and reconciled payment evidence.
 // These records must be purged while the target owner still exists in Auth.
 const day=await moneyResult("select (now() at time zone 'Asia/Kolkata')::date::text value");
 const moneyA=await seedMoney(A,day);
 const moneyB=await seedMoney(B,day);
 await db.exec('set role service_role');
 assert.deepEqual(await moneyResult('select public.money_execution_reconcile_due(20) value'),{checked:2,changed:2});
 await db.exec('reset role');
 checkEqual((await q('select count(*)::int n from public.money_upi_reconciliation_checks where cardinality(candidate_ids)=1'))[0].n,2,
  'both owners must have a verified UPI reconciliation checkpoint');
 checkEqual((await q("select count(*)::int n from public.money_executions where status='reconciled'"))[0].n,2,
  'both handoffs must be reconciled from the posted statement evidence');
 for(const [table,factChange,immutable] of [
  ['money_entries',"ref_text='changed reference'",/must be reversed|immutable/],
  ['money_postings','amount_minor=amount_minor+1',/immutable/],
  ['money_observations',"ref_text='changed reference'",/immutable/],
  ['invest_trades','gross_minor=gross_minor+1',/immutable/],
  ['supply_observations','quantity=quantity+1',/immutable/],
 ]){
  await assert.rejects(q('delete from public.'+table+' where user_id=$1',[A]),
   {code:'23514',message:immutable},'ordinary delete must preserve '+table);
  await assert.rejects(q('update public.'+table+' set '+factChange+' where user_id=$1',[A]),
   {code:'23514',message:/immutable/},'ordinary update must preserve '+table);
 }
 await moneyOwner(A);
 const grant=await applyMoney(moneyCommand('money_grants','create',randomUUID(),0,{
  label:'Fixture connection',days:1,purposes:['review'],scopes:['money.record'],
 }));
 const moneyMcpRecord=()=>moneyResult("select public.money_mcp_call($1,null,null,'record',$2::jsonb) value",[
  hash(grant.result.token),{purpose:'review',command:moneyCommand('money_entries','create_manual',randomUUID(),0,{
   accountId:moneyA.account,amountMinor:-100,
  })},
 ]);
 await db.exec('set role service_role');
 checkEqual((await moneyMcpRecord()).status,'applied','the MCP grant must allow a valid write before the marker');
 await db.exec('reset role');
 await assert.rejects(q('delete from public.exam_decisions where user_id=$1',[A]),/append-only/);
 // Audit details do not carry user_id. Their FK to owner actions must be
 // removed before the parent action; another owner's audit remains intact.
 const actionA=(await q("insert into public.actions(user_id,txid,source,summary) "+
  "values($1,90000001,'system','delete-A fixture') returning no",[A]))[0].no;
 const actionB=(await q("insert into public.actions(user_id,txid,source,summary) "+
  "values($1,90000002,'system','preserve-B fixture') returning no",[B]))[0].no;
 for(const actionNo of [actionA,actionB])
  await q("insert into public.action_changes(action_no,seq,table_name,row_pk,op) "+
   "values($1,1,'settings','{}'::jsonb,'insert')",[actionNo]);
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[A]);
 checkEqual((await q('select public.lemma_storage_owner_can_write() ok'))[0].ok,true);
 await assert.rejects(q('select public.lemma_begin_account_delete($1::uuid)',[A]),
  /permission denied|Service role required/);
 await assert.rejects(q("insert into public.account_deletion_requests(user_id) values($1)",[A]),
  /permission denied|row.level security/);
 await db.exec('reset role');
 await q("select set_config('test.uid','',false)");
 await db.exec('set role service_role');
 await q('select public.lemma_begin_account_delete($1::uuid)',[A]);
 await q('select public.lemma_begin_account_delete($1::uuid)',[A]);
 await db.exec('reset role');
 checkEqual((await q('select count(*)::int n from public.account_deletion_requests'))[0].n,1);
 // The marker must stop new public-table writes as well as Storage writes,
 // including stale other-tab JWTs. A denied insert/update/delete must not
 // create an action journal row or change any owner record.
 const actionCountBefore=(await q('select count(*)::int n from public.actions where user_id=$1',[A]))[0].n;
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[A]);
 checkEqual((await q('select public.lemma_storage_owner_can_write() ok'))[0].ok,false);
 checkEqual((await q('select count(*)::int n from public.account_deletion_requests'))[0].n,1);
 await assert.rejects(q("insert into public.subjects(id,user_id,name,glyph,hue) "+
  "values('abababab-abab-4aba-8aba-abababababab',$1,'Rejected A','∑','amber')",[A]),
  /Account deletion is in progress|permission denied/);
 await assert.rejects(q('update public.settings set reviews_per_day=reviews_per_day+1 where user_id=$1',[A]),
  /Account deletion is in progress|permission denied/);
 await assert.rejects(q('delete from public.notes where user_id=$1',[A]),
  /Account deletion is in progress|permission denied/);
 await assert.rejects(runMoney(moneyCommand('money_entries','create_manual',randomUUID(),0,{
  accountId:moneyA.account,amountMinor:-100,
 })),deletionInProgress,'a marked owner cannot post through the app command');
 await db.exec('reset role');
 checkEqual((await q('select count(*)::int n from public.actions where user_id=$1',[A]))[0].n,
  actionCountBefore,'rejected owner writes must not create audit rows');
 // The MCP connector writes as service_role through SECURITY DEFINER commands
 // (mcp_commit/mcp_command/mcp_seen), where current_setting('role') stays
 // 'service_role'. The marker must stop that path too, or an in-flight connector
 // write could recreate actions/action_changes after the purge and block Auth
 // deletion. This helper mirrors that execution context.
 await db.exec(`create function public.test_mcp_owner_write(p_user uuid,p_kind text)
  returns void language plpgsql security definer set search_path='' as $mcp$
  begin
   if p_kind='action' then
    insert into public.actions(user_id,txid,source,summary)
     values(p_user,90000009,'chatgpt','mcp write during deletion');
   elsif p_kind='delete' then
    delete from public.notes where user_id=p_user;
   elsif p_kind='delete_forecast' then
    delete from public.exam_decisions where user_id=p_user;
   elsif p_kind='delete_money' then
    delete from public.money_entries where user_id=p_user;
   elsif p_kind='seen' then
    update public.settings set connector_last_seen_at=pg_catalog.now()
     where user_id=p_user;
   else
    insert into public.subjects(id,user_id,name,glyph,hue)
     values('acacacac-acac-4aca-8aca-acacacacacac',p_user,'Rejected MCP','∑','amber');
   end if;
  end $mcp$;
  revoke all on function public.test_mcp_owner_write(uuid,text) from public;
  grant execute on function public.test_mcp_owner_write(uuid,text) to service_role`);
 await db.exec('set role service_role');
 for(const kind of ['action','seen','subject','delete'])
  await assert.rejects(q('select public.test_mcp_owner_write($1::uuid,$2)',[A,kind]),
   /Account deletion is in progress/,'MCP-style '+kind+' write for marked A');
 await assert.rejects(q('select public.test_mcp_owner_write($1,$2)',[A,'delete_forecast']),/append-only/,
  'a deletion request alone must not authorize a forecast delete');
 const deleteMoney=owner=>q("select public.test_mcp_owner_write($1,'delete_money')",[owner]);
 await assert.rejects(deleteMoney(A),deletionInProgress,'a deletion request alone cannot delete posted Money facts');
 await db.exec("begin;select set_config('lemma.source','system',true);select set_config('lemma.tool','purge_path',true)");
 try{
  await assert.rejects(deleteMoney(A),deletionInProgress,'caller-supplied provenance cannot authorize a Money delete');
 }finally{await db.exec('rollback')}
 await assert.rejects(moneyMcpRecord(),deletionInProgress,'a marked owner cannot record through Money MCP');
 await assert.rejects(moneyResult('select public.money_import_preview_service($1,$2::jsonb) value',[
  A,{...moneyA.statement,fileHash:hash('in-flight statement')},
 ]),deletionInProgress,'an in-flight service import cannot recreate marked owner data');
 await assert.rejects(q(`update public.account_deletion_requests
  set cleanup_txid=pg_catalog.txid_current(),cleanup_pid=pg_catalog.pg_backend_pid() where user_id=$1`,[A]),
  /permission denied/,'service role cannot grant itself a cleanup window');
 // A service-role write for an owner without a marker is unaffected.
 await q('select public.test_mcp_owner_write($1::uuid,$2)',[B,'seen']);
 await db.exec('reset role');
 for(const role of ['anon','authenticated','service_role'])
  checkEqual(await moneyResult(`select has_function_privilege($1,'lemma_money.account_fact_deletion_allowed(uuid)','execute') value`,[role]),
   false,'the immutable-fact cleanup check is private to its triggers');
 // Only the service purge can create this pair. The fixture admin varies one
 // element at a time to exercise the actual delete guards.
 for(const [label,transactionOffset,backendOffset,asService,target,error] of [
  ['matching transaction',1,0,true,A,deletionInProgress],
  ['matching backend',0,1,true,A,deletionInProgress],
  ['service caller',0,0,false,A,deletionInProgress],
  ['marked owner',0,0,true,B,{code:'23514',message:/Money entries must be reversed/}],
 ]){
  await db.exec('begin');
  try{
   await q(`update public.account_deletion_requests
    set cleanup_txid=pg_catalog.txid_current()+$2::bigint,cleanup_pid=pg_catalog.pg_backend_pid()+$3::int where user_id=$1`,
    [A,transactionOffset,backendOffset]);
   if(asService)await db.exec('set local role service_role');
   await assert.rejects(deleteMoney(target),error,'Money cleanup requires the '+label);
  }finally{await db.exec('rollback')}
 }
 // Even a write caused by another owner's trigger must respect the target's marker.
 await db.exec(`create function public.test_nested_money_write() returns trigger
  language plpgsql security definer set search_path='' as $nested$
  begin
   if new.reviews_per_day=old.reviews_per_day+1 then
    insert into public.money_counterparties(user_id,name_text) values(TG_ARGV[0]::uuid,'Rejected nested Money');
   else
    update public.money_payees set label='Rejected nested Money' where user_id=TG_ARGV[0]::uuid;
   end if;
   return new;
  end $nested$;
  create trigger test_nested_money_write after update of reviews_per_day on public.settings
   for each row execute function public.test_nested_money_write('${A}')`);
 await moneyOwner(B);
 for(const [offset,operation] of [[1,'insert'],[2,'update']]){
  await assert.rejects(q('update public.settings set reviews_per_day=reviews_per_day+$2::int where user_id=$1',[B,offset]),
   deletionInProgress,'a nested Money '+operation+' must obey the target owner marker');
 }
 await db.exec('reset role;drop trigger test_nested_money_write on public.settings;drop function public.test_nested_money_write()');
 // The SQL test creates a plain service_role (without BYPASSRLS). It cannot
 // directly SELECT protected notes under owner RLS; inspect after reset,
 // while still testing the service-role DELETE under the actual role.
 checkEqual((await q('select count(*)::int n from public.notes where user_id=$1',[A]))[0].n,1,
  'denied MCP-style DELETE must preserve the marked owner note');
 checkEqual((await q('select count(*)::int n from public.actions where user_id=$1',[A]))[0].n,
  actionCountBefore,'rejected MCP writes must not create audit rows');
 checkEqual((await q("select count(*)::int n from public.subjects where user_id=$1 and name='Rejected MCP'",[A]))[0].n,
  0,'rejected MCP write must not create an owner row');
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[B]);
 checkEqual((await q('select public.lemma_storage_owner_can_write() ok'))[0].ok,true);
 checkEqual((await q('select count(*)::int n from public.account_deletion_requests'))[0].n,0);
 const bWrite=await q('update public.settings set reviews_per_day=reviews_per_day+1 '+
  'where user_id=$1 returning user_id',[B]);
 checkEqual(bWrite.length,1,'unmarked owner B must retain write access');
 await applyMoney(moneyCommand('money_entries','create_manual',randomUUID(),0,{accountId:moneyB.account,amountMinor:-100}));
 await db.exec('reset role');
 const moneyTables=await q(`select c.relname table_name,exists(
   select 1 from pg_catalog.pg_trigger t where t.tgrelid=c.oid and t.tgname='lemma_account_delete_write_guard'
    and not t.tgisinternal and t.tgenabled='O'
  ) guarded
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid=c.oid
  where n.nspname='public' and c.relkind='r' and c.relname ~ '^(money|invest|supply)_'
   and a.attname='user_id' and a.attnum>0 and not a.attisdropped order by c.relname`);
 const moneyRows=(owner,table)=>moneyResult(`select jsonb_agg(to_jsonb(r) order by to_jsonb(r)) value
  from public."${table.replaceAll('"','""')}" r where user_id=$1`,[owner]);
 const retainedMoney=new Map();
 for(const {table_name,guarded} of moneyTables){
  checkEqual(guarded,true,'deletion must guard '+table_name);
  retainedMoney.set(table_name,await moneyRows(B,table_name));
 }
 // Service-only cleanup removes every owner-keyed public row *before* hard
 // Auth deletion. Auth's FKs otherwise block on non-cascading audit actions.
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[A]);
 await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:A,role:'service_role'})]);
 await assert.rejects(q('select public.lemma_purge_account_rows($1::uuid)',[A]),
  /permission denied|Service role required/,'a forged JWT role claim cannot authorize the purge');
 await db.exec('reset role');
 await q("select set_config('request.jwt.claims','',false)");
 await q("select set_config('test.uid','',false)");
 await db.exec('set role service_role');
 await assert.rejects(q('select public.lemma_purge_account_rows($1::uuid)',[B]),
  /Account deletion must be secured/);
 await db.exec('begin');
 const purged=(await q('select public.lemma_purge_account_rows($1::uuid) result',[A]))[0].result;
 checkEqual(purged.status,'purged');
 await db.exec('commit'); // Deferred ledger balance checks run after the cleanup window is closed.
 const retry=(await q('select public.lemma_purge_account_rows($1::uuid) result',[A]))[0].result;
 checkEqual(retry.status,'purged','retry is idempotent before Auth deletion');
 checkEqual(retry.rowsRemoved,0,'no owner data must reappear after the purge');
 await db.exec('reset role');
 // The PGlite fixture's plain service_role does not have production's
 // BYPASSRLS. Verify the private marker postcondition as the fixture admin.
 assert.deepEqual((await q('select cleanup_txid,cleanup_pid from public.account_deletion_requests where user_id=$1',[A]))[0],
  {cleanup_txid:null,cleanup_pid:null},'the purge must close its cleanup window');
 checkEqual((await q('select count(*)::int n from auth.users where id=$1',[A]))[0].n,1,
  'all public owner rows must be purged before removing Auth');
 const owners=await q("select c.relname table_name from pg_catalog.pg_class c "+
  "join pg_catalog.pg_namespace n on n.oid=c.relnamespace "+
  "join pg_catalog.pg_attribute a on a.attrelid=c.oid "+
  "where n.nspname='public' and c.relkind in ('r','p') "+
  "and a.attname='user_id' and a.attnum>0 and not a.attisdropped "+
  "and c.relname<>'account_deletion_requests'");
 for(const {table_name} of owners){
  const count=(await q('select count(*)::int n from public."'+table_name.replaceAll('"','""')+'" where user_id=$1',[A]))[0].n;
  checkEqual(count,0,'owner row remained in '+table_name);
 }
 checkEqual((await q('select count(*)::int n from public.account_deletion_requests where user_id=$1',[A]))[0].n,
  1,'deletion guard remains until Auth user is removed');
 checkEqual((await q('select count(*)::int n from public.action_changes where action_no=$1',[actionA]))[0].n,
  0,'owner A audit details must be purged before Auth');
 checkEqual((await q('select count(*)::int n from public.action_changes where action_no=$1',[actionB]))[0].n,
  1,'owner B audit details must be retained');
 checkEqual((await q('select count(*)::int n from public.actions where no=$1 and user_id=$2',[actionB,B]))[0].n,
  1,'owner B audit action must be retained');
 for(const table of ['subjects','projects','notes','cards','reviews','exam_decisions','exam_sittings']){
  checkEqual((await q('select count(*)::int n from public.'+table+' where user_id=$1',[A]))[0].n,
   0,'owner A still has '+table);
  checkEqual((await q('select count(*)::int n from public.'+table+' where user_id=$1',[B]))[0].n,
   1,'owner B lost '+table);
 }
 await q('delete from auth.users where id=$1',[A]);
 assert.deepEqual(await q('select id from auth.users'),[{id:B}],'only A must be removed from Auth');
 for(const [table,rows] of retainedMoney)
  assert.deepEqual(await moneyRows(B,table),rows,'owner B data changed in '+table);
 checkEqual((await q('select count(*)::int n from public.settings where user_id=$1',[A]))[0].n,0);
 checkEqual((await q('select count(*)::int n from public.settings where user_id=$1',[B]))[0].n,1);
 checkEqual((await q('select count(*)::int n from public.account_deletion_requests'))[0].n,0);
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[A]);
 checkEqual((await q('select public.lemma_storage_owner_can_write() ok'))[0].ok,false,
  'stale JWT must not re-enable Storage writes after Auth deletion');
 await db.exec('reset role');
 // A Money-only owner still supports the original FK cascade after Auth itself is removed.
 const cascadeOwner=randomUUID();
 await q('insert into auth.users(id) values($1)',[cascadeOwner]);
 await seedMoney(cascadeOwner,day);
 await db.exec('set role service_role');
 assert.deepEqual(await moneyResult('select public.money_execution_reconcile_due(20) value'),{checked:1,changed:1});
 await q('select public.lemma_begin_account_delete($1::uuid)',[cascadeOwner]);
 await db.exec('reset role');
 await q('delete from auth.users where id=$1',[cascadeOwner]);
 for(const {table_name} of moneyTables)
  checkEqual(await moneyRows(cascadeOwner,table_name),null,'post-Auth cascade must remove '+table_name);
 // The handler authenticates the caller; purge.ts owns the actual Storage,
 // row-purge and Auth cleanup. Inspect both, never silently drop an assertion.
 const source=(await Promise.all([
  readFile(new URL('../../../supabase/functions/account-delete/index.ts',import.meta.url),'utf8'),
  readFile(new URL('../../../supabase/functions/account-delete/purge.ts',import.meta.url),'utf8'),
 ])).join('\n');
 assert(source.includes("admin.auth.getUser(token)"));
 assert(source.includes("admin.storage.from(bucket.id)"));
 assert(source.includes("storage.remove(paths.slice(i,i+100))"));
 assert(source.includes("admin.auth.admin.deleteUser(userId,false)"));
 assert(source.includes("admin.rpc('lemma_account_drive_storage_roots',{p_owner:userId})"));
 assert(source.includes("admin.rpc('lemma_purge_account_rows',{p_owner:userId})"));
 assert(source.indexOf("admin.rpc('lemma_account_drive_storage_roots'")<
  source.indexOf("admin.rpc('lemma_purge_account_rows'"));
 assert(source.indexOf("admin.rpc('lemma_purge_account_rows'")<
  source.indexOf("admin.auth.admin.deleteUser(userId,false)"));
 assert(!source.includes("delete from storage.objects"));
 console.log('PASS N103 service-only begin, immutable Money purge, owner isolation, auth cascade, stale-JWT Storage guard and Storage API');
}finally{await db.close()}
