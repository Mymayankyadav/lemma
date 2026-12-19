import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try {
 // The general Reader fixture excludes filenames containing "_storage". Restore this exact Money RPC wrapper from the pinned migration.
 const sql=await readFile(new URL('../../../supabase/migrations/20261218006110_money_12_evaluation_storage.sql',import.meta.url),'utf8');
 const wrapper=sql.match(/create function public[.]money_evaluation_context[(][\s\S]+?grant execute on function public[.]money_evaluation_context[(][^;]+;/);
 assert(wrapper);await f.db.exec(wrapper[0]);
 const {owner}=await f.student('pantry');
 const cmd=async(resource,op,id,expectedVersion,patch)=>{
  const result=await f.as(owner,()=>f.value('select money_command($1) value',[{operationId:randomUUID(),schemaVersion:1,resource,operation:op,target:{id},expectedVersion,patch}]));
  assert.equal(result.status,'applied',JSON.stringify(result));return result;
 };
 const ingredient=randomUUID(),recipe=randomUUID();
 await cmd('supply_items','create',ingredient,0,{label:'Zucchini',area:'Pantry',unit:'pieces',quantity:'5',dailyRate:'1',reorderAt:'1'});
 await cmd('supply_items','observe',ingredient,1,{quantity:'5',kind:'level'});
 await cmd('money_decision_options','create',recipe,0,{kind:'cook',label:'Zucchini dish',amountMinor:0,minutes:15,ingredients:[{itemId:ingredient,quantity:'2',replacementMinor:1500}]});
 const option=()=>f.as(null,()=>f.value('select money_evaluation_context($1,$2) value',[owner,{kind:'meal',title:'Dinner',amountMinor:0,minutesAvailable:50,savedOptionIds:[recipe]}]),'service_role');
 const stock=()=>f.as(owner,()=>f.value('select money_snapshot() value'));
 let filler;
 for(let i=0;i<=50;i++){
  if(i) {filler=randomUUID();await cmd('supply_items','create',filler,0,{label:'Dry good '+String(i).padStart(2,'0'),area:'Pantry',unit:'pieces',reorderAt:'1'})}
  if([0,49,50].includes(i)){
   const analysis=(await option()).savedOptions[0],snapshot=await stock();
   assert.equal(analysis.stockProbability,1,'saved recipe requires two of five reported units with '+i+' other supplies');
   assert(snapshot.supplies.some(row=>row.id===ingredient),'ingredient detail remains resolvable');

  }
 }
 await cmd('supply_items','archive',filler,1,{});
 const restored=(await option()).savedOptions[0];assert.equal(restored.stockProbability,1);
 console.log('PASS referenced stock of five remains available for a recipe requiring two with 0, 49 or 50 unrelated pantry items');
}finally{await f.db.close()}
