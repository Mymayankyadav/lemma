// Exercise the production pure SQL functions independently of the full RPC/schema
// suite in bug2109-item-identities.mjs. Both scripts run in the normal SQL gate.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {fingerprint}=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
const cases=JSON.parse(await readFile(new URL('../../fixtures/bug2109-item-identities.json',import.meta.url),'utf8'));
const legacyCases=JSON.parse(await readFile(new URL('../../fixtures/bug1812-item-fingerprints.json',import.meta.url),'utf8'));
const migrationDir=new URL('../../../supabase/migrations/',import.meta.url);
const db=new PGlite();
const identity=async(fn,prompt)=>(await db.query(`select public.${fn}($1) fp`,[prompt])).rows[0].fp;
try{
 await db.exec('create role anon; create role authenticated; create role service_role');
 const previous=await readFile(new URL('20261218022530_bug1812_item_fingerprints.sql',migrationDir),'utf8');
 await db.exec(previous.slice(0,previous.indexOf('-- Preserve the N246 RPC')));
 const current=await readFile(new URL('20261223210901_bug2109_item_identities.sql',migrationDir),'utf8');
 // This prefix contains the exact deployed old-key, word and canonical helpers,
 // including their ACLs. The following index/RPC need the full schema suite.
 await db.exec(current.slice(0,current.indexOf('create index items_bug2109_identity_lookup')));
 const reproduced=new Set();
 for(const {note,name,groups} of cases){
  const oldKeys=[],newKeys=[];
  for(const group of groups){
   const oldGroup=[],newGroup=[];
   for(const prompt of group){
    oldGroup.push(await identity('bug2109_previous_item_identity',prompt));
    newGroup.push(await identity('bug2109_item_identity',prompt));
   }
   if(new Set(oldGroup).size!==1) reproduced.add(note);
   assert.equal(new Set(newGroup).size,1,name+' canonicalizes equivalent spellings');
   oldKeys.push(oldGroup[0]);newKeys.push(newGroup[0]);
  }
  if(new Set(oldKeys).size!==groups.length) reproduced.add(note);
  assert.equal(new Set(newKeys).size,groups.length,name+' keeps different questions distinct');
 }
 assert.deepEqual([...reproduced].sort(),[1,2,3,4,5,6],'all six notes reproduce in the previous production SQL function');
 const prompts=new Set([...legacyCases,...cases].flatMap(test=>test.groups.flat()));
 for(const prompt of prompts){
  assert.equal(await identity('bug2109_item_identity',prompt),await fingerprint(prompt),'SQL/TypeScript parity: '+prompt);
 }
 console.log(`PASS BUG2109 canonicalizer: all six notes reproduced before the fix; ${cases.length} corrected cases; ${prompts.size} SQL/TypeScript identities agree`);
}finally{await db.close();}
