import {randomBytes, randomUUID} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../../fixtures/oauth-consent/provider-schema.mjs';
import {openN191Postgres} from './n191-pg-fixture.mjs';

export const readerResources = {
  reader_sections: {operations: ['replace'], fields: ['sections']},
  reader_layers: {operations: ['set', 'clear'], fields: ['body', 'refs', 'structure_version', 'handoff_id']},
  reader_marks: {operations: ['create', 'update', 'delete'], fields: ['section_id', 'kind', 'layer', 'colour', 'anchor', 'note']},
  reader_positions: {operations: ['set'], fields: ['section_id', 'layer', 'anchor']},
  reader_progress: {operations: ['set'], fields: ['status', 'seconds_read']},
  reader_figures: {operations: ['create', 'update', 'delete'], fields: ['section_id', 'anchor', 'spec', 'caption']},
  reader_checks: {operations: ['create'], fields: ['section_id', 'plan_id', 'block_id', 'questions']},
  reader_check_answers: {operations: ['answer'], fields: ['answer']},
  reader_plans: {operations: ['create', 'update', 'delete'], fields: ['goal', 'ends_at', 'minutes', 'blocks', 'exam_id']},
  reader_turns: {operations: ['ask', 'cancel'], fields: ['section_id', 'layer', 'anchor', 'question']},
};

export const readerRegistry = Object.entries(readerResources).map(([resource,schema]) =>
  ({resource,schema,command_fn:'reader_command',mcp_ok:false}));

export const migrations = new URL('../../../../supabase/migrations/', import.meta.url);

export async function openReaderDb(databaseUrl, {connector = false, deferConnector = false} = {}) {
  const db = databaseUrl ? await openN191Postgres(databaseUrl) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite({
    extensions: connector ? await import('@electric-sql/pglite/contrib/pgcrypto') : {},
  });
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const value = async (sql, args = []) => (await q(sql, args))[0]?.value;
  const source = async (owner, project, short) => value(`
    insert into public.sources(user_id,project_id,title,short,status,page_count)
    values ($1,$2,$3,$3,'ready',10) returning id as value`, [owner, project, short]);
  const student = async (slug) => {
    const owner = randomUUID();
    await q('insert into auth.users(id) values ($1)', [owner]);
    await q('insert into public.settings(user_id,connector_secret) values ($1,$2)',
      [owner, randomBytes(24).toString('hex')]);
    const subject = await value(`
      insert into public.subjects(user_id,name,glyph,hue)
      values ($1,'Algebra','A','cyan') returning id as value`, [owner]);
    const project = await value(`
      insert into public.projects(user_id,subject_id,slug,title,goal,status)
      values ($1,$2,$3,'Linear algebra','Study','active') returning id as value`, [owner, subject, slug]);
    const exam = await value(`
      insert into public.exam_sittings(user_id,project_id,title,time_zone,objective,sources,blueprint,status,phase,card_mode)
      values ($1,$2,'Final','UTC','expected_marks','[]','[]','planned','map','later') returning id as value`,
      [owner, project]);
    return {owner, project, exam, book: await source(owner, project, slug)};
  };

  try {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      if (!await value('select exists(select 1 from pg_roles where rolname=$1) as value', [role])) {
        await db.exec('create role ' + role + (role === 'service_role' ? ' bypassrls' : ''));
      }
    }
    await db.exec(`
      create schema auth;
      create schema extensions;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql as $auth$
        select coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid,
          nullif(current_setting('test.uid',true),'')::uuid)
      $auth$;
      grant usage on schema auth to anon, authenticated, service_role;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    `);
    if (db.native || connector) await db.exec('create extension pgcrypto with schema extensions');
    else await db.exec(`create function extensions.gen_random_bytes(n int) returns bytea language sql
      as $bytes$ select decode(repeat('00',n),'hex') $bytes$`);
    await db.exec(oauthProviderSchemaSql);
    for (const name of (await readdir(migrations)).filter(n => n.endsWith('.sql') && !n.includes('_storage')).sort()) {
      if (deferConnector && name.includes('_reader_connector_')) continue;
      await db.exec(await readFile(new URL(name, migrations), 'utf8'));
    }
  } catch (error) {
    await db.close();
    throw error;
  }

  async function as(owner, run, role = 'authenticated') {
    await q("select set_config('test.uid',$1,false)", [owner || '']);
    await db.exec('set role ' + role);
    try {
      return await run();
    } finally {
      await db.exec('reset role');
      await q("select set_config('test.uid','',false)");
    }
  }
  const call = (owner, command, role) =>
    as(owner, () => value('select public.reader_command($1) as value', [JSON.stringify(command)]), role);
  const undo = (owner, actionNo) =>
    as(owner, () => value('select public.undo_action($1,$2) as value', [owner,actionNo]));
  return {db, q, value, source, student, as, call, undo};
}

