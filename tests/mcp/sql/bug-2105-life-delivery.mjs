import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const owner = '21050000-0000-4000-8000-000000000001';
const session = '21050000-0000-4000-8000-000000000002';
const source = '21050000-0000-4000-8000-000000000003';
const dispatch = '21050000-0000-4000-8000-000000000004';
let step = 'bootstrap';
let failures = 0;

async function check(name, run) {
  try {
    await run();
    console.log('PASS BUG2105 ' + name);
  } catch (error) {
    failures++;
    console.error('FAIL BUG2105 ' + name + ': ' + error.message);
  }
}

async function authenticate() {
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
    sub: owner, session_id: session, iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    role: 'authenticated', aud: 'authenticated', is_anonymous: false,
  })]);
  await db.exec('set local role authenticated');
}

async function pin() {
  return (await db.query("select public.life_today_delivery_pin('mail',$1) as pinned", [dispatch])).rows[0].pinned;
}

async function followCase(reference, unrelated, subject = 'Notebook parcel delivered', ends = true) {
  await db.exec('begin');
  try {
    await db.query(`insert into public.life_mail_messages
      (user_id,id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at)
      values ($1,$2,$3,'gmail:bug2105-dispatch','gmail:bug2105-dispatch','Notebook parcel',
        $4,now()-interval '2 days',now()+interval '14 days')`,
    [owner, dispatch, source, 'Your parcel has shipped. Tracking number: ' + reference + '.']);
    await authenticate();
    assert.equal((await db.query("select public.life_set_today_delivery_pin('mail',$1,true) as pinned", [dispatch])).rows[0].pinned, true);
    assert.equal((await db.query('select public.life_workspace_home(false,false) as home')).rows[0].home.life.followed_delivery.id, dispatch);

    await db.exec('reset role');
    await db.query(`insert into public.life_mail_messages
      (user_id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at)
      values ($1,$2,'gmail:bug2105-unrelated','gmail:bug2105-unrelated','Notebook parcel delivered',
        $3,now()-interval '1 day',now()+interval '14 days')`,
    [owner, source, 'Tracking number: ' + unrelated + '.']);
    await authenticate();
    assert.equal(await pin(), true, 'an unrelated confirmation must preserve the follow');

    await db.exec('reset role');
    await db.query(`insert into public.life_mail_messages
      (user_id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at)
      values ($1,$2,'gmail:bug2105-confirmed','gmail:bug2105-confirmed',$3,
        $4,now()-interval '12 hours',now()+interval '14 days')`,
    [owner, source, subject, 'Tracking number: ' + reference + '.']);
    await authenticate();
    assert.equal(await pin(), ends ? null : true, 'only a matching intact reference and completion can end a follow');
    const followed = (await db.query('select public.life_workspace_home(false,false) as home')).rows[0].home.life.followed_delivery;
    if (ends) assert.equal(followed, undefined);
    else assert.equal(followed.id, dispatch);
  } finally {
    await db.exec('reset role; rollback');
  }
}

async function reference(subject, snippet = null) {
  return (await db.query('select lemma_life.delivery_tracking_reference($1,$2) as ref', [subject, snippet])).rows[0].ref;
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;
    grant usage on schema auth to authenticated,service_role;
  `);
  await db.exec(authJwt);
  await db.exec("create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$");
  await db.exec(oauthProviderSchemaSql);
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql') && !name.includes('_storage')).sort()) {
    step = file;
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  step = 'delivery fixtures';
  await db.query('insert into auth.users(id) values ($1)', [owner]);
  await db.query('insert into auth.sessions(id,user_id) values ($1,$2)', [session, owner]);
  await db.query("insert into public.settings(user_id,connector_secret) values ($1,repeat('5',48)) on conflict do nothing", [owner]);
  await db.query("insert into public.life_sources(user_id,id,kind,label,enabled) values ($1,$2,'gmail','Synthetic parcels',true)", [owner, source]);

  await check('grouped numeric confirmation ends its own follow', () => followCase('482-163', '482-164'));
  await check('whitespace-grouped references do not share a prefix identity', () => followCase('NBOOK-482 163', 'NBOOK-482 164'));
  await check('delivered via courier ends the matching follow', () => followCase('NBOOK-482163', 'NBOOK-482164', 'Notebook parcel delivered via courier'));
  await check('a delivery promise via courier keeps its follow', () => followCase('NBOOK-482163', 'NBOOK-482164', 'Notebook parcel will be delivered via courier', false));
  await check('masked numeric references remain unmatchable pending an identity-retention decision', () =>
    followCase('[phone or account number]', '[phone or account number]', 'Notebook parcel delivered', false));

  await check('grouped parser preserves the complete reference', async () => {
    assert.equal(await reference('Tracking number: 482-163.'), '482-163');
    assert.equal(await reference('Tracking number: 482 163.'), '482163');
    assert.equal(await reference('Tracking number: NBOOK-482 163.'), 'nbook-482163');
    assert.equal(await reference('Tracking number: NBOOK-482 164.'), 'nbook-482164');
    assert.equal(await reference('Tracking number: NBOOK-482 163.', 'Tracking reference: nbook-482163.'), 'nbook-482163');
    assert.equal(await reference('Tracking number: NBOOK-482 163.', 'Tracking reference: NBOOK-482 164.'), null);
  });
  await check('partial, oversized, masked and ambiguous references fail closed', async () => {
    for (const text of [
      'Tracking number: NBOOK-482 163 [phone or account number].',
      'Tracking number: NBOOK-482 163x.',
      'Tracking number: NBOOK-482 [phone or account number].',
      'Tracking number: [phone or account number].',
      'Tracking number: NBOOK-482.163.',
      'Tracking number: 48-21.',
      'Tracking number: ' + 'N'.repeat(40) + '482163.',
    ]) assert.equal(await reference(text), null, text);
    assert.equal(await reference(null, 'Tracking number: NBOOK-482 163'.padStart(200, 'x')), null);
  });
  await check('completion wording retains negation and question guards', async () => {
    for (const title of ['Notebook parcel not delivered via courier', 'Notebook parcel to be delivered via courier',
      'Notebook parcel could be delivered via courier', 'Notebook parcel delivered via courier?']) {
      assert.equal((await db.query('select lemma_life.delivery_complete($1,null) as complete', [title])).rows[0].complete, false, title);
    }
  });
  if (failures) process.exitCode = 1;
} catch (error) {
  console.error(step + ': ' + error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
