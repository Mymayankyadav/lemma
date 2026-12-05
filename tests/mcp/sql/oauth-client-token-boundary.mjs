import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const {pgcrypto} = await import('@electric-sql/pglite/contrib/pgcrypto');
const db = new PGlite({extensions:{pgcrypto}});
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const owner = randomUUID();
const browser = {role:'authenticated', sub:owner};
const client = {...browser, client_id:randomUUID()};
const forbidden = {code:'42501', message:'OAuth client tokens must use the MCP gateway'};
const checkRequest = () => query('select lemma_oauth.check_data_request()');

// Mirror PostgREST's verified claims and role for each request transaction.
async function asRequest(claims, run, method = 'GET', path = '/') {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${claims.role}`);
    await query(`select set_config('request.jwt.claims', $1, true),
      set_config('request.method', $2, true), set_config('request.path', $3, true)`, [JSON.stringify(claims), method, path]);
    return await run();
  } finally {
    await db.exec('rollback');
  }
}

async function dataApiGrants() {
  // These are effective privileges including PUBLIC, inherited and column grants.
  const relations = await query(`
    select '/' || c.relname as path, c.relkind as kind, access.method
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('GET','SELECT'), ('POST','INSERT'), ('PATCH','UPDATE'), ('DELETE','DELETE')) as access(method, privilege)
    where n.nspname = 'public' and c.relkind in ('r','p','v','m','f')
      and case when access.privilege = 'DELETE'
        then has_table_privilege('authenticated', c.oid, access.privilege)
        else has_any_column_privilege('authenticated', c.oid, access.privilege)
      end
    order by path, method`);
  const functions = await query(`
    select '/rpc/' || p.proname as path, p.oid::regprocedure::text as signature, p.prosecdef, access.method
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    cross join (values ('GET'), ('POST')) as access(method)
    where n.nspname = 'public' and p.prokind = 'f'
      and (access.method = 'POST' or p.provolatile <> 'v')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
    order by signature, method`);
  return {relations, functions};
}

try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions; create schema storage;
    create table auth.users(id uuid primary key);
    ${authJwt}
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create extension pgcrypto with schema extensions;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text, name text, owner_id text, created_at timestamptz default now(), metadata jsonb,
      primary key(bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, service_role;
    grant select, insert, update, delete on storage.objects to authenticated, service_role;
    create function storage.foldername(value text) returns text[] language sql immutable as $$
      select (string_to_array(value,'/'))[1:cardinality(string_to_array(value,'/'))-1] $$;
    create function storage.filename(value text) returns text language sql immutable as $$
      select (string_to_array(value,'/'))[cardinality(string_to_array(value,'/'))] $$;`);
  await db.exec(oauthProviderSchemaSql);

  const dir = new URL('../../../supabase/migrations/', import.meta.url);
  for (const migration of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()) {
    try {
      await db.exec(await readFile(new URL(migration, dir), 'utf8'));
    } catch (error) {
      throw new Error(`Applying ${migration}: ${error.message}`, {cause:error});
    }
  }

  // Added after all migrations, these must be covered without editing the guard.
  // The table has a column-only grant, the view runs with owner permissions,
  // and the SECURITY DEFINER RPC inherits its EXECUTE grant from PUBLIC.
  await db.exec(`create table public.oauth_probe_table (id integer, private_value text);
    revoke all on public.oauth_probe_table from authenticated;
    grant select(id) on public.oauth_probe_table to authenticated;
    insert into public.oauth_probe_table values (1, 'fixture');
    create view public.oauth_probe_view as select id from public.oauth_probe_table;
    create function public.oauth_probe_rpc() returns bigint language sql stable security definer set search_path = ''
      as $$ select count(*) from public.oauth_probe_table $$;`);

  const {relations, functions} = await dataApiGrants();
  assert(relations.some(({path, method}) => path === '/oauth_probe_table' && method === 'GET'), 'Column ACL was not inventoried');
  assert(relations.some(({path, kind}) => path === '/oauth_probe_view' && kind === 'v'), 'View ACL was not inventoried');
  assert(functions.some(({path, prosecdef}) => path === '/rpc/oauth_probe_rpc' && prosecdef), 'Definer RPC ACL was not inventoried');

  // PostgREST runs this SQL gate before dispatch and before any object-specific
  // checks. Browser path assertions leave each resource's existing rules in place.
  for (const {path, method, signature} of [...relations, ...functions]) {
    const request = `${method} ${signature ?? path}`;
    await assert.rejects(asRequest(client, checkRequest, method, path), forbidden, `OAuth boundary missing for ${request}`);
    await assert.doesNotReject(asRequest(browser, checkRequest, method, path), `App session refused for ${request}`);
  }
  await asRequest({...browser, user_metadata:{client_id:'profile-field'}}, async () => {
    await checkRequest();
    assert.deepEqual(await query('select id from public.oauth_probe_table'), [{id:1}]);
    assert.deepEqual(await query('select * from public.oauth_probe_view'), [{id:1}]);
    assert.equal(Number((await query('select public.oauth_probe_rpc() as count'))[0].count), 1);
  });
  await assert.rejects(asRequest({...browser, client_id:null}, checkRequest), forbidden);
  await assert.doesNotReject(asRequest({...client, role:'service_role'}, checkRequest));
  await assert.doesNotReject(asRequest({role:'anon'}, checkRequest));

  await query('insert into auth.users values ($1)', [owner]);
  const existing = `${owner}/existing.pdf`;
  const upload = `${owner}/new.pdf`;
  const renamed = `${owner}/renamed.pdf`;
  const insertObject = name => query("insert into storage.objects(bucket_id, name) values ('sources', $1) returning name", [name]);
  const storageRows = () => query("select name from storage.objects where bucket_id = 'sources' order by name");
  const rename = () => query('update storage.objects set name = $1 where name = $2 returning name', [renamed, existing]);
  const remove = name => query('delete from storage.objects where name = $1 returning name', [name]);
  await insertObject(existing);
  for (const claims of [client, {...browser, client_id:null}]) {
    await asRequest(claims, async () => {
      assert.deepEqual(await storageRows(), [], 'OAuth clients must not list or read objects');
      assert.deepEqual(await rename(), [], 'OAuth clients must not rename or overwrite objects');
      assert.deepEqual(await remove(existing), [], 'OAuth clients must not delete objects');
      await assert.rejects(insertObject(upload), {code:'42501'}, 'OAuth clients must not upload objects');
    });
  }
  for (const claims of [browser, {...client, role:'service_role'}]) {
    await asRequest(claims, async () => {
      assert.deepEqual(await storageRows(), [{name:existing}]);
      assert.deepEqual(await insertObject(upload), [{name:upload}]);
      assert.deepEqual(await rename(), [{name:renamed}]);
      assert.deepEqual(await remove(renamed), [{name:renamed}]);
    });
  }

  console.log(`PASS OS-L15b PostgREST gate: ${relations.length} relation grants and ${functions.length} RPC signatures/methods; Storage CRUD`);
} finally {
  await db.close();
}
