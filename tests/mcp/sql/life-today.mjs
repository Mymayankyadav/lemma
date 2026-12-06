import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';
import {verifyLifeSync} from './fixtures/life/sync.mjs';
import {verifyLifeWorkspaceBoot} from './fixtures/life/workspace-boot.mjs';
import {verifyLifeTodayCalendar} from './fixtures/life/today-calendar.mjs';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const now = new Date();
const day = now.toISOString().slice(0, 10);
const completedDay = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const session = '33333333-3333-4333-8333-333333333333';

const summary = async () => (await db.query(
  'select public.home_summary() as home, public.exam_home_summary() as exam, public.money_home_summary(true) as combined',
)).rows[0];
async function authenticate(oauth = false) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({
    sub: owner, session_id: session, iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    role: 'authenticated', aud: 'authenticated', is_anonymous: false,
    ...(oauth ? {client_id: '44444444-4444-4444-8444-444444444444'} : {}),
  })]);
  await db.exec('set role authenticated');
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;
    grant usage on schema auth to authenticated,service_role;
  `);
  await db.exec(authJwt);
  await db.exec(oauthProviderSchemaSql);
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  const files = (await readdir(migrations)).filter(file => file.endsWith('.sql') && !file.includes('_storage')).sort();
  for (const file of files.filter(file => file < '20261218023400_life_today.sql')) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.query('insert into auth.users(id) values ($1),($2)', [owner, other]);
  await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session, owner]);
  await db.query(`insert into public.settings(user_id,connector_secret,time_zone,reviews_per_day)
    values ($1,repeat('a',48),'UTC',30)`, [owner]);
  await db.query(`with subject as (
      insert into public.subjects(user_id,name,glyph,hue) values ($1,'Logic','∫','amber') returning id
    ), path as (
      insert into public.projects(user_id,subject_id,slug,title,goal,status)
      select $1,id,'logic','Logic','Study proofs','active' from subject returning id
    ), notes as (
      insert into public.notes(user_id,project_id,front,back)
      select $1,path.id,'Question '||item,'Answer' from path cross join generate_series(1,23) item returning id
    )
    insert into public.cards(user_id,note_id,ord,state,due)
      select $1,notes.id,1,2,statement_timestamp()-interval '1 day' from notes`, [owner]);
  await authenticate();
  await db.query('select lemma_oauth.check_data_request()');
  const before = await summary();
  assert.equal(before.home.due, 23);
  await db.exec('reset role');

  await db.exec(await readFile(new URL('20261218023400_life_today.sql', migrations), 'utf8'));
  await db.query(`insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
    values ($1,'delivery','delivery','Owner parcel',now(),now()+interval '7 days'),
    ($2,'delivery','delivery','Other parcel',now(),now()+interval '7 days'),
    ($1,'seminar','seminar','Topology seminar',now()+interval '1 day',now()+interval '7 days'),
    ($1,'mail','mail','Library notice',now(),now()+interval '7 days')`, [owner, other]);
  await db.query(`insert into public.life_health_daily(user_id,day,sleep_minutes)
    values ($1,$3::date-1,455),($1,$3::date-2,400),($1,$3::date,600),($2,$3::date-1,500)`, [owner, other, day]);
  await db.query(`insert into public.life_proposals(user_id,id,kind,title,payload)
    values ($1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','memory','Example memory','{"body":"Fictional text","source":"From browsing"}')`, [owner]);
  await authenticate();
  const after = await summary();
  for (const key of ['home','exam','combined']) {
    const {life, money, ...compatible} = after[key];
    assert.deepEqual(compatible, Object.fromEntries(Object.entries(before[key]).filter(([name]) => name !== 'money')));
    assert.deepEqual(life.rows.map(row => row.title), ['Owner parcel', 'Topology seminar', 'Library notice', 'Last night’s sleep']);
    assert.equal(life.rows[3].minutes, 455);
    assert.equal(life.rows[3].measured_on, completedDay);
    if (key === 'combined') {
      const withoutTimestamp = value => JSON.parse(JSON.stringify(value, (name, item) => name === 'asOf' ? undefined : item));
      assert.deepEqual(withoutTimestamp(money), withoutTimestamp(before.combined.money));
    }
  }

  const {rows: [snapshot]} = await db.query("select public.life_today_day($1,'UTC') as day", [day]);
  assert.deepEqual(snapshot.day, {blocks: [], entries: [], active: null, tasks: [], topics: [], closed: false,
    lateDeadlines: 0, subjects: snapshot.day.subjects, reviewOpen: false, reviewProjects: Array(23).fill('logic'),
    weekdaysConfigured: false, planReleased: false,
    checkpointSources: {checkpoints: [], cpConcepts: [], prereqs: []}});
  assert.deepEqual(snapshot.day.subjects.map(subject => subject.name), ['Logic']);
  const {rows: [workspace]} = await db.query('select public.life_workspace_home(true,true) as data');
  assert.equal(workspace.data.todayWorkspace.day, day);
  assert.equal(workspace.data.todayWorkspace.zone, 'UTC');
  assert.deepEqual(workspace.data.life, after.home.life);
  assert.ok(workspace.data.money && workspace.data.exam);
  await verifyLifeTodayCalendar(db, owner, authenticate);
  await verifyLifeWorkspaceBoot(db, owner, other, authenticate);
  const keep = 'select public.life_decide_memory_proposal($1,true,$2,$3)';
  const proposal = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await db.query(keep, [proposal, 'Edited title', 'Edited text']);
  await db.query(keep, [proposal, 'Retry title', 'Retry text']);
  assert.deepEqual((await db.query('select title, body, source_label from public.life_memory_index_v')).rows,
    [{title: 'Edited title', body: 'Edited text', source_label: 'From browsing'}]);
  await assert.rejects(db.query("update lemma_life.memory_origins set label = 'Saved from a proposal'"), /permission denied/i);
  assert.equal((await db.query('select status from public.life_proposals')).rows[0].status, 'approved');
  await authenticate(true);
  await assert.rejects(db.query('select lemma_oauth.check_data_request()'), {code: '42501'});
  assert.equal((await db.query('select public.home_summary() as home')).rows[0].home.life, null);
  assert.equal((await db.query("select public.life_today_day($1,'UTC') as day", [day])).rows[0].day, null);
  await assert.rejects(db.query(keep, [proposal, null, null]), /First-party Life owner required/);
  console.log('PASS Home, exam and Money keep their fields; Life data and decisions stay first-party and owner scoped.');
  await verifyLifeSync(db, owner, other, authenticate);
} finally {
  await db.close();
}
