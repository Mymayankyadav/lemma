// bug #1231: the static command manifest mirrors public.lemma_command_resources resource-for-resource
// (operations and fields), so N94 and readers cannot rely on a stale list.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {readerResources} from './fixtures/reader.mjs';
const {registeredResources}=await tsImport('../../../supabase/functions/mcp/tools/registry.ts',import.meta.url);
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async(sql,values=[])=>(await db.query(sql,values)).rows;
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema auth;create schema extensions;
   create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql as $auth$
    select nullif(current_setting('test.uid',true),'')::uuid $auth$;
   create function extensions.gen_random_bytes(n int) returns bytea language sql as
     $bytes$select decode(repeat('00',n),'hex')$bytes$;
   grant usage on schema auth to authenticated;
   grant execute on function auth.uid() to authenticated;`);
 await db.exec(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const migrations=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&!x.includes('_storage')).sort();
 for(const migration of migrations)await db.exec(await readFile(new URL(migration,dir),'utf8'));
 // Compare the public capability manifest and the reader's app-only contract
 // together. Every migrated registry row must match one of the two inventories.
 const manifest=JSON.parse(await readFile(new URL('../../../docs/v6/capability-registry/lemma_command_resources.json',import.meta.url),'utf8'));
 const reader=Object.entries(readerResources).map(([resource,schema])=>({resource,schema,command_fn:'reader_command',mcp_ok:false}));
 const live=await q(`select resource,command_fn,mcp_ok,"schema",
  to_regclass(format('public.%I',resource)) is not null as has_relation
  from public.lemma_command_resources order by resource`);
 const norm=r=>({resource:r.resource,command_fn:r.command_fn,mcp_ok:r.mcp_ok,
  operations:[...r.schema.operations].sort(),fields:[...r.schema.fields].sort()});
 assert.deepEqual([...manifest.resources,...reader].map(norm).sort((a,b)=>a.resource<b.resource?-1:1),live.map(norm),
  'the MCP and app-only reader manifests must mirror public.lemma_command_resources');

 // BUG1793: compare the production discovery modes with the migrated relations.
 const enabled=live.filter(row=>row.mcp_ok);
 const query={
  select:()=>query,
  eq:()=>query,
  order:()=>query,
  limit:async()=>({data:enabled,error:null}),
 };
 const {resources}=JSON.parse(await registeredResources({userId:'fixture-owner',db:{from:()=>query}}));
 const routedOutsideGeneric=resources.filter(row=>['command-only','get-only'].includes(row.readMode));
 assert.deepEqual(routedOutsideGeneric.map(row=>row.resource),enabled.filter(row=>!row.has_relation).map(row=>row.resource),
  'MCP discovery must classify every registered resource without a public relation');
 console.log('PASS bug #1231 static command manifest mirrors the database registry');
 console.log('PASS BUG1793 register read modes match migrated relations');
}finally{await db.close();}
