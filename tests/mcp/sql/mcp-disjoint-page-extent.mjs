import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';

import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {savePages} = await import('../../../supabase/functions/mcp/tools/transcribe.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const {owner,project,book}=await f.student('transcript');
  await f.q("update public.sources set filename='',short='lectures',has_text=true,page_count=1 where id=$1",[book]);
  const tables={
    projects:[{id:project,slug:'transcript',title:'Transcript',status:'active'}],
    settings:[{connector_last_client:'claude'}],
    sources:[{id:book,project_id:project,short:'lectures',filename:'',has_text:true,page_count:1}],
  };
  const prepare=async page=>{
    const c={...fakeContext(tables,[],{project:true}),batch:[]};
    await savePages(c,{project:'transcript',source:'lectures',pages:[{page,text:'Lecture '+page}]});
    for(const command of c.batch)if(command.values?.user_id)command.values.user_id=owner;
    return c.batch;
  };
  const high=await prepare(20),low=await prepare(10);
  for(const batch of [high,low]) {
    await f.as(null,()=>f.value("select public.mcp_commit($1,'save_pages','claude','Transcript',$2::jsonb) as value",[owner,JSON.stringify(batch)]),'service_role');
  }
  const result=await f.value(`select jsonb_build_object('count',s.page_count,'pages',
    (select jsonb_agg(p.page order by p.page) from public.source_pages p where p.source_id=s.id)) as value
    from public.sources s where s.id=$1`,[book]);
  assert.deepEqual(result,{count:20,pages:[10,20]},'committing a lower disjoint page cannot shrink the extent');
  console.log('PASS both independent page writes committed and source extent remained 20');
} finally {await f.db.close();}