export function readerCommand(resource, operation, source_id, expectedVersion, target = {}, patch = {}) {
  return {operationId: randomUUID(), schemaVersion: 1, resource, operation, target: {source_id, ...target}, expectedVersion, patch};
}

export function readerVersion(receipt) {
  const version = receipt.changed?.[0]?.version;
  if (receipt.status !== 'ok' || !Number.isInteger(version) || version <= 0) {
    throw new Error('Reader command did not return a revision');
  }
  return version;
}

export const quote = {exact: 'an eigenvector', prefix: 'Take ', suffix: ' first.'};
export function section(overrides = {}) {
  return {id: randomUUID(), ord: 0, kind: 'chapter', title: 'Eigenbases', body: 'Take an eigenvector first.',
    label: '1', page_from: 1, page_to: 2, words: 4, minutes: {original: 1}, ...overrides};
}

export function question(overrides = {}) {
  return {id: 'q1', kind: 'mcq', prompt: 'Which vector works?', options: ['a', 'b'],
    answer: 'a', explanation: 'It is an eigenvector.', anchor: quote, ...overrides};
}

export function planBlocks(section_id, overrides = {}) {
  return [{id: 'first', title: 'Eigenvectors', section_ids: [section_id], minutes: 15, state: 'todo', ...overrides}];
}

export async function fillBook(fixture, student) {
  const s = section();
  const write = (resource, operation, patch, target = {}, expected = 0) =>
    fixture.call(student.owner, readerCommand(resource, operation, student.book, expected, target, patch));
  const passage = {section_id: s.id, layer: 'original', anchor: quote};
  const structureVersion = readerVersion(await write('reader_sections', 'replace', {sections: [s]}));
  await write('reader_layers', 'set', {body: 'An eigenvector.', refs: [{kind: 'section', section_id: s.id}],
    structure_version: structureVersion}, {section_id: s.id, layer: 'explained'});
  await write('reader_marks', 'create', {...passage, kind: 'note', note: 'Review'});
  await write('reader_positions', 'set', passage);
  await write('reader_progress', 'set', {status: 'reading', seconds_read: 12}, {section_id: s.id, layer: 'original'});
  const fig = await write('reader_figures', 'create', {section_id: s.id, anchor: quote, spec: {elements: []}});
  const check = await write('reader_checks', 'create', {section_id: s.id, questions: [question()]});
  const check_id = check.changed[0].id;
  await write('reader_check_answers', 'answer', {answer: 'b'}, {check_id, question_id: 'q1'});
  await write('reader_plans', 'create', {goal: 'exam', ends_at: '2026-12-31T12:00:00Z', minutes: 15,
    blocks: planBlocks(s.id), exam_id: student.exam});
  const turn = await write('reader_turns', 'ask', {...passage, question: 'Why this eigenvector?'});
  return {section: s, structureVersion, check: check_id, figure: fig.changed[0].id, turn: turn.changed[0].id};
}
