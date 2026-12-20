import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';
import common from '../../../contracts/v1/common.schema.json' with {type:'json'};
import request from '../../../contracts/v2/site-access-request.schema.json' with {type:'json'};
import schema from '../../../contracts/v2/site-access-lease.schema.json' with {type:'json'};
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from '../sql/fixtures/auth-jwt.mjs';
import {openN191Postgres} from '../sql/fixtures/n191-pg-fixture.mjs';

const Ajv2020 = createRequire(import.meta.url)('ajv/dist/2020.js').default;
const validator = new Ajv2020({strict:true});
validator.addFormat('date-time', value => Number.isFinite(Date.parse(value)));
validator.addSchema([common,request]);
const validateLease = validator.compile(schema);
let db;
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const value = async (sql, params = []) => (await query(sql, params))[0].value;
const rpc = 'select public.life_site_access_lease($1,$2) as value';

before(async () => {
  db = process.env.NOTIF_TEST_DATABASE_URL
    ? await openN191Postgres(process.env.NOTIF_TEST_DATABASE_URL)
    : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite();
  await db.exec(await readFile(new URL('../../fixtures/oauth-consent/auth-schema.sql', import.meta.url), 'utf8'));
  await db.exec(oauthProviderSchemaSql);
  await db.exec(authJwt);
  await db.exec(`
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated,service_role;
    create schema extensions;
    create function extensions.gen_random_bytes(n int) returns bytea language sql
      as $$select decode(repeat('00',n),'hex')$$;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz,metadata jsonb);
    create function storage.foldername(text) returns text[] language sql as
      $$select (string_to_array($1,'/'))[1:cardinality(string_to_array($1,'/'))-1]$$;
    create function storage.filename(text) returns text language sql as
      $$select (string_to_array($1,'/'))[cardinality(string_to_array($1,'/'))]$$;
  `);
  const dir = new URL('../../../supabase/migrations/', import.meta.url);
  for (const name of (await readdir(dir)).filter(file => file.endsWith('.sql')).sort()) {
    try {
      await db.exec(await readFile(new URL(name, dir), 'utf8'));
    } catch (cause) {
      throw new Error(`Migration ${name}: ${cause.message}`, {cause});
    }
  }
});
after(async () => db?.close());

async function newOwner() {
  const id = randomUUID(), session = randomUUID();
  await query('insert into auth.users(id) values ($1)', [id]);
  await query('insert into auth.sessions(id,user_id) values ($1,$2)', [session,id]);
  return {id, session};
}

async function key(owner, phone, purpose) {
  return value(`insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id,installed_defaults_revision)
    select $1,$2,'Test enrollment',$3,decode('02','hex') || sha256(uuid_send(id)),encode(sha256(uuid_send(id)),'hex'),
      case when $3 = 'rules' then repeat('a',64) end from (select gen_random_uuid() as id) k returning id as value`,
    [owner.id,phone,purpose]);
}

async function enroll(owner) {
  const phone = randomUUID();
  await query(`insert into public.app_devices(user_id,id,device_key,label,platform)
    values ($1,$2,$3,'Test phone','android')`, [owner.id,phone,phone]);
  await key(owner,phone,'device');
  await key(owner,phone,'rules');
  return phone;
}

async function signIn(owner) {
  await db.exec('reset role');
  await query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({
    iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', aud:'authenticated', role:'authenticated',
    is_anonymous:false, sub:owner.id, session_id:owner.session,
  })]);
  await db.exec('set role authenticated');
}

async function lease(owner, phone) {
  await signIn(owner);
  try {
    return await value(rpc,[owner.id,phone]);
  } finally {
    await db.exec('reset role');
  }
}

async function grant(owner, phone, id) {
  await query(`insert into public.life_site_grants(user_id,phone_id,grant_id,origin,level,duration,granted_at,expires_at,
      signed_statement,rules_signature,approval_signature,rules_key_id,approval_key_id)
    values ($1,$2,$3,$4,'read-only','until-revoked',now()-interval '1 hour','9999-12-31 23:59:59+00',
      'fixture statement','fixture signature','fixture signature',repeat('a',64),repeat('b',64))`,
  [owner.id,phone,id,'https://' + id + '.invalid']);
}

