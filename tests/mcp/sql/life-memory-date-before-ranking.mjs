import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openReaderDb } from './fixtures/reader.mjs'

const fixture = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try {
  const { owner } = await fixture.student('dated-memory')
  const category = randomUUID()
  await fixture.q(`insert into memory_categories(user_id,id,label,chat_readable)
    values ($1,$2,'Study notebook',true)`, [owner,category])
  const hasVector = await fixture.value("select to_regtype('extensions.vector') is not null value")
  if (process.env.REQUIRE_PGVECTOR === '1') {
    assert.equal(hasVector, true, 'the explicitly requested pgvector run installed the extension')
  }

  const target = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
  await fixture.q(`insert into memories(user_id,id,title,body,category_id,updated_at)
    values ($1,$2,'After class','The spectral argument proves the theorem.',$3,'2026-10-02T12:00Z')`,
    [owner,target,category])
  const range = { since: '2026-10-01T00:00Z', until: '2026-10-03T00:00Z' }
  const search = (query, bounds, vector = null) => fixture.value(
    "select lemma_life.mcp_search($1,$2::jsonb,'2026-12-10T12:00Z',$3::real[])->'value' value",
    [owner, { query, kinds: ['memory'], limit: 20, ...bounds }, vector])
  const handles = result => (result.matches ?? result.items).map(item => item.handle)

  for (const count of [0,59,60,119,120]) {
    await fixture.q('delete from memories where user_id=$1 and id<>$2', [owner,target])
    await fixture.q(`insert into memories(user_id,title,body,category_id,updated_at)
      select $1,'Spectral theorem '||x,'Course readings',$2,'2026-02-02T12:00Z'::timestamptz
      from generate_series(1,$3::integer) x`, [owner,category,count])
    assert.deepEqual(handles(await search('spectral argument',range)), ['memory:'+target],
      'literal date-filtered control')
    assert.deepEqual(handles(await search('spectral theorem',range)), ['memory:'+target],
      'nonadjacent lexical match after '+count+' out-of-range candidates')
  }
  console.log('PASS dated lexical memory search at 0, 59, 60, 119 and 120 out-of-range memories')

  if (hasVector) {
    const vector = Array(384).fill(0)
    vector[0] = 1
    const targetVector = [...vector]
    targetVector[0] = 0.8
    targetVector[1] = 0.6
    await fixture.q('update memories set embedding=$2::real[]::extensions.vector where user_id=$1', [owner,vector])
    await fixture.q('update memories set embedding=$2::real[]::extensions.vector where id=$1', [target,targetVector])
    const query = 'unrelated lexemes'
    assert.deepEqual(handles(await search(query,range,vector)), ['memory:'+target],
      'the only in-range semantic neighbor survives 120 closer out-of-range vectors')

    const second = 'ffffffff-ffff-4fff-8fff-fffffffffffe'
    await fixture.q(`insert into memories(user_id,id,title,body,category_id,updated_at,embedding)
      values ($1,$2,'Evening practice','Review the proof.',$3,'2026-10-02T12:00Z',$4::real[]::extensions.vector)`,
      [owner,second,category,targetVector])
    for (const [bounds, outside] of [[{ since: range.since },'2026-02-02T12:00Z'], [{ until: range.until },'2026-11-02T12:00Z']]) {
      await fixture.q('update memories set updated_at=$2 where user_id=$1 and id not in ($3,$4)',
        [owner,outside,target,second])
      const firstPage = await search(query,{ ...bounds, limit: 1 },vector)
      assert.deepEqual(handles(firstPage), ['memory:'+second])
      assert(firstPage.nextCursor)
      const lastPage = await search(query,{ ...bounds, limit: 1, cursor: firstPage.nextCursor },vector)
      assert.deepEqual(handles(lastPage), ['memory:'+target])
      assert.equal(lastPage.nextCursor, undefined)
    }
    console.log('PASS dated semantic searches and one-sided cursor pages with 120 closer out-of-range vectors')
  }
} finally {
  await fixture.db.close()
}
