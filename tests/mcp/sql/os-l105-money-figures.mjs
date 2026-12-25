import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openReaderDb} from './fixtures/reader.mjs';
import {deposits,investments,spending,trustedWorkspaceTotals,weeklyCash} from '../../../src/data/money/workspace-projections.ts';
// Money figures on the workspace, read from real snapshots of the live RPC.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
let checks=0;
// The app reads a snapshot with camel case keys (normalizeMoneySnapshot).
const camel=value=>Array.isArray(value)?value.map(camel):value&&typeof value==='object'?
 Object.fromEntries(Object.entries(value).map(([key,item])=>[key.replace(/_([a-z])/g,(_,letter)=>letter.toUpperCase()),camel(item)])):value;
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
 const shape=value=>[value,...value.accounts,...value.entries,value.spending,value.totals,value.totals.portfolio,...value.totals.repaid].map(row=>Object.keys(row).sort());
 same(shape(recorded),shape(live),'recorded snapshot shape');
 same(recorded.accounts.map(row=>[row.kind,row.balanceIncludesEntries]),live.accounts.map(row=>[row.kind,row.balanceIncludesEntries]));
 // A later payment entered in the app is already part of the server's figure.
 await second.command('money_entries','create_manual',randomUUID(),0,{accountId:cashAccount,valueOn:day,amountMinor:-1400,merchantText:'Tea'});
 live=await second.snapshot();
 same([live.accounts[0].balanceIncludesEntries,weeklyCash(live,day,[],false).spendable],[true,410000]);

 // The lists in a snapshot stop at 50 rows, and entries start with the month. No figure may.
 const {owner:third}=await f.student('money-full-lists'),full=as(third);
 const access={granted:true,locked:false,hidden:false,invest:true},commitments={needs:[],other:[],incomplete:false};
 const lists=async()=>camel(await full.snapshot());
 const older=({totals:_,...snapshot})=>snapshot;
 const [home,term,monthly,broker]=[1,2,3,4].map(()=>randomUUID());
 await full.command('money_accounts','create',home,0,{...opening,label:'Hill',kind:'bank',openingBalanceMinor:10000000,liquidity:'instant'});
 await full.command('money_accounts','create',term,0,{...opening,label:'Hill deposit',kind:'fd',openingBalanceMinor:2500000,liquidity:'locked',includeInAvailable:false});
 await full.command('money_accounts','create',monthly,0,{...opening,label:'Hill monthly',kind:'rd',openingBalanceMinor:0,liquidity:'locked',includeInAvailable:false});
 await full.command('money_accounts','create',broker,0,{...opening,label:'Hill broker',kind:'investment',openingBalanceMinor:0,liquidity:'locked',includeInAvailable:false});
 const hold=async(dueOn,amountMinor)=>{const id=randomUUID();
  await full.command('money_reservations','create',id,0,{label:'Reserved',dueOn,amountMinor});return id;};
 for(let i=0;i<51;i++)await full.command('money_reservations','release',await hold(day,1000),1);
 const active=await hold(shift(2),4000000);
 live=await lists();
 same([live.reservations.length,live.reservations.filter(row=>row.status==='active').length],[50,0],'only released holds are listed');
 let cash=weeklyCash(live,day,[],false);
 same([cash.spendable,cash.holds.map(row=>[row.id,row.amountMinor])],[6000000,[[active,4000000]]],'the active hold counts');
 same([cash.spendable,trustedWorkspaceTotals(live,day,access,commitments).cash.minor+live.settings.reserveMinor],
  [live.availableNow.value,live.availableNow.value]);
 same(weeklyCash(older(live),day,[],false).spendable,null,'a full list without the total is incomplete');

 const holding=async(label,kind,valueMinor,costMinor,patch={})=>{
  const instrument=await f.value(`insert into invest_instruments(kind,label,asset_class) values($1,$2,'equity') returning id value`,[kind,label]);
  await f.q(`insert into invest_holdings(user_id,account_id,instrument_id,label,kind,asset_class,units,price,value_minor,cost_minor,cost_known,grade,locked_until)
   values($1,$2,$3,$4,$5,'equity',1,1,$6,$7,$8,$9,$10)`,[third,patch.account??broker,instrument,label,kind,valueMinor,costMinor,
   patch.costKnown??true,patch.grade??'confirmed',patch.lockedUntil??null]);
 };
 for(let i=0;i<60;i++)await holding('Fund '+i,'mutual_fund',100000,90000);
 await holding('Small deposit','fd',50000,50000,{lockedUntil:shift(3)});
 live=await lists();
 let view=investments(live);
 same([view.rows.length,view.count,view.market,view.cost,view.change,view.stale],[50,60,6000000,5400000,600000,false],'every holding counts');
 same(live.investmentValue.value,view.market+50000,'the server value also holds the deposit');
 same(trustedWorkspaceTotals(live,day,access,commitments).portfolio.minor,6000000);
 same(['market','cost','change'].map(key=>investments(older(live))[key]),[null,null,null]);
 // A deposit outside the 50 listed holdings still has its row, principal and maturity.
 let kept=deposits(live,day,true);
 same([kept.rows.length,kept.principal,kept.available,kept.next],[3,2550000,0,shift(3)]);
 kept=deposits(older(live),day,true);
 same([kept.principal,kept.available,kept.next],[null,null,null]);
 // One unknown cost, an old price or a missing price outside the list changes the state of the total.
 await holding('Tiny fund','mutual_fund',1,0,{costKnown:false});
 await f.q("update invest_holdings set as_of=now()-interval '20 days' where user_id=$1 and label='Tiny fund'",[third]);
 view=investments(live=await lists());
 same([live.holdings.some(row=>row.label==='Tiny fund'),view.market,view.cost,view.change,view.stale],[false,6000001,null,null,true]);
 same(trustedWorkspaceTotals(live,day,access,commitments).portfolio.freshness,'stale');
 await f.q("update invest_holdings set grade='missing' where user_id=$1 and label='Tiny fund'",[third]);
 same(investments(await lists()).market,null);

 // A repayment counts from any month, and not again once the deposit holds the money.
 const repaid=async()=>Object.fromEntries((await lists()).totals.repaid.map(row=>[row.accountId,row.amountMinor]));
 const transfer=async(fromAccountId,toAccountId,amountMinor,valueOn)=>{const id=randomUUID();
  await full.command('money_entries','create_transfer',id,0,{fromAccountId,toAccountId,amountMinor,valueOn});return id;};
 same(await repaid(),{[term]:0,[monthly]:0},'nothing repaid yet');
 await transfer(term,home,2500000,shift(-70));
 live=await lists();
 same(live.entries.some(row=>row.kind==='transfer'),false,'the repayment is not listed');
 const row=()=>deposits(live,day,false).rows.find(item=>item.account.id===term);
 same([row().principal,row().available,deposits(live,day,false).principal],[2500000,2500000,0],'repaid principal is cash');
 same(deposits(older(live),day,false).available,null);
 await transfer(home,term,2500000,shift(-60));
 live=await lists();
 same([row().principal,row().available],[2500000,0],'a renewed deposit holds its principal again');
 const early=await transfer(term,home,400000,shift(-50));
 same((await repaid())[term],400000,'part of it repaid');
 await full.command('money_entries','reverse',early,1,{reason:'Entered twice'});
 same((await repaid())[term],0,'a reversed repayment does not count');
 await transfer(term,broker,400000,shift(-40));
 same((await repaid())[term],0,'money moved to an account that cannot be spent');
 for(const n of [-65,-35])await transfer(home,monthly,300000,shift(n));
 same((await repaid())[monthly],0,'instalments are not repayments');
 same((await as(other).snapshot()).totals.holds,[],'another owner sees none of it');

 for(const name of ['spending_totals','workspace_totals'])for(const role of ['anon','authenticated','service_role'])
  same(await f.value('select has_function_privilege($1,$2,$3) value',[role,'lemma_money.'+name+'(uuid)','execute']),false);
 console.log('PASS '+checks+' checks: deposit kinds, complete spending, holds, holdings and repayments, and balances counted once');
} finally {await f.db.close();}
