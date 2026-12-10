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
 // Both OAuth sessions can be created before either callback is claimed.
 // The released schema loses a completed job's claim time, so retain the
 // accepted snapshot when those legacy claim intervals overlap at rollout.
 const overlappingAccount=randomUUID();
 await cmd('money_accounts','create',overlappingAccount,0,{label:'Overlapping rollout portfolio',kind:'investment',openingOn:'2001-01-01',balanceMinor:0});
 const beginLegacy=()=>f.as(null,async()=>{
  const state=createHash('sha256').update(randomUUID()).digest('hex'),lease=randomUUID();
  return {state,lease,job:await f.value('select money_sync_begin_kite($1,$2,$3) value',[owner,overlappingAccount,state])};
 },'service_role');
 await f.db.exec(release);
 await f.db.exec('alter table public.money_jobs disable trigger money_kite_number_claim');
 try {
  const older=await beginLegacy(),newer=await beginLegacy();
  for(const token of [older,newer]){
   assert.equal(await f.as(null,()=>f.value('select money_sync_claim_kite($1,$2) value',[token.state,token.lease]),'service_role'),token.job);
   assert.equal(await f.value("select payload ? 'holdingRevision' value from money_jobs where id=$1",[token.job]),false);
  }
  assert.equal(await f.value('select b.created_at<=a.updated_at value from money_jobs a cross join money_jobs b where a.id=$1 and b.id=$2',[older.job,newer.job]),true,
   'both sessions existed before either claim; creation order cannot establish claim order');
  assert.equal(await finish(newer,today),1);
  assert.equal((await position(overlappingAccount))[0].units,9);
  await f.db.exec(upgrade);
  await f.db.exec('alter table public.money_jobs enable trigger money_kite_number_claim');
  assert.equal(await finish(older,delayedRows),1,'the overlapping legacy observation remains immutable evidence');
  assert.equal((await position(overlappingAccount))[0].units,9,
   'an ambiguous late legacy claim cannot replace the snapshot accepted before deployment');
 } finally {
  await f.db.exec(upgrade);
  await f.db.exec('alter table public.money_jobs enable trigger money_kite_number_claim');
 }
 // Once a post-install completion establishes a head, later legacy claims
 // have a trustworthy order even though all three were admitted before numbering.
 const orderedLegacyAccount=randomUUID();
 await cmd('money_accounts','create',orderedLegacyAccount,0,{label:'Ordered rollout portfolio',kind:'investment',openingOn:'2001-01-01',balanceMinor:0});
 let orderedOlder,orderedNewer,orderedLatest;
 await f.db.exec('alter table public.money_jobs disable trigger money_kite_number_claim');
 try {
  orderedOlder=await claim(orderedLegacyAccount);
  orderedNewer=await claim(orderedLegacyAccount);
  orderedLatest=await claim(orderedLegacyAccount);
  await f.q("update money_jobs set updated_at=updated_at-interval '2 seconds' where id=$1",[orderedOlder.job]);
  await f.q("update money_jobs set updated_at=updated_at-interval '1 second' where id=$1",[orderedNewer.job]);
  for(const token of [orderedOlder,orderedNewer,orderedLatest])
   assert.equal(await f.value("select payload ? 'holdingRevision' value from money_jobs where id=$1",[token.job]),false);
 } finally {
  await f.db.exec('alter table public.money_jobs enable trigger money_kite_number_claim');
 }
 assert.equal(await finish(orderedOlder,delayedRows),1);
 assert.equal((await position(orderedLegacyAccount))[0].units,4);
 assert.equal(await finish(orderedNewer,today),1);
 assert.equal((await position(orderedLegacyAccount))[0].units,9,
  'a newer legacy callback finishing after deployment must outrank the recorded older claim');
 assert.equal(await finish(orderedLatest,await normalize(now,11)),1);
 assert.equal((await position(orderedLegacyAccount))[0].units,11,
  'the accepted head retains ordering across more than two legacy completions');
 // The same total can come from unrelated historic rows. Recover the actual
 // aggregate's date, not an earlier individual observation with the same amount.
 await zone('Pacific/Kiritimati');
 const aggregateAccount=randomUUID();
 await cmd('money_accounts','create',aggregateAccount,0,{label:'Aggregate rollout portfolio',kind:'investment',openingOn:'2001-01-01',balanceMinor:0});
 const aggregateRow=(valueOn,units,priceMinor,label)=>({
  ...today[0],instrumentKind:'fund',valueOn,units,priceMinor,amountMinor:units*priceMinor,
  rowHash:createHash('sha256').update(label).digest('hex'),
 });
 const previousSingle=[aggregateRow(previous[0].valueOn,8,11250,'old equal total')];
 const currentFolios=[aggregateRow(today[0].valueOn,4,10000,'current folio four'),aggregateRow(today[0].valueOn,5,10000,'current folio five')];
 await f.db.exec(release);
 assert.equal(await finish(await claim(aggregateAccount),previousSingle),1);
 assert.equal(await finish(await claim(aggregateAccount),currentFolios),2);
 const aggregateBefore=await position(aggregateAccount);
 assert.equal(aggregateBefore[0].units,9);
 await f.db.exec(upgrade);
 await zone('Pacific/Honolulu');
 const oldReplay=[aggregateRow(previous[0].valueOn,3,10000,'replayed old aggregate')];
 assert.equal(await finish(await claim(aggregateAccount),oldReplay),1);
 assert.equal((await position(aggregateAccount))[0].units,9,
  'an earlier observation with the same total cannot date the newer combined folios');
 assert.equal((await position(aggregateAccount))[0].as_of,aggregateBefore[0].as_of);
 // Absence must preserve that recovered date before changing holding.updated_at.
 assert.equal(await finish(await claim(aggregateAccount),[]),0);
 assert.equal(await f.value('select grade value from invest_holdings where user_id=$1 and account_id=$2',[owner,aggregateAccount]),'missing');
 assert.equal(await finish(await claim(aggregateAccount),oldReplay),0,'replayed immutable evidence remains deduplicated');
 assert.equal((await position(aggregateAccount))[0].units,9,'a recovered legacy date must remain active after an empty snapshot');
 assert.equal(await f.value('select grade value from invest_holdings where user_id=$1 and account_id=$2',[owner,aggregateAccount]),'missing');
 assert.equal(await finish(await claim(aggregateAccount),currentFolios),0);
 assert.equal((await position(aggregateAccount))[0].units,9);
 assert.equal(await f.value('select grade value from invest_holdings where user_id=$1 and account_id=$2',[owner,aggregateAccount]),'confirmed');
 console.log('PASS pre-install UTC+14 position retains its later market value after owner timezone changes');
}finally{await f.db.close();}
