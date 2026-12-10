import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
import {authoritativeBrokerRows} from '../../../supabase/functions/money-sync/kite.ts';
const auditUrl = process.env.AUDIT_DATABASE_URL;
if (auditUrl) assert.equal(new URL(auditUrl).hostname, '127.0.0.1');
const f = await openReaderDb(auditUrl ?? process.env.NOTIF_TEST_DATABASE_URL, {connector:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
 const {owner}=await f.student('kite-owner-day');const account=randomUUID();
 const cmd=async(resource,operation,id,expectedVersion,patch)=>{
  const r=await f.as(owner,()=>f.value('select money_command($1) value',[
   {operationId:randomUUID(),schemaVersion:1,resource,operation,target:{id},expectedVersion,patch}]));
  assert.equal(r.status,'applied',JSON.stringify(r));return r;
 };
 await cmd('money_accounts','create',account,0,{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0});
 const zone=async timeZone=>cmd('money_settings','update',owner,
  await f.value("select (lemma_money.settings($1)->>'version')::int value",[owner]),{timeZone});
 await zone('Pacific/Honolulu');
 const localDay=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const realFetch=globalThis.fetch;let calls=0, quoteDay;
 globalThis.fetch=async(input)=>{
  const u=new URL(input);assert.equal(u.hostname,'api.kite.trade');calls++;
  const data={
   '/session/token':{user_id:'SYNTH1',access_token:'synthetic-access'},
   '/portfolio/holdings':[{quantity:10,t1_quantity:0,tradingsymbol:'SYNTH',isin:'INE009A01021',last_price:100,last_price_date:quoteDay}],
   '/portfolio/positions':{net:[]},'/mf/holdings':[],'/trades':[],'/orders':[]
  };
  assert(Object.hasOwn(data,u.pathname));return Response.json({status:'success',data:data[u.pathname]});
 };
 const normalize=()=>authoritativeBrokerRows({key:'synthetic',secret:'synthetic',brokerUser:'SYNTH1'},'synthetic-request');
 let rows, futureRows;
 try {
   rows=await normalize();
   assert.equal(calls,6);
   quoteDay=await f.value("select ((now() at time zone 'Asia/Kolkata')::date+1)::text value");
   futureRows=await normalize();
 }
 finally{globalThis.fetch=realFetch;}
 assert.equal(calls,12);assert.equal(rows.length,1);
 const sourceDay=await f.value("select (now() at time zone 'Asia/Kolkata')::date::text value");
 assert.equal(rows[0].valueOn,sourceDay);
 const sync=(snapshot=rows)=>f.as(null,async()=>{
  const state=hash(randomUUID()),lease=randomUUID();
  const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[owner,account,state]);
  assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
  const inserted=await f.value('select money_sync_finish_kite($1,$2,$3) value',[job,lease,JSON.stringify(snapshot)]);
  return {inserted,status:await f.value('select status value from money_jobs where id=$1',[job])};
 },'service_role');
 const holding=()=>f.value("select to_jsonb(h) value from invest_holdings h where user_id=$1 and account_id=$2",[owner,account]);
 const stock=rows[0],first=await sync();assert.equal(first.status,'done');
 let h=await holding();assert(h,'the latest normalized Indian-market date is eligible in every owner timezone');
 assert.equal(Number(h.units),10);
 const expectedAsOf=await f.value("select extract(epoch from ($1::date::timestamp at time zone 'Asia/Kolkata'))::double precision*1000 value",[sourceDay]);
 assert.equal(Date.parse(h.as_of),expectedAsOf,'a quote-day observation uses market midnight, including when the two zones currently share the same civil date');
 const offsetDay=days=>f.value("select ($1::date+$2::integer)::text value",[sourceDay,days]);
 for(const [offset,quantity] of [[-1,3],[1,20]]){
  const valueOn=await offsetDay(offset),adjusted={...stock,valueOn,units:quantity,amountMinor:quantity*stock.priceMinor,rowHash:hash(valueOn+quantity)};
  await sync([adjusted]);h=await holding();assert.equal(Number(h.units),10,offset<0?'older quote cannot roll back the current holding':'future market quote cannot overwrite');
  assert.equal(Date.parse(h.as_of),expectedAsOf);
 }
 await zone('Asia/Kolkata');await sync();assert.equal(Date.parse((await holding()).as_of),expectedAsOf);
 assert.deepEqual(futureRows,[],'the adapter rejects an explicit future quote instead of labelling it current');
 console.log('PASS current market day admitted in Honolulu; valuation instant invariant across owner zones; older and future market days retain the current holding',{sourceDay,localDay});
}finally{await f.db.close();}