async function group(owner, id, sites) {
  await query('insert into public.life_site_groups(user_id,id,label,sites) values ($1,$2,$3,$4::text[])',
    [owner.id,id,id,sites]);
}

function advanced(before, after, operation) {
  assert.ok(Number.isInteger(after) && after >= before + 1,
    `${operation} must advance the epoch before commit (${before} → ${after})`);
}

test('the lease returns the owner-visible grant rows for just this phone and groups in ID order', async () => {
  const owner = await newOwner(), other = await newOwner();
  const phone = await enroll(owner), second = await enroll(owner), foreign = await enroll(other);
  const groups = [randomUUID(),randomUUID()].sort();
  await group(owner,groups[1],['https://second.invalid']);
  await group(owner,groups[0],['https://first.invalid']);
  await group(other,randomUUID(),['https://private.invalid']);
  await grant(owner,phone,'z-last');
  await grant(owner,phone,'a-first');
  await grant(owner,phone,'revoked');
  await grant(owner,second,'another-phone');
  await grant(other,foreign,'another-owner');
  await query("update public.life_site_grants set revoked_at=now(),revoked_from='web' where user_id=$1 and grant_id='revoked'", [owner.id]);
  await db.exec("set time zone 'Asia/Kolkata'");
  await signIn(owner);
  try {
    const before = await value("select floor(extract(epoch from clock_timestamp())*1000)::bigint as value");
    const [row] = await query(`select l, (l->>'issued_at')::timestamptz = statement_timestamp() as statement_time
      from (select public.life_site_access_lease($1,$2) as l) r`, [owner.id,phone]);
    const policy = await value('select public.life_site_rules_snapshot($1) as value', [owner.id]);
    const after = await value("select floor(extract(epoch from clock_timestamp())*1000)::bigint as value");
    assert.ok(validateLease(row.l), JSON.stringify(validateLease.errors));
    assert.deepEqual(Object.keys(row.l).sort(), ['epoch','grants','groups','issued_at','owner','phone','policy','revision']);
    assert.equal(row.l.owner,owner.id);
    assert.equal(row.l.phone,phone);
    assert.equal(row.l.grants[0].expires_at,'10000-01-01T05:29:59+05:30');
    assert.ok(Number.isInteger(row.l.epoch) && row.l.epoch >= 1);
    assert.match(row.l.issued_at, /T.*(?:Z|\+00:00)$/);
    assert.equal(row.statement_time,true);
    assert.equal(row.l.revision,row.l.policy.revision);
    // This one field samples clock_timestamp() inside each call to the existing snapshot.
    const sample = row.l.policy.signingWindow.serverTimeMs;
    assert.ok(Number.isInteger(sample) && sample >= Number(before) && sample <= Number(after));
    assert.deepEqual(row.l.policy, {...policy, signingWindow:{...policy.signingWindow,serverTimeMs:sample}});
    assert.deepEqual(row.l.groups,[{id:groups[0],sites:['https://first.invalid']},{id:groups[1],sites:['https://second.invalid']}]);
    const selectable = await query(`select * from public.life_site_grants
      where user_id=$1 and phone_id=$2 and revoked_at is null order by grant_id`, [owner.id,phone]);
    assert.deepEqual(row.l.grants.map(g => g.grant_id), ['a-first','z-last']);
    assert.deepEqual(Object.keys(row.l.grants[0]).sort(),Object.keys(selectable[0]).sort());
    assert.deepEqual(row.l.grants, await value(`select jsonb_agg(to_jsonb(g) order by grant_id) as value
      from public.life_site_grants g where user_id=$1 and phone_id=$2 and revoked_at is null`, [owner.id,phone]));
  } finally {
    await db.exec('reset role; reset time zone');
  }
});

