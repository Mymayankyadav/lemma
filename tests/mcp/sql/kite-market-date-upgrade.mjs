import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
import {authoritativeBrokerRows} from '../../../supabase/functions/money-sync/kite.ts';
const auditUrl = process.env.AUDIT_DATABASE_URL;
if (auditUrl) assert.equal(new URL(auditUrl).hostname, '127.0.0.1');
const f = await openReaderDb(auditUrl ?? process.env.NOTIF_TEST_DATABASE_URL, {connector:true});
try{
 const {owner}=await f.student('exchange-day');
 const cmd=async(resource,operation,id,version,patch)=>{
  const r=await f.as(owner,()=>f.value('select public.money_command($1) value',[{schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion:version,patch}]));
  assert.equal(r.status,'applied',JSON.stringify(r));
 };
 const account=randomUUID();await cmd('money_accounts','create',account,0,{label:'Local portfolio',kind:'investment',openingOn:'2001-01-01',balanceMinor:0});
 const zone=async name=>cmd('money_settings','update',owner,await f.value("select (lemma_money.settings($1)->>'version')::int value",[owner]),{timeZone:name});
 await zone('Pacific/Kiritimati');
 const local=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const now=Date.now();
 const normalize=async(instant,units)=>{
  const wall=Date.now,previous=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async url=>{
   const path=new URL(url).pathname;calls.push(path);
   const result={'/session/token':{user_id:'FIXED',access_token:'local-dummy'},'/portfolio/holdings':[{quantity:units,t1_quantity:0,tradingsymbol:'SYNTHETIC',isin:'INE005A01021',last_price:12.50}],'/portfolio/positions':{net:[]},'/mf/holdings':[],'/trades':[],'/orders':[]};
   assert(Object.hasOwn(result,path));return Response.json({status:'success',data:result[path]});
  };
  try{
   Date.now=()=>instant;
   const rows=await authoritativeBrokerRows({key:'local-dummy',secret:'local-dummy',brokerUser:'FIXED'},'local-dummy');
   assert.equal(calls.length,6);assert.equal(rows.length,1);assert.equal(rows[0].units,units);return rows;
  }finally{Date.now=wall;globalThis.fetch=previous;}
 };
 const previous=await normalize(now-86400000,4),today=await normalize(now,9);
 assert(today[0].valueOn<=local);
 const claim=(broker=account)=>f.as(null,async()=>{
  const state=createHash('sha256').update(randomUUID()).digest('hex'),lease=randomUUID();
  const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[owner,broker,state]);
  assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
  return {job,lease};
 },'service_role');
 const finish=({job,lease},rows)=>f.as(null,async()=>{
  const applied=await f.value('select money_sync_finish_kite($1,$2,$3) value',[job,lease,JSON.stringify(rows)]);
  assert.equal(await f.value('select status value from money_jobs where id=$1',[job]),'done');return applied;
 },'service_role');
 const sync=async rows=>finish(await claim(),rows);
 const position=(broker=account)=>f.q('select units::float8 units,as_of::text as_of from invest_holdings where user_id=$1 and account_id=$2',[owner,broker]);
 // Recreate the released materializer during setup, then upgrade a populated database.
 const migrations=new URL('../../../supabase/migrations/',import.meta.url);
 const original=await readFile(new URL('20261218007100_money_22_kite_holdings.sql',migrations),'utf8');
 const release=original.slice(original.indexOf('create function lemma_money.materialize_kite_holdings'),original.indexOf('create trigger money_kite_completed_holdings')).replace('create function','create or replace function');
 const upgrade=await f.value("select pg_get_functiondef('lemma_money.materialize_kite_holdings()'::regprocedure) value");
 await f.db.exec(release);
 assert.equal(await sync(today),1);
 const before=await position();assert.equal(before[0].units,9);
 await f.db.exec(upgrade);
 await zone('Pacific/Honolulu');
 assert.equal(await sync(previous),1);
 const after=await position();
 console.log(JSON.stringify({ownerZone:'Pacific/Kiritimati',ownerDay:local,admittedDays:[today[0].valueOn,previous[0].valueOn],preInstallHolding:before,postInstallOlderQuote:after}));
 assert.equal(after[0].units,9,'An older broker quote must preserve the newer pre-install position');
 // A successful pre-install job has no revision or account head. Its creation
 // after another job's claim proves it was admitted later, even across deployment.
 await zone('Asia/Kolkata');
 const legacyAccount=randomUUID();
 await cmd('money_accounts','create',legacyAccount,0,{label:'Rollout portfolio',kind:'investment',openingOn:'2001-01-01',balanceMinor:0});
 await f.db.exec(release);
 const delayed=await claim(legacyAccount), firstCompleted=await claim(legacyAccount);
 await f.q("update money_jobs set payload=payload-'holdingRevision' where id in ($1,$2)",[delayed.job,firstCompleted.job]);
 // Give the two pre-install claims distinct instants on clocks with coarse resolution.
 await f.q("update money_jobs set created_at=created_at-interval '1 second', updated_at=updated_at-interval '1 second' where id=$1",[delayed.job]);
 assert.equal(await finish(firstCompleted,today),1);
 assert.equal((await position(legacyAccount))[0].units,9);
 await f.db.exec(upgrade);
 const delayedRows=await normalize(now,4);
 assert.equal(await finish(delayed,delayedRows),1,'retain the older observation across deployment');
 assert.equal((await position(legacyAccount))[0].units,9,'a late legacy claim cannot replace a provably newer pre-install success');
 console.log('PASS pre-install UTC+14 position retains its later market value after owner timezone changes');
}finally{await f.db.close();}
