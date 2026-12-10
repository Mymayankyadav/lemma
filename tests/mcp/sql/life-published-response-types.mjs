import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import Ajv2020 from 'ajv/dist/2020.js'
import { openReaderDb } from './fixtures/reader.mjs'

const databaseUrl = process.env.NOTIF_TEST_DATABASE_URL ?? process.env.AUDIT_DATABASE_URL
if (databaseUrl) assert(['127.0.0.1', 'localhost'].includes(new URL(databaseUrl).hostname))
const root = new URL('../../../contracts/',import.meta.url)
const read = async file => JSON.parse(await readFile(new URL(file,root),'utf8'))
const ajv = new Ajv2020({ strict: false, validateFormats: false })
const manifest = await read('manifest.json')
const entries = [manifest, ...manifest.extensions].flatMap(revision => revision.schemas)
for (const entry of entries) ajv.addSchema(await read(entry.schema))

const fixture = await openReaderDb(databaseUrl)
try {
  const { owner } = await fixture.student('life-result-contract')
  const category = await fixture.value(`insert into memory_categories(user_id,label,chat_readable)
    values ($1,'Synthetic shared study',true) returning id value`, [owner])
  const memory = await fixture.value(`insert into memories(user_id,category_id,title,body)
    values ($1,$2,'Synthetic study memory','Practice linear algebra every morning.') returning id value`,
    [owner,category])
  const currentGet = await fixture.value("select lemma_life.mcp_get($1,$2,now())->'value' value",
    [owner,{ handle: 'memory:'+memory, part: 'body' }])
  assert(currentGet?.item?.body)

  const actor = { user_id: owner, id: randomUUID() }
  const context = await fixture.value(`select lemma_life.mcp_life_context_value(
    jsonb_populate_record(null::public.life_clients,$1::jsonb),$2,$3,now()) value`,
    [JSON.stringify(actor),randomUUID(),'{}'])
  const currentContext = context?.value ?? context
  assert(currentContext.sections)

  for (const [name, payload] of [['life-get',currentGet], ['life-context',currentContext]]) {
    const entry = entries.filter(e => e.result && e.schema.endsWith('/'+name+'.schema.json')).at(-1)
    const schema = await read(entry.schema)
    const fixtures = await read(entry.fixtures)
    const validate = ajv.getSchema(schema.$id+entry.result)
    assert.equal(validate(payload),true, name+' native response disagrees with published result '+JSON.stringify(validate.errors))
    for (const sample of fixtures.validResults) assert(validate(sample))
    for (const sample of fixtures.invalidResults) assert(!validate(sample))
  }
  console.log('PASS native shared-memory body and owner context against their published result schemas')
} finally {
  await fixture.db.close()
}
