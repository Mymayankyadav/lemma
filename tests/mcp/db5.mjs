// DB-5 transcription provenance acceptance against isolated PostgreSQL.
// Never connect to the owner's Supabase project.
import assert from 'node:assert/strict';
import {oauthProviderSchemaSql} from '../fixtures/oauth-consent/provider-schema.mjs';
import {readFile,readdir} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {tsImport} from 'tsx/esm/api';

// The Edge Function imports Deno npm: modules. Stub only the unused client
// factory so Node can run the production handler with the fixture DB below.
const depsPath=new URL('../../supabase/functions/mcp/deps.ts',import.meta.url).pathname;
const hook=registerHooks({load(url,context,nextLoad){
 if(url.startsWith('file:')&&new URL(url).pathname===depsPath)
  return {format:'module',shortCircuit:true,source:'export function createClient(){ throw Error("Unexpected client creation"); }'};
 return nextLoad(url,context);
}});
const [{savePages},{commitBatch}]=await (async()=>{
 try{
  return await Promise.all([
   tsImport('../../supabase/functions/mcp/tools/transcribe.ts',import.meta.url),
   tsImport('../../supabase/functions/mcp/db.ts',import.meta.url),
  ]);
 }finally{hook.deregister()}
})();

const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite();
const owner='11111111-1111-1111-1111-111111111111';
const other='99999999-9999-9999-9999-999999999999';
const subject='22222222-2222-2222-2222-222222222222';
const project='33333333-3333-3333-3333-333333333333';
const q=async(sql,params=[])=>(await db.query(sql,params)).rows;
const last=async()=>Number((await q('select max(no) n from public.actions'))[0].n);
const undo=async(no)=>(await q('select public.undo_action($1,$2,false) result',[owner,no]))[0].result;

async function checkTranscriptionCorrections(){
 await q('insert into public.settings(user_id) values($1) on conflict do nothing',[owner]);
 const [scan]=await q(`insert into public.sources(user_id,project_id,title,short,filename,status,page_count)
  values($1,$2,'Printed labels','labels','labels.pdf','ready',5) returning *`,[owner,project]);
 const readPage=async(page)=>(await q('select body,label,confidence from public.source_pages where source_id=$1 and page=$2',
  [scan.id,page]))[0];
 const save=async(pages,replace=false)=>{
  const reads={
   projects:await q('select * from public.projects where id=$1',[project]),
   sources:[scan],
   settings:await q('select user_id,connector_last_client from public.settings where user_id=$1',[owner]),
   source_pages:await q('select * from public.source_pages where source_id=$1',[scan.id]),
  };
  const ctx={userId:owner,batch:[],db:{
   from(table){
    let rows=reads[table];
    assert.ok(rows,'Unexpected fixture read: '+table);
    const query={
     select:()=>query,order:()=>query,
     eq(column,value){rows=rows.filter(row=>row[column]===value);return query},
     neq(column,value){rows=rows.filter(row=>row[column]!==value);return query},
     in(column,values){rows=rows.filter(row=>values.includes(row[column]));return query},
     range:(from,to)=>({data:rows.slice(from,to+1),error:null}),
     limit:count=>({data:rows.slice(0,count),error:null}),
     maybeSingle:()=>({data:rows[0]??null,error:null}),
    };
    return query;
   },
   async rpc(name,args){
    assert.equal(name,'mcp_commit');
    await db.exec('set role service_role');
    try{
     const [{result}]=await q('select public.mcp_commit($1,$2,$3,$4,$5) result',
      [args.p_user,args.p_tool,args.p_source,args.p_summary,JSON.stringify(args.p_commands)]);
     return {data:result,error:null};
    }finally{await db.exec('reset role')}
   },
  }};
  const args={project:'analysis',source:scan.short,client:'chatgpt',pages,replace};
  const summary=await savePages(ctx,args);
  await commitBatch(ctx,'save_pages',args,summary);
 };

 await save([{page:3,text:'Original text',label:'xiv',confidence:'check'}]);
 await save([{page:3,text:'Corrected text'}],true);
 assert.deepEqual(await readPage(3),{body:'Corrected text',label:'xiv',confidence:'check'});
 await save([{page:3,text:'Label corrected',label:'xv'}],true);
 assert.deepEqual(await readPage(3),{body:'Label corrected',label:'xv',confidence:'check'});
 await save([{page:3,text:'Checked text',confidence:'high'}],true);
 assert.deepEqual(await readPage(3),{body:'Checked text',label:'xv',confidence:'high'});
 await save([{page:3,text:'Ignored text',label:'1',confidence:'check'}, {page:4,text:'New page'}]);
 assert.deepEqual(await readPage(3),{body:'Checked text',label:'xv',confidence:'high'});
 assert.deepEqual(await readPage(4),{body:'New page',label:'4',confidence:'high'});
 await q('insert into public.source_pages(user_id,source_id,page,body) values($1,$2,5,$3)',
  [owner,scan.id,'Extracted text']);
 await save([{page:5,text:'Corrected extraction'}],true);
 assert.deepEqual(await readPage(5),{body:'Corrected extraction',label:null,confidence:null});
}

