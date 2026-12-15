import {readFile} from 'node:fs/promises';
import {browserSafetyMigrations,securityMigrations} from '../../fixtures/security/migrations.mjs';

const root = new URL('../../../',import.meta.url);
const migration = 'supabase/migrations/20261222061800_cobrowse_01_captures.sql';
const pgliteModule = process.env.PGLITE_MODULE || '@electric-sql/pglite';
const {PGlite} = await import(pgliteModule);
const {pgcrypto} = await import(new URL('./contrib/pgcrypto.js',import.meta.resolve(pgliteModule)));
const db = new PGlite({extensions:{pgcrypto}});
const read = file => readFile(new URL(file,root),'utf8');
const initialInbox = /^create view public\.inbox_items_v\b[\s\S]*?^grant select on public\.inbox_items_v to authenticated;/m
  .exec(await read('supabase/migrations/20261218005700_money_08_chat_and_execution.sql'))?.[0];
if (!initialInbox) throw new Error('Missing original Life inbox view');

// PGlite uses a fresh in-process database and reports a loopback client address.
// Adapt the disposable fixture guard and expand its psql includes.
const fixtureRoot = new URL('tests/mcp/sql/fixtures/life/',root);
async function lifeFixture(file) {
  const source = (await readFile(new URL(file,fixtureRoot),'utf8'))
    .replace('inet_client_addr() is not null',"inet_client_addr() not in ('127.0.0.1'::inet,'::1'::inet)")
    .replace("current_database() !~ '^lemma_os_f1_test(_[0-9a-f]{32})?$'","current_database() <> 'postgres'");
  const sql = [];
  for (const line of source.split('\n')) {
    if (line.startsWith('\\ir ')) {
      const include = line.slice(4);
      sql.push(include === 'original-inbox-view.sql' ? initialInbox : await readFile(new URL(include,fixtureRoot),'utf8'));
    } else if (!line.startsWith('\\set ')) sql.push(line);
  }
  await execute(file,sql.join('\n'));
}

async function execute(file,sql) {
  try { await db.exec(sql); }
  catch (error) {
    throw new Error(`${file}: ${error.message}${error.where ? '\n'+error.where : ''}`);
  }
}

try {
  await db.exec(`create schema extensions; create extension pgcrypto with schema extensions;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,created_at timestamptz,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;`);
  await lifeFixture('owner.sql');
  await lifeFixture('inbox.sql');
  const migrations = [
    'supabase/migrations/20261218022600_life_03_data.sql',
    'supabase/migrations/20261218022700_life_04_memory_inbox.sql',
    'supabase/migrations/20261218022800_life_02_devices.sql',
    'supabase/migrations/20261218022900_life_08_browser.sql',
    'supabase/migrations/20261218023000_life_05_capture.sql',
    'supabase/migrations/20261218023100_life_09_collections.sql',
    ...securityMigrations,
    ...browserSafetyMigrations,
    ...['site_access','site_access_requests','site_access_owner','site_access_relay','site_access_results','site_access_audit']
      .map((name,index) => `supabase/migrations/2026121803380${index}_os_l38_${name}.sql`),
    migration,
    'supabase/migrations/20261223209101_bug2091_scroll_handover.sql',
    'supabase/migrations/20261223209401_bug2094_site_access.sql',
    'supabase/migrations/20261223214504_os_l59_owner_message.sql',
    'supabase/migrations/20261223214505_os_l59_owner_message_delivery.sql',
    'supabase/migrations/20261224000107_os_f11_companion_carrier.sql',
    'supabase/migrations/20261224000108_os_f11_question_delivery.sql',
    'supabase/migrations/20261224000109_os_f11_turn_tabs.sql',
    'supabase/tests/cobrowse_01.sql',
  ];
  for (const file of migrations) await execute(file,await read(file));
  console.log('OS-L46 co-browsing SQL assertions passed');
} finally {
  await db.close();
}
