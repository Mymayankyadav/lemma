import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tsImport} from 'tsx/esm/api';
import {openReaderDb} from './fixtures/reader.mjs';
const {readerImport} = await tsImport('../../../supabase/functions/reader-import/handler.ts', import.meta.url);
const {markdownSections} = await tsImport('../../../supabase/functions/reader-import/markdown.ts', import.meta.url);
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector: true});
try {
  const {owner, project} = await f.student('legacy-replay');
  await f.q("update settings set flags='{" + '"researchRuns":true' + "}' where user_id=$1", [owner]);
  const operationId = randomUUID(), markdown = '$$\n' + 'x + '.repeat(15100) + '\n$$';
  const row = (await markdownSections('Legacy body', 'Legacy'))[0];
  const oldSections = [{...row, body: markdown.slice(0,30000)}, {...row, id: randomUUID(), ord: 1, body: markdown.slice(30000)}];
  const service = fn => f.as(null, fn, 'service_role');
  // The old deployed writer accepted and receipted these section bodies.
  const old = await service(() => f.value('select public.life_research_import_markdown($1,$2,$3,$4,$5,$6) value',
    [owner,project,'Legacy',markdown,JSON.stringify(oldSections),operationId]));
  await f.q(`insert into command_receipts(user_id,operation_id,resource,result)
    select $1,gen_random_uuid(),'reader_import_quota',jsonb_build_object('slot',i) from generate_series(0,19) i`, [owner]);
  const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const token = b64({alg:'HS256'}) + '.' + b64({sub:owner,role:'authenticated'}) + '.local';
  let writes = 0, lookups = 0;
  const rpc = (user,path,document,sections) => service(() => f.value(
    'select public.life_research_import_markdown_with_quota($1,$2,$3,$4,$5,$6) value',
    [user,path,document.title,document.markdown,sections,document.operationId]));
  const serve = readerImport({verifyUser: async () => ({id:owner}), pathExists: async (_token,user,path) => user===owner && path===project,
    markdownEnabled: async () => true, reserve: async () => {throw Error('Unexpected separate quota');},
    save: async () => {throw Error('Unexpected arXiv save');},
    async findMarkdownReceipt(_token,user,path,document) {lookups++; return (await rpc(user,path,document,null)).source_id ?? null;},
    async saveMarkdown(_token,user,path,document) {writes++; return (await rpc(user,path,document,JSON.stringify(document.sections))).source_id ?? null;},
  });
  const post = patch => serve(new Request('https://example.invalid/reader-import', {method:'POST',
    headers:{Authorization:'Bearer '+token}, body:JSON.stringify({title:'Legacy',pathId:project,markdown,operationId,...patch})}));
  const replay = await post({});
  assert.equal(replay.status,201,'a completed legacy receipt survives stricter Markdown parsing');
  assert.deepEqual(await replay.json(),{sourceId:old.source_id});
  assert.equal(writes,0,'receipt recovery cannot re-enter the source writer');
  assert.equal((await post({operationId:randomUUID()})).status,400,'new unsupported input retains its parser error');
  assert.equal((await post({markdown:markdown.replace('x + ','y + ')})).status,400,'a changed payload cannot recover the old receipt');
  const before = lookups;
  assert.equal((await post({operationId:undefined})).status,400,'a new operation cannot recover an old receipt');
  for (const invalid of ['', ' \n', 'before\0after', 'x'.repeat(262145)]) assert.equal((await post({markdown:invalid})).status,400);
  assert.equal(lookups,before,'fundamentally invalid documents never query the legacy writer');
  for(const role of ['anon','authenticated']) assert.equal(await f.value(
    "select has_function_privilege($1,'public.life_research_import_markdown_with_quota(uuid,uuid,text,text,jsonb,uuid)','EXECUTE') value",[role]),false);
  assert.equal(await f.value("select has_function_privilege('service_role','public.life_research_import_markdown_with_quota(uuid,uuid,text,text,jsonb,uuid)','EXECUTE') value"),true);
  assert.equal(writes,0);
  assert.equal(await f.value("select count(*)::int value from command_receipts where user_id=$1 and resource='reader_import_quota'",[owner]),20);
  assert.equal(await f.value("select count(*)::int value from sources where user_id=$1 and title='Legacy'",[owner]),1);
  console.log('PASS legacy exact receipt recovery, fresh/changed rejection, no writes or quota charge');
} finally {await f.db.close();}
