// The SQL gate discovers tests/mcp/sql/*.mjs. Run the actual pgTAP files
// with psql, not a transcription of their assertions into JS. A disposable
// PostgreSQL 17 container has no published port or production credentials.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {verifyDriveChatLocks} from './fixtures/drive-chat-concurrency.mjs';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {authJwt} from './fixtures/auth-jwt.mjs';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';

const root=new URL('../../../',import.meta.url);
const container='lemma-os-l63-'+randomUUID();
const docker=(args,options={})=>execFileSync('docker',['--host=unix:///var/run/docker.sock',...args],
 {encoding:'utf8',timeout:180000,maxBuffer:32*1024*1024,...options});
const psqlArgs=['exec','-i',container,'psql','-XqAtw','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'];
const psql=input=>docker(psqlArgs,{input});
const fixture=`
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create table auth.users(id uuid primary key);
create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,
 oauth_client_id uuid,not_after timestamptz);
${authJwt}
create function auth.uid() returns uuid language sql stable as $uid$
 select coalesce(nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid,
  nullif(current_setting('test.uid',true),'')::uuid)
$uid$;
grant usage on schema auth to anon,authenticated,service_role;
grant execute on function auth.uid() to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
create extension pgcrypto with schema extensions;
${oauthProviderSchemaSql}
-- Minimal GoTrue/Storage platform objects; application migrations and pgTAP
-- are real. Storage metadata rows in SQL tests represent uploaded objects.
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),
 bucket_id text references storage.buckets(id),name text not null,owner_id text,
 created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),
 metadata jsonb,unique(bucket_id,name));
alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql as
 $$select (string_to_array($1,'/'))[1:cardinality(string_to_array($1,'/'))-1]$$;
create function storage.filename(text) returns text language sql as
 $$select (string_to_array($1,'/'))[cardinality(string_to_array($1,'/'))]$$;
`;
const suites=[
 ['os_l63_drive_tasks.sql',47],
 ['os_l63_drive_workspace.sql',65],
 ['os_l63_account_delete.sql',12],
 ['os_l64_drive_events.sql',38],
 ['os_l64_drive_decisions.sql',139],
 ['os_l64_security.sql',103],
 ['os_l65_chat.sql',50],
 ['os_l65_device_capabilities.sql',14],
 ['os_l65_private.sql',102],
 ['os_l65_task_reads.sql',40],
 ['os_l65_workspace_checks.sql',75],
 ['os_l67_question_bindings.sql',16],
];
let started=false;
try{
 docker(['run','--rm','--detach','--name',container,'-e','POSTGRES_PASSWORD=test-only','postgres:17']);
 started=true;
 // pgTAP is the spec's SQL test framework, not an application dependency.
 // Install it in the disposable fixture container; never modify a deployed DB.
 docker(['exec','--user','0',container,'apt-get','update'],{stdio:'inherit'});
 docker(['exec','--user','0',container,'apt-get','install','-y','--no-install-recommends','postgresql-17-pgtap'],{stdio:'inherit'});
 for(let attempt=0;;attempt++){
  const ready=docker(['exec',container,'sh','-c',
   'if [ "$(cat /proc/1/comm)" = postgres ] && pg_isready -U postgres >/dev/null; then printf ready; fi']).trim();
  if(ready==='ready')break;
  if(attempt===29)throw Error('OS-L63 disposable PostgreSQL did not start');
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 psql(fixture);
 const migrationDir=new URL('supabase/migrations/',root);
 const migrations=(await readdir(migrationDir)).filter(name=>name.endsWith('.sql')).sort();
 for(const [file] of suites)assert.ok(migrations.some(name=>name.endsWith('_'+file)),
  'Expected migration for '+file);
 const sql=await Promise.all(migrations.map(async name=>"\\echo Applying "+name+"\n"+await readFile(new URL(name,migrationDir),'utf8')));
 // One psql session replays the complete migration chain. Echo identifies
 // the exact failing migration without filtering or changing its SQL.
 const applied=psql(sql.join('\n'));
 console.log(applied.split('\n').filter(line=>line.startsWith('Applying ')).slice(-5).join('\n'));
 for(const [file,expected] of suites){
  const output=psql(await readFile(new URL('supabase/tests/'+file,root),'utf8'));
  console.log(file+'\n'+output);
  const lines=output.split('\n').map(line=>line.trim());
  assert.deepEqual(lines.filter(line=>/^1\.\.[0-9]+$/.test(line)),['1..'+expected],file+' plan');
  assert.ok(!lines.some(line=>/^not ok\b|^Bail out!|^# Looks like/i.test(line)),file+' has failing assertions');
  const assertions=lines.filter(line=>/^ok [0-9]+\b/.test(line));
  assert.deepEqual(assertions.map(line=>Number(/^ok ([0-9]+)/.exec(line)[1])),
   Array.from({length:expected},(_,i)=>i+1),file+' ran all assertions');
  assert.ok(!assertions.some(line=>/#\s*(?:SKIP|TODO)\b/i.test(line)),file+' has no skipped assertions');
  console.log('PASS '+file+' '+expected+'/'+expected);
 }
 await verifyDriveChatLocks(input=>docker(psqlArgs,{input,timeout:15_000}),
  ()=>spawn('docker',['--host=unix:///var/run/docker.sock',...psqlArgs],{timeout:35_000}));
}finally{
 if(started)docker(['stop',container]);
}
// These regressions also run in the SQL job, independently of affected-file
// selection in the unit gate.
const nodeTests=[
 'tests/mcp/drive/events.test.mjs',
 'tests/mcp/drive/records.test.mjs','tests/mcp/drive/workspace.test.mjs',
 'tests/node/drive-workspace-cleanup.test.mjs','tests/node/account-delete-drive.test.mjs',
].map(path=>fileURLToPath(new URL(path,root)));
execFileSync(process.execPath,['--import','tsx','--test',...nodeTests],{stdio:'inherit',timeout:120000});