test('rule tightening and grant revocation each advance before one commit, and roll back together', async () => {
  const owner = await newOwner(), phone = await enroll(owner), groupId = randomUUID();
  await group(owner,groupId,['https://reading.invalid']);
  await grant(owner,phone,'reading');
  const original = await lease(owner,phone);
  async function tightenAndRevoke() {
    await signIn(owner);
    await query("select public.life_block_site_rule($1,null,'read',null)", [groupId]);
    const blocked = await value(rpc,[owner.id,phone]);
    advanced(original.epoch,blocked.epoch,'rule tightening');
    assert.notEqual(original.revision,blocked.revision);
    const target = blocked.policy.targets.find(t => t.kind === 'group' && t.target === '_' + groupId);
    assert.equal(target.permanent.find(a => a.action === 'read').decision,'blocked');
    assert.equal(blocked.grants[0].grant_id,'reading');
    await query(`select public.life_site_access_revoke($1,'{"kind":"grant","grant_id":"reading"}','web')`, [owner.id]);
    const revoked = await value(rpc,[owner.id,phone]);
    advanced(blocked.epoch,revoked.epoch,'grant revocation');
    assert.equal(revoked.revision,blocked.revision);
    assert.deepEqual(revoked.grants,[]);
    return revoked.epoch;
  }
  await db.exec('begin');
  try {
    await tightenAndRevoke();
  } finally {
    await db.exec('rollback');
  }
  const restored = await lease(owner,phone);
  assert.equal(restored.epoch,original.epoch);
  assert.equal(restored.revision,original.revision);
  assert.deepEqual(restored.grants,original.grants);
  await db.exec('begin');
  try {
    const committed = await tightenAndRevoke();
    await db.exec('commit');
    assert.equal((await lease(owner,phone)).epoch,committed);
  } catch (error) {
    await db.exec('rollback');
    throw error;
  } finally {
    await db.exec('reset role');
  }
});

test('group deletion and each half of a rules-key rotation invalidate the previous lease', async () => {
  const owner = await newOwner(), phone = await enroll(owner), groupId = randomUUID();
  const otherPhone = await enroll(owner);
  const original = await lease(owner,phone);
  await db.exec('begin');
  try {
    await group(owner,groupId,['https://reading.invalid']);
    const inserted = await lease(owner,phone);
    advanced(original.epoch,inserted.epoch,'group insert');
    await query("update public.life_site_groups set sites='{}' where user_id=$1 and id=$2", [owner.id,groupId]);
    const edited = await lease(owner,phone);
    advanced(inserted.epoch,edited.epoch,'group membership change');
    await query('delete from public.life_site_groups where user_id=$1 and id=$2', [owner.id,groupId]);
    const deleted = await lease(owner,phone);
    advanced(edited.epoch,deleted.epoch,'group deletion');
    assert.deepEqual(deleted.groups,[]);
    await query("update public.life_device_keys set revoked_at=now() where user_id=$1 and app_device_id=$2 and purpose='rules'", [owner.id,phone]);
    // The retired phone must refuse, so observe this intermediate epoch through the owner's other phone.
    const retired = (await lease(owner,otherPhone)).epoch;
    advanced(deleted.epoch,retired,'rules-key revocation');
    await db.exec('savepoint retired');
    await signIn(owner);
    await assert.rejects(value(rpc,[owner.id,phone]), {code:'42501'});
    await db.exec('rollback to retired');
    await key(owner,phone,'rules');
    const rotated = await lease(owner,phone);
    advanced(retired,rotated.epoch,'rules-key enrollment');
    await db.exec('commit');
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
});

test('switching authenticated owners fences the prior phone and keeps the owners’ epochs independent', async () => {
  const owner = await newOwner(), other = await newOwner();
  const phone = await enroll(owner), otherPhone = await enroll(other);
  const held = await lease(owner,phone), otherHeld = await lease(other,otherPhone);
  await signIn(other);
  try {
    await assert.rejects(value(rpc,[owner.id,phone]), {code:'42501'});
    await assert.rejects(value(rpc,[other.id,phone]), {code:'42501'});
  } finally {
    await db.exec('reset role');
  }
  await group(other,randomUUID(),['https://private.invalid']);
  advanced(otherHeld.epoch,(await lease(other,otherPhone)).epoch,'second owner edit');
  const reread = await lease(owner,phone);
  assert.equal(reread.epoch,held.epoch);
  assert.deepEqual(reread.groups,[]);
});
