import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {marked} from 'marked';
import {tsImport} from 'tsx/esm/api';
import {markdownSections} from '../../../supabase/functions/reader-import/markdown.ts';
import {openReaderDb} from './fixtures/reader.mjs';
const {buildMarkdown} = await tsImport('../../../src/reader/doc/markdown.ts',import.meta.url);
const {DocumentBuilder} = await tsImport('../../../src/reader/doc/document.ts',import.meta.url);
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const {owner,project} = await f.student('reference-budget');
  await f.q("update settings set flags='{" + '"researchRuns":true' + "}' where user_id=$1",[owner]);
  const title = 'a'.repeat(4000), url = 'https://example.org/p';
  const markdown = ['[paper]: '+url+' "'+title+'"','',...Array.from({length:200},(_,i)=>'# Topic '+(i+1)+'\n\nSee [paper].\n')].join('\n');
  assert(Buffer.byteLength(markdown)<10000);
  const operation = randomUUID(), sections = await markdownSections(markdown,'References',operation);
  assert.equal(sections.length,201);
  assert(Buffer.byteLength(JSON.stringify(sections))>786432,'fixture exceeds the former aggregate JSON budget');
  const write = (body,parts,id=randomUUID()) => f.as(null,()=>f.value(
    'select public.life_research_import_markdown($1,$2,$3,$4,$5,$6) value',
    [owner,project,'References',body,JSON.stringify(parts),id]),'service_role');
  const receipt = await write(markdown,sections,operation);
  const saved = await f.q('select body from reader_sections where source_id=$1 and active order by ord',[receipt.source_id]);
  let links = 0;
  for(const {body} of saved) {
    assert(body.length<=60000);
    if(!body.includes('See [paper]'))continue;
    assert.deepEqual(marked.lexer(body).links.paper,{href:url,title});
    const builder=new DocumentBuilder('markdown');buildMarkdown(body,builder);
    function visit(value) {if(!value||typeof value!=='object')return;if(value.type==='link'){assert.equal(value.href,url);links++;}Object.values(value).forEach(visit);}
    visit(builder.finish().sections);
  }
  assert.equal(links,200,'every persisted section retains its canonical target and definition title');
  const inflated=sections.map(section=>({...section,body:'x'.repeat(59000)}));
  await assert.rejects(write('short',inflated),/Invalid Markdown outline/,'tiny inputs cannot supply arbitrary expanded bodies');
  const metadata=sections.map(section=>({...section,title:'x'.repeat(5000)}));
  await assert.rejects(write(markdown,metadata),/Invalid Markdown outline/,'repeated body allowance cannot expand the metadata budget');
  await assert.rejects(write('x'.repeat(262145),sections),/Invalid Markdown (?:import|document)/,'the source byte bound is unchanged');
  assert.equal(await f.value("select count(*)::int value from sources where user_id=$1 and title='References'",[owner]),1);
  console.log('PASS repeated titled references persist within bounded source, metadata and section limits');
} finally {await f.db.close();}
