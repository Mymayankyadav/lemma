import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openReaderDb} from './fixtures/reader.mjs';
import {datedEstimate} from '../../../supabase/functions/_shared/money/term-versions.ts';
// Deposits and savings as an owner adds them in the app, read back through the live RPCs.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
let checks=0;
const same=(actual,expected,note)=>{assert.deepEqual(actual,expected,note);checks++;};
try {
 const {owner}=await f.student('deposit-terms');
 const value=(sql,args=[])=>f.as(owner,()=>f.value(sql,args));
 const command=async(resource,operation,id,expectedVersion,patch)=>{
  const result=await value('select money_command($1) value',[
   {schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch}]);
  assert.equal(result.status,'applied',JSON.stringify(result));return result;
 };
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const shift=n=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
 const account=async(label,kind,openingBalanceMinor,liquidity)=>{
  const id=randomUUID();
  await command('money_accounts','create',id,0,{label,mask:null,kind,currency:'INR',openingBalanceMinor,openingOn:shift(-10),
   liquidity,includeInAvailable:liquidity==='instant'});return id;
 };
 const fd=await account('Lake deposit','fd',2500000,'locked');
 const rd=await account('Lake monthly','rd',300000,'locked');
 const savings=await account('Lake savings','bank',1000000,'instant');
 const read=()=>value('select money_accrual_inputs() value');
 const row=(inputs,id)=>inputs.accounts.find(item=>item.id===id);

 const inputs=await read();
 for(const [id,kind,amount] of [[fd,'fd',2500000],[rd,'rd',300000],[savings,'savings',1000000]]) {
  const {terms,movements,movementsComplete,openedOn,grade,balanceMinor}=row(inputs,id);
  same({terms,movements,movementsComplete,openedOn,grade,balanceMinor,kind:row(inputs,id).kind},{terms:null,
   movements:[{on:shift(-10),amountMinor:amount}],movementsComplete:true,openedOn:shift(-10),grade:'reported',balanceMinor:amount,kind});
 }
 // The dates an owner adds under Check terms, then corrects.
 const ruleId=randomUUID(),recorded={accountId:fd,annualRate:'0.073',compounding:'quarterly',dayCount:'actual_365',
  startedOn:shift(-10),maturityOn:shift(355),principalMinor:2500000};
 await command('money_interest_rules','create',ruleId,0,recorded);
 const saved=await read();
 same([row(saved,fd).terms.maturityOn,Number(row(saved,fd).terms.annualRate),row(saved,rd).terms],[shift(355),0.073,null]);

 const live={snapshot:await value('select money_snapshot() value'),inputs,saved};
 if(process.env.MONEY_FIXTURE)console.log('FIXTURE '+JSON.stringify(live));
 // The unit tests open these accounts from a recording. It must keep the shape the server sends.
 const fixture=JSON.parse(await readFile(new URL('../../unit/money-files/fixtures/live-deposits.json',import.meta.url),'utf8'));
 const shape=({snapshot,inputs,saved})=>[snapshot,...snapshot.accounts,snapshot.totals,inputs,...inputs.accounts,...saved.accounts,
  saved.accounts.find(item=>item.terms).terms].map(item=>Object.keys(item).sort());
 same(shape(fixture),shape(live),'recorded shape');
 same(fixture.snapshot.accounts.map(item=>[item.kind,item.grade,item.balanceMinor]).sort(),live.snapshot.accounts.map(item=>[item.kind,item.grade,item.balanceMinor]).sort());

 await command('money_interest_rules','update',ruleId,1,{...recorded,maturityOn:shift(180)});
 await command('money_interest_rules','create',randomUUID(),0,{...recorded,accountId:rd,principalMinor:300000});
 same([row(await read(),fd).terms.maturityOn,row(await read(),rd).terms.maturityOn],[shift(180),shift(355)]);

 // Daily credits pass the first 100 rows. `posted` keeps its limit and `credits` has every one.
 const daily=randomUUID();
 await command('money_accounts','create',daily,0,{label:'Daily savings',mask:null,kind:'bank',currency:'INR',openingBalanceMinor:0,
  openingOn:shift(-119),liquidity:'instant',includeInAvailable:true});
 for(let n=0;n<120;n++)await command('money_entries','create_manual',randomUUID(),0,{accountId:daily,valueOn:shift(-n),amountMinor:100,kind:'interest',merchantText:'Interest'});
 const listed=row(await read(),daily);
 same([listed.posted.length,listed.posted.at(-1).on,listed.credits.length,listed.credits.at(-1),listed.movementsComplete],
  [100,shift(-20),120,{on:day,amountMinor:100},true],'every interest credit');
 same(Object.keys(listed.credits[0]).sort(),['amountMinor','on']);

 // Two sources for the same dates stay beside each other when neither replaces the other.
 const rule=(issuer,ratePpm,replaces=[])=>({issuer,product:'Savings',page:1,documentOn:shift(-20),retrievedOn:shift(-10),from:shift(-10),until:null,
  validThrough:null,eligibility:'closing',method:'whole',cadence:'quarterly',dayCount:'actual/365',rounding:'daily',slabs:[{lowerMinor:0,ratePpm}],replaces});
 const approve=(id,previous,data)=>value('select money_terms_approve($1,$2,$3,$4) value',[savings,id,previous,JSON.stringify(data)]);
 const estimate=async()=>datedEstimate({accountId:savings,asOf:day,closedOn:null,credits:[],
  days:Array.from({length:11},(_,n)=>({on:shift(n-10),closingMinor:1000000,principalMinor:null}))},await value('select money_terms_export($1) value',[savings]));
 const [first,second,third]=[1,2,3].map(()=>randomUUID());
 await approve(first,0,rule('River Bank',36500));
 same((await estimate()).estimatedMinor,1100);
 await approve(second,1,rule('Another source',73000));
 same([(await estimate()).estimatedMinor,(await estimate()).skipped.map(gap=>gap.reason)],[null,['conflict']]);
 await approve(third,2,rule('Another source',73000,[second,first]));
 same((await estimate()).estimatedMinor,2200);
 console.log('PASS '+checks+' checks: deposits added in the app, their dates, every interest credit and two sources');
} finally {await f.db.close();}
