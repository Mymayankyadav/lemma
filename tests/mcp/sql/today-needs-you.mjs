import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
async function run(researchInstalled) {
const db = new PGlite();
const todayMigrations = ['20261222061900_today_needs_you.sql', '20261222061901_today_needs_you_phone_wake.sql',
  '20261222061902_today_needs_you_research_reports.sql', '20261224000106_os_f10k_approval_projection.sql',
  // The category projection extends the original view and its browser helper.
  '20261224000110_os_f11_category_proposals.sql','20261224000111_os_f11_category_command_receipts.sql'];
const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const q = async (sql, args) => (await db.query(sql, args)).rows[0];
const load = async name => db.exec(await readFile(new URL(name, migrations), 'utf8'));
const owner = '52000000-0000-4000-8000-000000000001';
const session = '52000000-0000-4000-8000-000000000002';

async function home() {
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({
    sub: owner, session_id: session, iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    role: 'authenticated', aud: 'authenticated', is_anonymous: false,
  })]);
  await db.exec('set role authenticated');
  try {
    return await q(`select public.home_summary() as plain,public.exam_home_summary() as exam,
      public.money_home_summary(true) as money,public.life_workspace_home(true,true) as workspace,
      public.life_workspace_boot('today-sql-boot','Today SQL boot','web',true,true)->'home' as boot`);
  } finally { await db.exec('reset role'); }
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;
    grant usage on schema auth to authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `);
  await db.exec(authJwt);
  await db.exec(oauthProviderSchemaSql);
  const files = (await readdir(migrations)).filter(file => file.endsWith('.sql') && !file.includes('_storage')).sort();
  assert.ok(todayMigrations.every(file => files.includes(file)));
  // The Drive projection extends the F11 view. Keep the complete migration
  // tail in order after the baseline read, including any later replacements.
  const driveProjection = '20261224000201_os_l64_drive_decisions.sql';
  assert.ok(files.includes(driveProjection));
  todayMigrations.push(...files.filter(file => file > todayMigrations.at(-1)));
  for (const file of files) if (!todayMigrations.includes(file)) await load(file);
  await db.query('insert into auth.users(id) values ($1)', [owner]);
  await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session, owner]);
  await db.query(`insert into public.settings(user_id,connector_secret,time_zone)
    values ($1,repeat('1',48),'UTC')`, [owner]);
  await db.query(`with subject as (
    insert into public.subjects(user_id,name,glyph,hue) values ($1,'Logic','L','cyan') returning id
  ), path as (
    insert into public.projects(user_id,subject_id,slug,title,goal,status)
    select $1,id,'logic','Logic','Write proofs','active' from subject returning id
  ), note as (
    insert into public.notes(user_id,project_id,front,back) select $1,id,'Question','Answer' from path returning id
  )
  insert into public.cards(user_id,note_id,ord,state,due) select $1,id,1,2,now()-interval '1 day' from note`, [owner]);

  const before = await home();
  assert.equal(before.plain.due, 1);
  assert.equal(before.plain.projects[0].slug, 'logic');
  for (const file of todayMigrations) await load(file);
  const {projection} = await q("select pg_get_viewdef('public.approval_inbox'::regclass) as projection");
  assert.match(projection,/ai_category_undone_at/);
  assert.match(projection,/drive_inbox_rows\(/);
  const withoutClock = value => JSON.parse(JSON.stringify(value, (key, item) => key === 'asOf' ? undefined : item));
  assert.deepEqual(withoutClock(await home()), withoutClock(before), 'an old request keeps every field and value');
  await q("select set_config('request.headers','{\"prefer\":\"lemma-today-needs-you=v8.life.money.reader\"}',false)");
  const after = await home();
  for (const [key, summary] of Object.entries(after)) {
    const {needsYou, ...original} = summary;
    assert.deepEqual(withoutClock(original), withoutClock(before[key]));
    assert.deepEqual(needsYou.approvals, []);
    assert.equal(needsYou.reading, null);
  }
  if (researchInstalled && !(await q("select to_regclass('public.life_research_runs') as relation")).relation) {
    // Pin the sibling's actual storage schema, including its required fields,
    // generated owner column, foreign keys, RLS and ACLs. It is not the JSON wire.
    await db.exec(await readFile(new URL('../../fixtures/today-needs-you/research-runs.sql', import.meta.url), 'utf8'));
  }
  if (researchInstalled) {
    const {id: book} = await q(`insert into public.sources(user_id,project_id,title,short,status,page_count)
      select $1,id,'Published report','report','ready',10 from public.projects where user_id=$1 and slug='logic'
      returning id`, [owner]);
    await db.query(`insert into public.reader_sections(user_id,id,source_id,ord,kind,title,structure_version)
      values ($1,gen_random_uuid(),$2,0,'chapter','Summary',1)`, [owner, book]);
    const {id: run} = await q(`insert into public.life_research_runs(owner_id,question,depth,budget,state,phase,report_md,reader_ref,deadline_at)
      values ($1,'Actual completed run','quick','{"pages":10,"minutes":5}','done','writing','## Summary',$2,now()+interval '5 minutes')
      returning id`, [owner, book]);
    for (const summary of Object.values(await home())) assert.deepEqual(summary.needsYou.research,
      [{id: run, question: 'Actual completed run', reportId: book}], 'each Home entry point projects a completed run under published OS-L47 storage');
  }
  const researchRows = () => db.query('select to_jsonb(r) as row from public.life_research_runs r order by to_jsonb(r)::text');
  const installedBefore = researchInstalled ? (await researchRows()).rows : null;
  await db.exec(await readFile(new URL('../../../supabase/tests/today_needs_you.sql', import.meta.url), 'utf8'));
  if (researchInstalled) assert.deepEqual((await researchRows()).rows, installedBefore, 'the fixture leaves an installed research relation intact');
  console.log(`PASS Today preserves old summary fields and owner-scoped reversible actions (research ${researchInstalled ? 'installed' : 'optional'}).`);
} finally { await db.close(); }
}
await run(false);
await run(true);
