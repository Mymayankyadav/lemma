import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import test from 'node:test';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from '../sql/fixtures/auth-jwt.mjs';

const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const denied = promise => assert.rejects(promise, {code: '42501'});

test('site-access epochs and leases on the full migration chain', async t => {
  const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const value = async (sql, args) => (await rows(sql, args))[0]?.value;
  const epoch = owner => value('select epoch::int as value from lemma_life.site_access_epochs where user_id=$1', [owner]);
  const lease = (owner, phone) => value('select public.life_site_access_lease($1,$2) as value', [owner, phone]);

  async function newOwner() {
    const owner = randomUUID(), session = randomUUID();
    await rows('insert into auth.users(id) values ($1)', [owner]);
    await rows('insert into auth.sessions(id,user_id) values ($1,$2)', [session, owner]);
    return {owner, session};
  }
  async function phone(owner, platform = 'android') {
    return value(`insert into public.app_devices(user_id,device_key,label,platform)
      values ($1,$2,'Fixture phone',$3) returning id as value`, [owner, randomUUID(), platform]);
  }
  async function key(owner, device, purpose) {
    return value(`insert into public.life_device_keys(user_id,app_device_id,label,purpose,
        public_key,key_id,installed_defaults_revision)
      values ($1,$2,'Fixture key',$3,decode($4,'hex'),repeat('a',64),
        case when $3='rules' then repeat('b',64) end) returning id as value`,
    [owner, device, purpose, '02' + randomBytes(32).toString('hex')]);
  }
  async function as(user, callback, {role = 'authenticated', claims = {}} = {}) {
    const jwt = {iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', role: 'authenticated',
      aud: 'authenticated', is_anonymous: false, sub: user.owner, session_id: user.session, ...claims};
    await rows("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(jwt)]);
    await db.exec('set role ' + role);
    try {
      return await callback();
    } finally {
      await db.exec('reset role');
      await rows("select set_config('request.jwt.claims','',false)");
    }
  }
  const grant = (owner, device, id) => rows(`insert into public.life_site_grants(user_id,phone_id,grant_id,
    origin,level,duration,granted_at,expires_at,signed_statement,rules_signature,approval_signature,rules_key_id,approval_key_id)
    values ($1,$2,$3,'https://' || $3 || '.test','read-only','until-revoked',now()-interval '1 day',
      '9999-12-31 23:59:59+00','fixture statement','rules-proof-fixture','approval-proof-fixture',repeat('c',64),repeat('d',64))`,
  [owner, device, id]);
  const revokeKey = keyId => rows('update public.life_device_keys set revoked_at=now() where id=$1', [keyId]);

  // Supply the Supabase services used by the existing SQL replay fixtures.
  // Apply every migration, including Storage, in deploy order.
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions; create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    ${authJwt}
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated, service_role;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('01',n),'hex')$$;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz,metadata jsonb);
    create function storage.foldername(text) returns text[] language sql as
      $$select (string_to_array($1,'/'))[1:cardinality(string_to_array($1,'/'))-1]$$;
    create function storage.filename(text) returns text language sql as
      $$select (string_to_array($1,'/'))[cardinality(string_to_array($1,'/'))]$$;`);
  await db.exec(oauthProviderSchemaSql);
  let existing, android;
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    if (file.endsWith('_os_l60_site_access_epoch.sql')) {
      existing = await newOwner();
      android = await phone(existing.owner);
      await key(existing.owner, android, 'device');
      await key(existing.owner, android, 'rules');
      await db.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
        alter default privileges grant execute on functions to anon, authenticated, service_role;`);
    }
    try {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    } catch (error) {
      throw new Error(file + ': ' + error.message, {cause: error});
    }
  }
  const {owner} = existing;
  const other = await newOwner();
  const otherPhone = await phone(other.owner);
  await key(other.owner, otherPhone, 'device');
  await key(other.owner, otherPhone, 'rules');

  await t.test('first advance invalidates a pre-migration lease and rule changes advance without Realtime', async () => {
    assert.equal(await value("select to_regprocedure('realtime.send(jsonb,text,text,boolean)') as value"), null);
    assert.equal(await epoch(owner), undefined);
    const initial = await as(existing, () => lease(owner, android));
    assert.equal(initial.epoch, 1);
    assert.deepEqual(initial.groups, []);
    assert.deepEqual(initial.grants, []);
    await rows("insert into lemma_life.rule_policy_revisions(user_id,revision) values ($1,repeat('e',64))", [owner]);
    assert.equal(await epoch(owner), 2);
    await rows("update lemma_life.rule_policy_revisions set revision=repeat('f',64) where user_id=$1", [owner]);
    assert.equal(await epoch(owner), 3);
    await db.exec('begin');
    try {
      await rows('select lemma_life.advance_rule_edit_revision($1)', [owner]);
      assert.equal(await value('select changed_at=now() as value from lemma_life.site_access_epochs where user_id=$1', [owner]), true);
      assert.equal(await epoch(owner), 4);
    } finally {
      await db.exec('rollback');
    }
    assert.equal(await epoch(owner), 3);
  });

  await t.test('group inserts, membership updates, legacy rule writes and group deletes advance only the owner', async () => {
    const group = randomUUID();
    const before = await epoch(owner);
    const insertGroup = (user, id) => rows("insert into public.life_site_groups(user_id,id,label) values ($1,$2,'Test group')", [user, id]);
    await insertGroup(other.owner, randomUUID());
    assert.equal(await epoch(owner), before);
    await insertGroup(owner, group);
    assert.equal(await epoch(owner), before + 1);
    await rows("update public.life_site_groups set label='Renamed' where id=$1", [group]);
    assert.equal(await epoch(owner), before + 1);
    await rows("update public.life_site_groups set sites=array['https://paper.test'] where id=$1", [group]);
    // The existing membership trigger also changes rule_policy_revisions.
    assert.equal(await epoch(owner), before + 3);
    await rows("insert into public.life_site_rules(user_id,group_id,action_class,decision) values ($1,$2,'read','blocked')", [owner, group]);
    assert.equal(await epoch(owner), before + 4);
    await rows('delete from public.life_site_rules where group_id=$1', [group]);
    const beforeDelete = await epoch(owner);
    await rows('delete from public.life_site_groups where id=$1', [group]);
    assert.equal(await epoch(owner), beforeDelete + 1);
  });

  await t.test('the private epoch table denies direct reads and writes and only the lease exposes the owner epoch', async () => {
    const table = 'lemma_life.site_access_epochs';
    assert.deepEqual(await rows(`select relrowsecurity as rls, count(pol.oid)::int as policies
      from pg_class c left join pg_policy pol on pol.polrelid=c.oid
      where c.oid=$1::regclass group by c.relrowsecurity`, [table]), [{rls: true, policies: 0}]);
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await value(`select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as value`,
        [role, table]), false, role);
      await as(existing, async () => {
        await denied(rows('select epoch from lemma_life.site_access_epochs where user_id=$1', [owner]));
        await denied(rows('insert into lemma_life.site_access_epochs(user_id) values ($1)', [owner]));
        await denied(rows('update lemma_life.site_access_epochs set epoch=epoch+1 where user_id=$1', [owner]));
        await denied(rows('delete from lemma_life.site_access_epochs where user_id=$1', [owner]));
        await denied(rows('truncate lemma_life.site_access_epochs'));
      }, {role});
    }
    await denied(as(other, () => epoch(owner)));
    await denied(as(existing, () => epoch(owner), {claims: {client_id: randomUUID()}}));
    assert.equal((await as(existing, () => lease(owner, android))).epoch, await epoch(owner));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      for (const fn of ['lemma_life.advance_site_access_epoch(uuid)', 'lemma_life.track_site_access_epoch()']) {
        assert.equal(await value("select has_function_privilege($1,$2,'execute') as value", [role, fn]), false);
      }
    }
    assert.equal(await value(`select exists(select from pg_publication_tables
      where schemaname='lemma_life' and tablename='site_access_epochs') as value`), false);
  });

  await t.test('lease requires first-party identity and both live keys on the requested Android phone', async () => {
    const deviceOnly = await phone(owner), rulesOnly = await phone(owner);
    const web = await phone(owner, 'web');
    const before = await epoch(owner);
    await key(owner, deviceOnly, 'device');
    assert.equal(await epoch(owner), before);
    await key(owner, rulesOnly, 'rules');
    assert.equal(await epoch(owner), before + 1);
    await key(owner, web, 'rules');
    await key(owner, web, 'device');
    await as(existing, async () => {
      for (const [expected, requested] of [[other.owner, otherPhone], [owner, otherPhone], [owner, web],
        [null, android], [owner, null], [owner, randomUUID()], [owner, rulesOnly], [owner, deviceOnly]]) {
        await denied(lease(expected, requested));
      }
    });
    const rulesKey = await key(owner, deviceOnly, 'rules');
    assert.equal((await as(existing, () => lease(owner, deviceOnly))).phone, deviceOnly);
    const beforeRulesRevoke = await epoch(owner);
    await revokeKey(rulesKey);
    assert.equal(await epoch(owner), beforeRulesRevoke + 1);
    await denied(as(existing, () => lease(owner, deviceOnly)));
    const deviceKey = await key(owner, rulesOnly, 'device');
    assert.equal((await as(existing, () => lease(owner, rulesOnly))).phone, rulesOnly);
    const beforeDeviceRevoke = await epoch(owner);
    await revokeKey(deviceKey);
    assert.equal(await epoch(owner), beforeDeviceRevoke + 1);
    await denied(as(existing, () => lease(owner, rulesOnly)));
    for (const role of ['anon', 'service_role']) await denied(as(existing, () => lease(owner, android), {role}));
    for (const claims of [{client_id: randomUUID()}, {session_id: other.session}, {is_anonymous: true}]) {
      await denied(as(existing, () => lease(owner, android), {claims}));
    }
  });

  await t.test('lease projects the canonical policy, sorted owner groups and all selectable active phone grant columns', async () => {
    const ids = [randomUUID(), randomUUID()].sort();
    for (const [i, id] of [...ids.entries()].reverse()) {
      await rows('insert into public.life_site_groups(user_id,id,label,sites) values ($1,$2,$3,$4)',
        [owner, id, 'Group ' + i, ['https://group' + i + '.test']]);
    }
    const beforeGrants = await epoch(owner);
    await grant(owner, android, 'zeta');
    await grant(owner, android, 'alpha');
    assert.equal(await epoch(owner), beforeGrants + 2);
    await grant(owner, await phone(owner), 'otherphone');
    await grant(other.owner, android, 'otherowner');
    // Changing the database session's time zone must not move the issuance instant.
    const currentEpoch = await epoch(owner);
    await db.exec("set time zone 'Asia/Kolkata'");
    try {
      await as(existing, async () => {
        const [result] = await rows(`select public.life_site_access_lease($1,$2) as lease,
          public.life_site_rules_snapshot($1) as policy, statement_timestamp() as issued`, [owner, android]);
        const snapshot = result.lease;
        assert.deepEqual(Object.keys(snapshot).sort(), ['owner','phone','epoch','revision','issued_at','policy','groups','grants'].sort());
        assert.equal(snapshot.owner, owner);
        assert.equal(snapshot.phone, android);
        assert.equal(snapshot.epoch, currentEpoch);
        assert.equal(snapshot.revision, snapshot.policy.revision);
        assert.match(snapshot.issued_at, /Z$/);
        assert.equal(Date.parse(snapshot.issued_at), new Date(result.issued).getTime());
        // The canonical function samples clock_timestamp() for its signing window on each call.
        const actual = structuredClone(snapshot.policy);
        assert.ok(Number.isSafeInteger(actual.signingWindow.serverTimeMs));
        actual.signingWindow.serverTimeMs = result.policy.signingWindow.serverTimeMs;
        assert.deepEqual(actual, result.policy);
        assert.deepEqual(snapshot.groups, ids.map((id, i) => ({id, sites: ['https://group' + i + '.test']})));
        assert.deepEqual(snapshot.grants.map(g => g.grant_id), ['alpha', 'zeta']);
        const accessible = await rows('select to_jsonb(g) as row from public.life_site_grants g where phone_id=$1 order by grant_id', [android]);
        assert.deepEqual(snapshot.grants, accessible.map(r => r.row));
      });
    } finally {
      await db.exec('reset time zone');
    }
  });

  await t.test('normal owner revocation removes the grant and advances the epoch in the same transaction; rollback restores both', async () => {
    const before = await as(existing, () => lease(owner, android));
    await db.exec('begin');
    try {
      await as(existing, async () => {
        await rows(`select public.life_site_access_revoke($1,'{"kind":"grant","grant_id":"alpha"}','web')`, [owner]);
        const after = await lease(owner, android);
        assert.deepEqual(after.grants.map(g => g.grant_id), ['zeta']);
        assert.equal(after.epoch, before.epoch + 1);
        assert.equal(after.revision, before.revision);
      });
    } finally {
      await db.exec('rollback');
    }
    const restored = await as(existing, () => lease(owner, android));
    assert.deepEqual(restored.grants, before.grants);
    assert.equal(restored.epoch, before.epoch);
  });

  await t.test('a lease uses its calling statement snapshot even if revocation executes during that statement', async () => {
    const before = await as(existing, () => lease(owner, android));
    await db.exec('begin');
    try {
      await as(existing, async () => {
        const [sameStatement] = await rows(`with change as materialized (
          select public.life_site_access_revoke($1,'{"kind":"grant","grant_id":"alpha"}','web') as result
        ) select result, public.life_site_access_lease($1,$2) as lease from change`, [owner, android]);
        assert.ok(sameStatement.result.operation_id);
        assert.equal(sameStatement.lease.epoch, before.epoch);
        assert.deepEqual(sameStatement.lease.grants, before.grants);
        const nextStatement = await lease(owner, android);
        assert.equal(nextStatement.epoch, before.epoch + 1);
        assert.deepEqual(nextStatement.grants.map(g => g.grant_id), ['zeta']);
      });
    } finally {
      await db.exec('rollback');
    }
  });

  await t.test('an account cascade removes grouped site access and its epoch together', async () => {
    const disposable = await newOwner();
    await rows("insert into public.life_site_groups(user_id,label) values ($1,'Account deletion')", [disposable.owner]);
    assert.equal(await epoch(disposable.owner), 2);
    await rows('delete from auth.users where id=$1', [disposable.owner]);
    assert.equal(await epoch(disposable.owner), undefined);
    assert.deepEqual(await rows('select id from public.life_site_groups where user_id=$1', [disposable.owner]), []);
  });

  await t.test('one private epoch message per active owner device key, in the writing transaction', async () => {
    const active = await rows(`select id from public.life_device_keys
      where user_id=$1 and purpose='device' and revoked_at is null order by id`, [owner]);
    assert.ok(active.length >= 2);
    await db.exec(`create schema if not exists realtime;
      create table realtime.epoch_messages(payload jsonb,event text,topic text,private boolean);
      create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
        insert into realtime.epoch_messages values ($1,$2,$3,$4) $$;`);
    const before = await epoch(owner);
    await db.exec('begin');
    try {
      await rows('select lemma_life.advance_rule_edit_revision($1)', [owner]);
      const messages = await rows('select * from realtime.epoch_messages order by topic');
      assert.deepEqual(messages, active.map(({id}) => ({payload: {epoch: before + 1}, event: 'site_access_epoch',
        topic: 'life-command:' + owner + ':' + id, private: true})));
    } finally {
      await db.exec('rollback');
    }
    assert.deepEqual(await rows('select * from realtime.epoch_messages'), []);
    assert.equal(await epoch(owner), before);
  });
});
