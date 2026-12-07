// OS-L35. Measure the limit using the same expression as reader_figures_spec_check.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { tsImport } from 'tsx/esm/api';
import { openReaderDb, quote, readerCommand, readerVersion, section } from './fixtures/reader.mjs';

const { prepareReaderFigure } = await tsImport('../../../supabase/functions/_shared/reader-figure.generated.ts', import.meta.url);
const { readerJsonbByteLength } = await tsImport('../../../supabase/functions/mcp/reader-figure.ts', import.meta.url);
const { readerConnector } = await tsImport('../../../supabase/functions/mcp/reader-connector.ts', import.meta.url);
const limit = 65536;
const vertices = count => Array.from({ length: count }, (_, i) => ({
  kind: 'xy', x: String(i % 2).padEnd(496, ' '), y: String(+(i % 3 === 2)),
}));
const compactFit = {
  version: 1, title: 'Polygon example', description: 'Two polygons in a common plot.',
  view_box: { x_min: '-2', x_max: '2', y_min: '-2', y_max: '2' },
  elements: [
    { kind: 'polygon', id: 'first', vertices: vertices(100) },
    { kind: 'polygon', id: 'second', vertices: vertices(24) },
  ],
};
const db = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, { connector: true });

try {
  const storedBytes = spec => db.value('select octet_length($1::jsonb::text) as value', [JSON.stringify(spec)]);
  assert.equal(Buffer.byteLength(JSON.stringify(compactFit)), 65353);
  assert.equal(await storedBytes(compactFit), 66122);

  const seed = {
    ...compactFit,
    description: 'Two polygons.\nThe label "Café 🧮" includes \\, a tab\t and an escape\u0001.',
    elements: [compactFit.elements[0], { ...compactFit.elements[1], vertices: vertices(22) }],
  };
  const exactLimit = { ...seed, description: seed.description + 'x'.repeat(limit - await storedBytes(seed)) };
  const overLimit = { ...exactLimit, description: exactLimit.description + 'x' };
  assert.equal(await storedBytes(exactLimit), limit);
  assert.equal(await storedBytes(overLimit), limit + 1);
  for (const spec of [compactFit, exactLimit, overLimit]) {
    assert.equal(prepareReaderFigure(spec).ok, true, 'the shared renderer accepts the fixture');
  }

  const { owner, book } = await db.student('figure-boundary');
  const s = section();
  await db.call(owner, readerCommand('reader_sections', 'replace', book, 0, {}, { sections: [s] }));
  await db.q("update public.settings set flags=jsonb_build_object('reader',true) where user_id=$1", [owner]);
  const secret = await db.value('select connector_secret as value from public.settings where user_id=$1', [owner]);
  const hash = createHash('sha256').update(secret).digest('hex');
  let rpcCalls = 0;
  const bridge = {
    from() {
      throw Error('Use the owner-bound reader RPC');
    },
    async rpc(name, args) {
      rpcCalls++;
      assert.equal(args.p_owner, owner);
      assert.equal(args.p_connector_hash, hash);
      const command = JSON.stringify(args.p_command);
      const calls = {
        reader_connector_write: ['select public.reader_connector_write($1,$2,$3,$4,$5::jsonb) as value',
          [owner, args.p_source, hash, args.p_code, command]],
        reader_connector_command: ['select public.reader_connector_command($1,$2,$3,$4::jsonb) as value',
          [owner, hash, args.p_code, command]],
      };
      assert.ok(Object.hasOwn(calls, name), 'Unexpected reader RPC ' + name);
      const [sql, params] = calls[name];
      try {
        return { data: await db.as('', () => db.value(sql, params), 'service_role'), error: null };
      } catch (error) {
        return { data: null, error: { message: error.message, code: error.code } };
      }
    },
  };
  const connector = readerConnector({ userId: owner, db: bridge }, secret);
  const writeFigure = (operation, expectedVersion, patch, id) => connector.write({
    command: { schemaVersion: 1, operationId: randomUUID(), resource: 'reader_figures', operation,
      expectedVersion, patch: { source_id: book, ...patch }, ...(id ? { target: { id } } : {}) },
  });
  const create = spec => writeFigure('create', 0, { section_id: s.id, anchor: quote, spec });
  const readFigures = () => db.as(owner, () => db.q(`select id, version, spec, octet_length(spec::text) as bytes
    from public.reader_figures where source_id=$1`, [book]));
  const assertRefusedBeforeRpc = async (write, field) => {
    const before = rpcCalls;
    for (const rejected of [overLimit, compactFit]) {
      await assert.rejects(() => write(rejected), {
        message: field + ' $: The figure exceeds the 65536-byte JSONB storage limit.',
      });
      assert.equal(rpcCalls, before, 'reject the figure before calling the database');
    }
  };

  await assertRefusedBeforeRpc(create, 'spec');
  assert.deepEqual(await readFigures(), []);
  const saved = await create(exactLimit);
  const version = readerVersion(saved);
  const figureId = saved.changed[0].id;
  const originalRow = { id: figureId, version, spec: exactLimit, bytes: limit };
  assert.deepEqual(await readFigures(), [originalRow]);

  const update = spec => writeFigure('update', version, { spec }, figureId);
  await assertRefusedBeforeRpc(update, 'spec');
  assert.deepEqual(await readFigures(), [originalRow]);
  const revisedLimit = { ...exactLimit, title: 'Polygon revised' };
  const revisedVersion = readerVersion(await update(revisedLimit));
  assert.ok(revisedVersion > version);
  const revisedRow = { id: figureId, version: revisedVersion, spec: revisedLimit, bytes: limit };
  assert.deepEqual(await readFigures(), [revisedRow]);

  await assert.rejects(db.q('update public.reader_figures set spec=$1::jsonb where user_id=$2 and id=$3',
    [JSON.stringify(overLimit), owner, figureId]), { code: '23514', message: /reader_figures_spec_check/ });
  assert.deepEqual(await readFigures(), [revisedRow]);

  const grant = await db.as(owner, () => db.value('select public.reader_handoff_command($1::jsonb) as value', [
    JSON.stringify({ operation: 'start', sourceId: book, operationId: randomUUID() }),
  ]));
  const ask = await db.call(owner, readerCommand('reader_turns', 'ask', book, 0, {}, {
    section_id: s.id, layer: 'original', anchor: quote, question: 'Which polygon traces the longer path?',
  }));
  const next = JSON.parse(await connector.next(grant.code, undefined, AbortSignal.timeout(5000)));
  assert.equal(next.event.id, ask.changed[0].id);
  const writeTurn = (operation, expectedVersion, patch = {}) => connector.write({
    command: { schemaVersion: 1, operationId: randomUUID(), resource: 'reader_turns', operation,
      expectedVersion, target: { id: next.event.id }, patch: { handoff: grant.code, ...patch } },
  });
  const claimed = await writeTurn('claim', next.event.version);
  assert.equal(claimed.status, 'claimed');

  const answer = 'The two paths illustrate the comparison.';
  const refs = [{ kind: 'section', section_id: s.id }];
  const reply = spec => writeTurn('reply', claimed.version, {
    claimId: claimed.claimId, generation: claimed.generation, answer, refs, figure: spec,
  });
  const readTurn = () => db.as(owner, () => db.q(`select state, version, answer, answer_refs, figure_id
    from public.reader_turns where id=$1`, [next.event.id]));
  const claimedRow = await readTurn();
  assert.equal(claimedRow[0].state, 'claimed');
  await assertRefusedBeforeRpc(reply, 'figure');
  assert.deepEqual(await readTurn(), claimedRow);
  assert.deepEqual(await readFigures(), [revisedRow]);

  const replied = await reply(exactLimit);
  assert.equal(replied.status, 'answered');
  const visible = await db.as(owner, () => db.q(`select t.state, t.answer, t.answer_refs, f.spec, octet_length(f.spec::text) as bytes
    from public.reader_turns t join public.reader_figures f on (f.user_id, f.id) = (t.user_id, t.figure_id)
    where t.user_id = $1 and t.id = $2`, [owner, next.event.id]));
  assert.deepEqual(visible, [{ state: 'answered', answer, answer_refs: refs, spec: exactLimit, bytes: limit }]);

  // Figure v1 numbers are bounded integers. Compare exponent expansion with SQL separately.
  const exponentProbe = { 'Escaped "Café 🧮"\\': [1e21, -1.2e-7, Number.MIN_VALUE, Number.MAX_VALUE] };
  assert.equal(readerJsonbByteLength(exponentProbe), await storedBytes(exponentProbe));
  console.log('PASS figure create, update and read-along reply round-trip 65536 stored JSONB bytes and refuse 65537');
} finally {
  await db.db.close();
}
