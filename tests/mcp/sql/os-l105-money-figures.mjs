import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openReaderDb} from './fixtures/reader.mjs';
import {deposits,spending,weeklyCash} from '../../../src/data/money/workspace-projections.ts';
// Money figures on the workspace, read from real snapshots of the live RPC.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
let checks=0;
const same=(actual,expected,note)=>{assert.deepEqual(actual,expected,note);checks++;};
try {
 const {owner}=await f.student('money-figures'),{owner:other}=await f.student('money-figures-other');
 const as=owner=>{
  const command=async(resource,operation,id,expectedVersion,patch={})=>{
   const result=await f.as(owner,()=>f.value('select money_command($1) value',[
    {schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch}]));
   assert.equal(result.status,'applied',JSON.stringify(result));return result;
  };
  return {command,snapshot:()=>f.as(owner,()=>f.value('select money_snapshot() value'))};
 };
 const {command,snapshot}=as(owner);
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const shift=n=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
 const monthStart=day.slice(0,8)+'01';
 const bank=randomUUID(),fd=randomUUID(),rd=randomUUID(),fund=randomUUID();
 const opening={openingOn:'2000-01-01',currency:'INR'};
 await command('money_accounts','create',bank,0,{...opening,label:'River',kind:'bank',openingBalanceMinor:0,liquidity:'instant'});
 await command('money_accounts','create',fd,0,{...opening,label:'River deposit',kind:'fd',openingBalanceMinor:2500000,liquidity:'locked',includeInAvailable:false});
 await command('money_accounts','create',rd,0,{...opening,label:'Monthly deposit',kind:'rd',openingBalanceMinor:300000,liquidity:'locked',includeInAvailable:false});
 await command('money_accounts','create',fund,0,{...opening,label:'Broker',kind:'investment',openingBalanceMinor:0,liquidity:'locked',includeInAvailable:false});

 // Deposits keep their kind; other locked accounts do not become deposits.
 let live=await snapshot();
 const kinds=Object.fromEntries(live.accounts.map(row=>[row.label,row.kind]));
 same(kinds,{River:'bank','River deposit':'fd','Monthly deposit':'rd',Broker:'investment'},'deposit kinds');
 same((await f.as(owner,()=>f.value('select money_accounts_read() value'))).map(row=>row.kind).sort(),['bank','fd','investment','rd']);
 const held=deposits(live,day,true);
 same([held.rows.length,held.principal,held.available],[2,2800000,0],'deposit principal and nothing repaid yet');

 // No spending yet has no total, which is different from a recorded zero.
 same(live.spending,{on:day,todayMinor:null,sevenDayMinor:null,monthMinor:null});
 same(spending(live,day),{todayMinor:null,sevenDayMinor:null,monthMinor:null});

 const spend=async(amountMinor,valueOn=day,patch={})=>{
  const id=randomUUID();
  await command('money_entries','create_manual',id,0,{accountId:bank,valueOn,amountMinor,merchantText:'Market',...patch});return id;
 };
 for(let i=0;i<60;i++)await spend(-10000);
 live=await snapshot();
 same(live.entries.length,50,'the entry list stays bounded');
 same([live.spending.todayMinor,live.spending.monthMinor],[600000,600000],'every entry counts');
 same(spending(live,day).monthMinor,600000);

 // Reversals, transfers, income and later dates never add to spending.
 const reversed=await spend(-70000);
 await command('money_entries','reverse',reversed,1,{reason:'Entered twice'});
 await spend(250000,day,{kind:'income'});
 await command('money_entries','create_transfer',randomUUID(),0,{fromAccountId:bank,toAccountId:fund,amountMinor:5000,valueOn:day});
 same((await snapshot()).spending.monthMinor,600000,'only posted spending');
 // Seven days can start in the previous month; the month total never does.
 await spend(-3300,shift(-6));await spend(-4400,shift(-7));
 live=await snapshot();
 const month=600000+(shift(-6)>=monthStart?3300:0)+(shift(-7)>=monthStart?4400:0);
 same(live.spending,{on:day,todayMinor:600000,sevenDayMinor:603300,monthMinor:month},'period bounds');
 same(spending(live,day),{todayMinor:600000,sevenDayMinor:603300,monthMinor:month});
 same((await as(other).snapshot()).spending.monthMinor,null,'another owner sees none of it');

 // A balance that already includes a same-day payment counts it once.
 const cashAccount=randomUUID();
 const second=as(other);
 await second.command('money_accounts','create',cashAccount,0,{...opening,label:'Lake',kind:'bank',openingBalanceMinor:0,liquidity:'instant'});
 const version=async()=>(await second.snapshot()).accounts[0].version;
 await second.command('money_accounts','observe_balance',cashAccount,await version(),{balanceMinor:411400});
 const request={accountId:cashAccount,fileName:'Statement.csv',fileHash:'a'.repeat(64),template:'cash-csv',
  openingMinor:430000,closingMinor:411400,fromOn:day,toOn:day,proofs:[{key:'client',passed:true}],
  rows:[{valueOn:day,amountMinor:-18600,balanceMinor:411400,narrationText:'Market',reference:'SYNTHETIC001'}]};
 const batch=await f.as(other,()=>f.value('select money_import_preview($1) value',[request]));
 assert.equal(batch.status,'parsed',JSON.stringify(batch));
 await second.command('money_import_batches','commit',batch.id,batch.version);
 live=await second.snapshot();
 same([live.accounts[0].availableMinor,live.entries.filter(row=>row.kind==='expense').length],[411400,1]);
 const reserve=live.settings.reserveMinor;
 same(weeklyCash(live,day,[],false).spendable,411400,'the statement balance stands');
 same(weeklyCash(live,day,[],false).remaining,411400-reserve);
 // The unit tests read a recorded snapshot of this owner. It must keep the shape the server sends.
 await second.command('money_accounts','create',randomUUID(),0,{...opening,label:'Lake deposit',kind:'fd',openingBalanceMinor:2500000,liquidity:'locked',includeInAvailable:false});
 live=await second.snapshot();
 if(process.env.MONEY_FIXTURE)console.log('FIXTURE '+JSON.stringify(live));
 const recorded=JSON.parse(await readFile(new URL('../../unit/money-files/fixtures/live-snapshot.json',import.meta.url),'utf8'));
 const shape=value=>[value,...value.accounts,...value.entries,value.spending].map(row=>Object.keys(row).sort());
 same(shape(recorded),shape(live),'recorded snapshot shape');
 same(recorded.accounts.map(row=>[row.kind,row.balanceIncludesEntries]),live.accounts.map(row=>[row.kind,row.balanceIncludesEntries]));
 // A later payment entered in the app is already part of the server's figure.
 await second.command('money_entries','create_manual',randomUUID(),0,{accountId:cashAccount,valueOn:day,amountMinor:-1400,merchantText:'Tea'});
 live=await second.snapshot();
 same([live.accounts[0].balanceIncludesEntries,weeklyCash(live,day,[],false).spendable],[true,410000]);

 for(const role of ['anon','authenticated','service_role'])
  same(await f.value("select has_function_privilege($1,'lemma_money.spending_totals(uuid)','execute') value",[role]),false);
 console.log('PASS '+checks+' checks: deposit kinds, complete spending and balances counted once');
} finally {await f.db.close();}
