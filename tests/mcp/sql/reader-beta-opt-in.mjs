import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openReaderDb, readerCommand, section } from './fixtures/reader.mjs';

const fixture = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, { connector: true });
try {
  const alice = await fixture.student('reader-opt-in');
  const other = await fixture.student('reader-opt-in-other');
  const settings = { anotherFlag: true };
  await fixture.q('update public.settings set flags=$1 where user_id=$2', [settings, alice.owner]);
  const book = alice.book;
  await fixture.call(alice.owner, readerCommand('reader_sections', 'replace', book, 0, {}, { sections: [section()] }));
  const start = { operation: 'start', sourceId: book, operationId: randomUUID() };
  const startSharing = () => fixture.as(alice.owner, () => fixture.value('select public.reader_handoff_command($1) as value', [start]));
  await assert.rejects(startSharing(), { code: '42501' });
  const enable = (owner, requested) => fixture.as(owner, () => fixture.value(
    'update public.settings set flags=$1 where user_id=$2 and flags=$3 returning flags as value',
    [{ ...settings, reader: true }, requested, settings]));
  assert.equal(await enable(other.owner, alice.owner), undefined);
  assert.deepEqual(await enable(alice.owner, alice.owner), { anotherFlag: true, reader: true });
  const handoff = await startSharing();
  assert.equal(handoff.state, 'waiting');
  assert.equal(handoff.sourceId, book);
  console.log('PASS the signed-in owner can explicitly opt in to Reader access and start sharing without changing other flags');
} finally {
  await fixture.db.close();
}