try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema extensions;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
 await db.exec(oauthProviderSchemaSql);
 const dir=new URL('../../supabase/migrations/',import.meta.url);
 for(const file of (await readdir(dir)).filter(x=>x.endsWith('.sql')&&!x.includes('_storage')).sort())
   await db.exec(await readFile(new URL(file,dir),'utf8'));
 await db.exec(`select set_config('test.uid','${owner}',false);
 insert into auth.users(id) values ('${owner}'),('${other}');
 insert into public.subjects(id,user_id,name,glyph,hue)
 values ('${subject}','${owner}','Analysis','A','amber');
 insert into public.projects(id,user_id,subject_id,slug,title,goal)
 values ('${project}','${owner}','${subject}','analysis','Analysis','Study');`);
 const scan=(await q(`insert into public.sources(user_id,project_id,title,short,kind,status,has_text,page_count)
 values ($1,$2,'Scanned lecture','scan','notes','ready',false,40) returning id,origin`,[owner,project]))[0];
 assert.equal(scan.origin,'user','existing uploads must default to user');
 await q('insert into public.source_pages(user_id,source_id,page,label,body) values($1,$2,1,\'1\',\'\')',[owner,scan.id]);
 const initial=(await q('select transcribed_by,transcribed_at,confidence,body from public.source_pages where source_id=$1',[scan.id]))[0];
 assert.deepEqual(initial,{transcribed_by:null,transcribed_at:null,confidence:null,body:''});
 console.log('PASS DB-5 defaults preserve existing uploads and extracted pages');

 await db.exec('begin');
 await q(`select set_config('lemma.source','claude',true),set_config('lemma.tool','save_pages',true),set_config('lemma.summary','Transcribe scan page 1',true)`);
 await q(`update public.source_pages set body=$1,transcribed_by='claude',
 transcribed_at=now(),confidence='check' where source_id=$2 and page=1`,
 ['The integral of $x^2$ is $x^3/3$. [illegible]',scan.id]);
 await q('update public.sources set has_text=true where id=$1',[scan.id]);
 await db.exec('commit');
 const action=await last();
 assert.equal((await q(`select source,tool from public.actions where no=${action}`))[0].tool,'save_pages');
 assert.equal((await q(`select count(*)::int n from public.action_changes where action_no=${action}`))[0].n,2);
 assert.equal((await q('select count(*)::int n from public.source_pages where source_id=$1 and tsv @@ plainto_tsquery(\'english\',\'integral\')',[scan.id]))[0].n,1);
 assert.equal((await q('select confidence from public.source_pages where source_id=$1',[scan.id]))[0].confidence,'check');
 const undone=await undo(action);
 assert.equal((await q('select body from public.source_pages where source_id=$1',[scan.id]))[0].body,'');
 assert.equal((await q('select has_text from public.sources where id=$1',[scan.id]))[0].has_text,false);
 assert.equal((await q('select transcribed_by from public.source_pages where source_id=$1',[scan.id]))[0].transcribed_by,null);
 await undo(undone.as);
 assert.equal((await q('select transcribed_by from public.source_pages where source_id=$1',[scan.id]))[0].transcribed_by,'claude');
 assert.equal((await q('select has_text from public.sources where id=$1',[scan.id]))[0].has_text,true);
 console.log('PASS DB-5 transcribed scan searchable, action grouped, undo and redo');

 await db.exec('begin');
 await q(`select set_config('lemma.source','chatgpt',true),set_config('lemma.tool','save_pages',true),set_config('lemma.summary','New text-only source',true)`);
 const fresh=(await q(`insert into public.sources(user_id,project_id,title,short,kind,status,has_text,page_count,origin)
 values($1,$2,'Handwritten proofs','proofs','notes','ready',true,2,'chatgpt') returning id`,[owner,project]))[0].id;
 await q(`insert into public.source_pages(user_id,source_id,page,label,body,transcribed_by,transcribed_at,confidence)
 values($1,$2,1,'i','A group is a set with an operation.','chatgpt',now(),'high'),
 ($1,$2,2,'ii','[illegible]','chatgpt',now(),'check')`,[owner,fresh]);
 await db.exec('commit');
 const createAction=await last();
 assert.equal((await q('select count(*)::int n from public.source_pages where source_id=$1',[fresh]))[0].n,2);
 await undo(createAction);
 assert.equal((await q('select count(*)::int n from public.sources where id=$1',[fresh]))[0].n,0);
 assert.equal((await q('select count(*)::int n from public.source_pages where source_id=$1',[fresh]))[0].n,0);
 console.log('PASS DB-5 text-only source and pages undone as one action');

 await assert.rejects(q(`update public.sources set origin='untrusted' where id=$1`,[scan.id]),/check constraint/);
 await assert.rejects(q(`update public.source_pages set confidence='maybe' where source_id=$1`,[scan.id]),/check constraint/);
 await assert.rejects(q(`update public.source_pages set transcribed_by='stranger' where source_id=$1`,[scan.id]),/check constraint/);
 await q('update public.source_pages set confidence=null where source_id=$1',[scan.id]);
 assert.equal((await q('select confidence from public.source_pages where source_id=$1',[scan.id]))[0].confidence,null);
 console.log('PASS DB-5 provenance constraints and checked-page state');

 // FIX #475: 100 sources with a 3,000-page transcription must return just
 // 100 summary rows, not 300,000 page records. All counts are server-side.
 const heavy=(await q(`insert into public.sources(user_id,project_id,title,short,kind,status,has_text,page_count)
 values($1,$2,'Large scanned book','heavy','book','ready',true,3000) returning id`,[owner,project]))[0].id;
 await q(`insert into public.sources(user_id,project_id,title,short,kind,status,has_text,page_count)
 select $1,$2,'Empty scan '||n,'empty-'||n,'notes','ready',false,3000
 from generate_series(1,99) n`,[owner,project]);
 await q(`insert into public.source_pages(user_id,source_id,page,body,transcribed_by,transcribed_at,confidence)
 select $1,$2,n,'Transcribed page '||n,'chatgpt',now(),
        case when n % 10 = 0 then 'check' else 'high' end
 from generate_series(1,3000) n`,[owner,heavy]);
 await db.exec('set role authenticated');
 const stats=await q('select * from public.source_transcription_stats($1)',[project]);
 assert.equal(stats.length,101,'one summary per source (scan + 100 stress sources)');
 assert.deepEqual(stats.find(s=>s.source_id===heavy),
  {source_id:heavy,transcribed:3000,needs_check:300});
 assert.equal(stats.filter(s=>s.transcribed===0&&s.needs_check===0).length,99);
 assert.deepEqual(stats.find(s=>s.source_id===scan.id),
  {source_id:scan.id,transcribed:1,needs_check:0});
 await db.exec('reset role');
 console.log('PASS FIX #475 100-source / 3,000-page aggregate, including zero counts');



 await db.exec(`select set_config('test.uid','${other}',false);set role authenticated`);
 assert.equal((await q('select count(*)::int n from public.sources'))[0].n,0);
 assert.equal((await q('select count(*)::int n from public.source_pages'))[0].n,0);
 assert.deepEqual(await q('select * from public.source_transcription_stats($1)',[project]),[],
  'other users must never see owner transcription counters');
 assert.equal((await q('update public.source_pages set body=\'foreign\' where source_id=$1 returning page',[scan.id])).length,0);
 await db.exec('reset role');
 console.log('PASS DB-5 owner RLS preserved');

 await q("select set_config('test.uid',$1,false)",[owner]);
 await checkTranscriptionCorrections();
 console.log('PASS BUG1813 transcription corrections preserve omitted page metadata');
}finally{await db.close();}
