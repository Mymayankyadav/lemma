// N160 (area 28): chat sends one short-lived command to one registered app
// device; the device reports delivered, then applied or rejected. PGlite only.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const owner='11111111-1111-1111-1111-111111111111';
const other='99999999-9999-9999-9999-999999999999';
const q=async(sql,values=[])=>(await db.query(sql,values)).rows;
const role=async(name)=>{
 await db.exec('reset role');
 await q("select set_config('test.uid','',false)");
 await q("select set_config('request.jwt.claims','',false)");
 if(name)await db.exec('set role '+name);
};
const as=async(id)=>{
 await db.exec('reset role');
 await q("select set_config('request.jwt.claims','',false)");
 await q("select set_config('test.uid',$1,false)",[id]);
 await db.exec('set role authenticated');
};
let n=0;
const env=(operation,extra={})=>({operationId:'abababab-abab-4bab-8bab-'+String(++n).padStart(12,'0'),schemaVersion:1,resource:'device_commands',operation,...extra});
const run=async(payload)=>(await q('select public.device_commands_command($1::jsonb) r',[JSON.stringify(payload)]))[0].r;
const viaMcp=async(user,payload)=>{await role('service_role');try{return (await q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) r',[user,'claude',JSON.stringify(payload)]))[0].r}finally{await role(null)}};
const register=async(key,label,platform='web')=>(await q('select public.register_app_device($1,$2,$3) r',[key,label,platform]))[0].r;
const forDevice=async(id)=>(await q('select * from public.device_commands_for($1)',[id]));
const report=async(id,stage,reason=null)=>(await q('select public.device_command_report($1,$2,$3) r',[id,stage,reason]))[0].r;
const row=async(id)=>(await q('select * from public.device_commands where id=$1',[id]))[0];
const send=(device,kind,payload,extra={})=>env('send',{patch:{device_id:device,kind,payload,...extra}});
const approvalMigration = '20261218030100_os_l40_app_device_approval_keys.sql';
const phoneKey = 'phone-key-0001';
// Compressed P-256 generator and twice the generator with an even y coordinate.
const p256 = hex => 'p256v1:' + Buffer.from(hex, 'hex').toString('base64url');
const key1 = p256('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
const key2 = p256('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978');
const enroll = async (deviceId, deviceKey, approvalKey, revision) => (await q(
 'select public.register_app_device_approval($1, $2, $3, $4) receipt',
 [deviceId, deviceKey, approvalKey, revision],
))[0].receipt;
const approvals = () => q(`select id as enrollment_id, device_id, approval_key, revision::int as revision,
  to_jsonb(created_at) as created_at, to_jsonb(retired_at) as retired_at
 from public.app_device_approval_keys order by device_id, revision`);
const devicesFor = async user => {
 await role('service_role');
 try {
  return (await q("select public.mcp_read($1::uuid,'devices','{}') r", [user]))[0].r;
 } finally {
  await role(null);
 }
};
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
  create schema auth;create schema extensions;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql as $auth$
   select coalesce(
    nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb ->> 'sub','')::uuid,
    nullif(current_setting('test.uid',true),'')::uuid)
  $auth$;
  create function extensions.gen_random_bytes(n int) returns bytea language sql
   as $bytes$select decode(repeat('00',n),'hex')$bytes$;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;`);
 await db.exec(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&!x.includes('_storage')).sort();
 assert.ok(files.some(x=>x.endsWith('_n160_device_commands.sql')));
 assert.ok(files.includes(approvalMigration), 'OS-L40 migration must be applied');
 for (const file of files) {
  const sql = await readFile(new URL(file, dir), 'utf8');
  if (file !== approvalMigration) {
   await db.exec(sql);
   continue;
  }
  // Model Supabase's default privileges when the approval table and RPC are created.
  await db.exec(`
   alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
   alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
   ${sql}
   alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
   alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;
  `);
 }
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 await q('insert into public.settings(user_id,connector_secret) values($1,$2)',[owner,'1'.repeat(48)]);
 await q('insert into public.settings(user_id,connector_secret) values($1,$2)',[other,'2'.repeat(48)]);

 // Registration is idempotent per device key and owner-only; browsers have no direct write.
 await as(owner);
 await assert.rejects(q("insert into public.app_devices(device_key,label,platform) values('abcdefgh1','x','web')"),/permission denied/);
 await assert.rejects(q("insert into public.device_commands(device_id,kind,payload,expires_at) values(gen_random_uuid(),'open','{}',now())"),/permission denied/);
 const phone=await register(phoneKey,'Pixel','android');
 assert.equal((await register(phoneKey,'Pixel','android')).id,phone.id);
 const laptop=await register('laptop-key-001','Laptop');
 assert.notEqual(laptop.id,phone.id);
 await as(other);
 const theirs=await register(phoneKey,'Their phone');
 assert.notEqual(theirs.id,phone.id,'device keys are per owner');
 await as(owner);

 // Chat reads the devices, then sends. The MCP bridge reaches the same command.
 const devices=await devicesFor(owner);
 assert.deepEqual(devices.devices.map(d=>d.label).sort(),['Laptop','Pixel']);
 assert.ok(!JSON.stringify(devices).includes('Their phone'));

 // Enrollment requires a JWT owner and the existing device's registration key.
 await db.exec("set time zone 'UTC'");
 const stale = /stale approval enrollment/;
 const wrongDevice = /Device not found or device key does not match/;
 const [rpcConfig] = await q(`select prosecdef as definer, 'search_path=""' = any(proconfig) as empty_path
  from pg_proc where oid = 'public.register_app_device_approval(uuid,text,text,bigint)'::regprocedure`);
 assert.deepEqual(rpcConfig, { definer: true, empty_path: true });
 await role('authenticated');
 await assert.rejects(enroll(phone.id, phoneKey, key1, 1), /Authenticated owner required/);
 for (const caller of ['anon', 'service_role']) {
  await role(caller);
  await q("select set_config('test.uid',$1,false)", [owner]);
  await assert.rejects(enroll(phone.id, phoneKey, key1, 1),
   { code: '42501', message: /permission denied for function register_app_device_approval/ }, caller);
 }
 await as(owner);
 await assert.rejects(enroll(phone.id, 'laptop-key-001', key1, 1), wrongDevice);
 await assert.rejects(enroll(phone.id, null, key1, 1), wrongDevice);
 await assert.rejects(enroll(theirs.id, phoneKey, key1, 1), wrongDevice);
 await assert.rejects(enroll(phone.id, phoneKey, key1, 2), stale);
 await assert.rejects(enroll(phone.id, phoneKey, key1, 0), stale);
 await assert.deepEqual(await approvals(), []);

 const first = await enroll(phone.id, phoneKey, key1, 1);
 assert.deepEqual(first, {
  enrollment_id: first.enrollment_id, device_id: phone.id, approval_key: key1,
  revision: 1, created_at: first.created_at,
 });
 assert.ok(first.enrollment_id && first.enrollment_id !== phone.id);
 assert.ok(Number.isFinite(Date.parse(first.created_at)));
 assert.deepEqual(await approvals(), [{ ...first, retired_at: null }]);
 await db.exec("set time zone 'Asia/Kolkata'");
 assert.deepEqual(await enroll(phone.id, phoneKey, key1, 1), first, 'first receipt replays exactly');
 await db.exec("set time zone 'UTC'");
 await assert.rejects(enroll(phone.id, 'laptop-key-001', key1, 1), wrongDevice, 'retry checks the device key');
 await assert.rejects(enroll(phone.id, phoneKey, key2, 1), stale, 'same revision with a different key');
 await assert.rejects(enroll(phone.id, phoneKey, key2, 3), stale, 'skipped revision');
 await assert.rejects(enroll(phone.id, phoneKey, key2, null), stale);
 for (const malformed of [
  key2.slice(0, -1),
  key2 + '=',
  key2.slice(0, -1) + '+',
  key2 + '\n',
  p256('04' + '00'.repeat(32)),
  p256('02' + '00'.repeat(31) + '01'), // x = 1 has no point on P-256.
  p256('02ffffffff00000001000000000000000000000000ffffffffffffffffffffffff'), // x = p.
  key2.replace('p256v1:', 'p256v2:'),
 ]) {
  await assert.rejects(enroll(phone.id, phoneKey, malformed, 2), { code: '23514' }, malformed);
 }
 await assert.rejects(enroll(phone.id, phoneKey, null, 2), { code: '23502' });
 assert.deepEqual(await approvals(), [{ ...first, retired_at: null }], 'failed rotations preserve the active key');

 const second = await enroll(phone.id, phoneKey, key2, 2);
 assert.deepEqual(second, {
  enrollment_id: second.enrollment_id, device_id: phone.id, approval_key: key2,
  revision: 2, created_at: second.created_at,
 });
 assert.notEqual(second.enrollment_id, first.enrollment_id);
 const rotated = await approvals();
 assert.equal(rotated.length, 2);
 assert.ok(Date.parse(rotated[0].retired_at) >= Date.parse(first.created_at));
 assert.deepEqual(rotated, [{ ...first, retired_at: rotated[0].retired_at }, { ...second, retired_at: null }]);
 await assert.rejects(enroll(phone.id, phoneKey, key1, 1), stale, 'retired revision cannot replay');
 assert.deepEqual(await enroll(phone.id, phoneKey, key2, 2), second, 'rotated receipt replays exactly');
 assert.deepEqual(await approvals(), rotated, 'retry preserves both rows');

 await as(other);
 await assert.deepEqual(await approvals(), []);
 await assert.rejects(enroll(phone.id, phoneKey, key2, 2), wrongDevice, 'retry checks the owner');
 const theirApproval = await enroll(theirs.id, phoneKey, key1, 1);
 assert.deepEqual(await approvals(), [{ ...theirApproval, retired_at: null }]);
 await as(owner);
 assert.deepEqual(await approvals(), rotated, 'owner sees only their active and retired keys');

 const insertApproval = `insert into public.app_device_approval_keys
  (user_id, device_id, approval_key, revision, retired_at) values($1, $2, $3, $4, $5)`;
 const tableDenied = { code: '42501', message: /permission denied for table app_device_approval_keys/ };
 for (const caller of ['anon', 'authenticated']) {
  if (caller === 'anon') await role('anon');
  else await as(owner);
  await assert.rejects(q(insertApproval, [owner, phone.id, key1, 3, new Date()]), tableDenied, caller + ' insert');
  await assert.rejects(q('update public.app_device_approval_keys set retired_at = now()'), tableDenied, caller + ' update');
  await assert.rejects(q('delete from public.app_device_approval_keys'), tableDenied, caller + ' delete');
  await assert.rejects(q('truncate public.app_device_approval_keys'), tableDenied, caller + ' truncate');
 }
 await role(null);
 const retiredAt = new Date();
 await assert.rejects(q(insertApproval, [owner, phone.id, key1, 3, null]), { code: '23505' }, 'one active key per device');
 await assert.rejects(q(insertApproval, [owner, phone.id, key2, 1, retiredAt]), { code: '23505' }, 'revisions are unique per device');
 await assert.rejects(q(insertApproval, [other, phone.id, key1, 3, retiredAt]), { code: '23503' }, 'device and key owner must match');
 await assert.rejects(q(insertApproval, [owner, phone.id, key1, 0, retiredAt]), { code: '23514' }, 'revisions must be positive');
 await assert.rejects(q(insertApproval, [owner, phone.id, 'invalid', 3, retiredAt]), { code: '23514' }, 'table enforces key format');

 assert.deepEqual(await devicesFor(owner), devices, 'approval enrollment leaves discovery identical');
 await assert.rejects(viaMcp(owner, send(second.enrollment_id, 'open', { screen: 'today' })), /Device not found/);
 await as(owner);
 assert.deepEqual(await forDevice(second.enrollment_id), [], 'enrollment is not a polling target');
 const open=send(phone.id,'open',{screen:'review'});
 const sent=await viaMcp(owner,open);
 assert.equal(sent.status,'ok');assert.equal(sent.actionNo,null);
 assert.deepEqual(await viaMcp(owner,open),sent,'replay');
 assert.equal((await viaMcp(owner,{...open,patch:{...open.patch,payload:{screen:'today'}}})).status,'conflict');
 await role(null);
 assert.equal((await row(sent.command_id)).source,'claude');
 await as(owner);

 // Validation.
 const bad=async(payload,re)=>assert.rejects(run(payload),re);
 await bad(send(phone.id,'open',{screen:'secrets'}),/Unknown screen/);
 await bad(send(phone.id,'open',{}),/exactly one of screen or record/);
 await bad(send(phone.id,'open',{screen:'today',record:{type:'task',id:'11111111-1111-1111-1111-111111111111'}}),/exactly one/);
 await bad(send(phone.id,'open',{record:{type:'user',id:'11111111-1111-1111-1111-111111111111'}}),/record needs/);
 await bad(send(phone.id,'open',{record:{type:'task',id:'nope'}}),/record needs/);
 await bad(send(phone.id,'timer',{action:'format_disk'}),/timer action/);
 await bad(send(phone.id,'timer',{action:'pause',intent:'x'}),/intent is only for start/);
 await bad(send(phone.id,'shell',{}),/kind must be/);
 await bad(send(theirs.id,'open',{screen:'today'}),/Device not found/);
 await bad(send(phone.id,'open',{screen:'today'},{expires_in_minutes:60}),/1\.\.10/);
 await bad(env('send',{patch:{device_id:phone.id,kind:'open',payload:{screen:'today'},user_id:other}}),/Unknown device command patch field/);
 const record=await run(send(laptop.id,'open',{record:{type:'task',id:'22222222-2222-4222-8222-222222222222'}}));
 assert.equal(record.status,'ok');

 // The device fetches, reports delivered then applied; each stage is visible to the owner.
 await as(owner);
 const mine=await forDevice(phone.id);
 assert.deepEqual(mine.map(c=>c.id),[sent.command_id]);
 const recoverable = await q('select * from public.device_commands_recoverable($1)', [phone.id]);
 assert.deepEqual(recoverable.map(c => c.id), [sent.command_id]);
 assert.equal((await forDevice(laptop.id)).length,1);
 assert.deepEqual((await report(sent.command_id,'delivered')),{status:'delivered',accepted:true});
 assert.equal((await forDevice(phone.id)).length,0,'a delivered command is not handed out twice');
 assert.deepEqual((await report(sent.command_id,'applied')),{status:'applied',accepted:true});
 const done=await row(sent.command_id);
 assert.equal(done.status,'applied');assert.ok(done.delivered_at&&done.applied_at);
 assert.deepEqual(await report(sent.command_id,'rejected','too late'),{status:'applied',accepted:false});
 await assert.rejects(report(sent.command_id,'done'),/stage must be/);
 await as(other);
 await assert.rejects(report(sent.command_id,'applied'),/not found/);
 assert.equal((await q('select count(*)::int n from public.device_commands'))[0].n,0);
 await as(owner);

 // A rejection carries its reason back to chat.
 const created=(await q('select public.study_command($1::jsonb) r',[JSON.stringify({schemaVersion:1,resource:'study_entries',operation:'create',operationId:crypto.randomUUID(),patch:{source:'timer',intent:'Target timer'}})]))[0].r;
 await q('select public.study_command($1::jsonb)',[JSON.stringify({schemaVersion:1,resource:'study_entries',operation:'start',operationId:crypto.randomUUID(),target:{id:created.changed[0].id},expectedVersion:1,patch:{}})]);
 const timer=await run(send(phone.id,'timer',{action:'pause'}));
 await report(timer.command_id,'delivered');
 await report(timer.command_id,'rejected','No timer is running');
 const rej=await row(timer.command_id);
 assert.equal(rej.status,'rejected');assert.equal(rej.reason,'No timer is running');

 // Commands expire and are never run late.
 const late=await run(send(phone.id,'open',{screen:'calendar'},{expires_in_minutes:1}));
 await role(null);
 await q("update public.device_commands set expires_at=now()-interval '1 second' where id=$1",[late.command_id]);
 await as(owner);
 assert.equal((await forDevice(phone.id)).length,0);
 assert.equal((await row(late.command_id)).status,'expired');
 assert.deepEqual(await report(late.command_id,'applied'),{status:'expired',accepted:false});

 // Cancel needs the current version; a stale one conflicts; a finished one cannot be cancelled.
 const waiting=await run(send(phone.id,'open',{screen:'tasks'}));
 assert.equal((await run(env('cancel',{target:{id:waiting.command_id},expectedVersion:9}))).status,'conflict');
 const cancelled=await run(env('cancel',{target:{id:waiting.command_id},expectedVersion:1}));
 assert.equal(cancelled.status,'ok');assert.equal((await row(waiting.command_id)).status,'cancelled');
 await assert.rejects(run(env('cancel',{target:{id:sent.command_id},expectedVersion:(await row(sent.command_id)).version})),/Only a waiting command/);
 assert.equal((await forDevice(phone.id)).length,0,'a cancelled command is not handed out');

 // At most 20 waiting commands per device.
 for(let i=0;i<19;i++)await run(send(laptop.id,'open',{screen:'today'}));
 await assert.rejects(run(send(laptop.id,'open',{screen:'today'})),/20 commands waiting/);
 console.log('N160 device commands: register, send, deliver, apply, reject, expire, cancel and owner boundary passed');

 await role(null);
 await q('delete from public.app_devices where id = $1', [phone.id]);
 assert.deepEqual(await approvals(), [{ ...theirApproval, retired_at: null }], 'device deletion cascades to both key revisions');

 // Use an owner with no action history for the deletion marker and Auth cascade.
 const deletedOwner = '22222222-2222-2222-2222-222222222222';
 await q('insert into auth.users(id) values($1)', [deletedOwner]);
 await as(deletedOwner);
 const deletedDevice = await register(phoneKey, 'Temporary phone', 'android');
 const unenrolledDevice = await register('phone-key-0002', 'Second temporary phone', 'android');
 const deletedApproval = await enroll(deletedDevice.id, phoneKey, key1, 1);
 assert.deepEqual(await approvals(), [{ ...deletedApproval, retired_at: null }]);
 await role('service_role');
 await q('select public.lemma_begin_account_delete($1)', [deletedOwner]);
 await as(deletedOwner);
 const deleting = { code: '42501', message: 'Account deletion is in progress' };
 await assert.rejects(enroll(deletedDevice.id, phoneKey, key2, 2), deleting);
 await assert.rejects(enroll(unenrolledDevice.id, 'phone-key-0002', key1, 1), deleting);
 assert.deepEqual(await approvals(), [{ ...deletedApproval, retired_at: null }]);
 await role(null);
 await q('delete from auth.users where id = $1', [deletedOwner]);
 assert.deepEqual(await q('select id from public.app_devices where id = $1', [deletedDevice.id]), []);
 assert.deepEqual(await approvals(), [{ ...theirApproval, retired_at: null }], 'owner deletion removes only their keys');
 console.log('OS-L40 device approval keys: enrollment, rotation, retry, access, constraints, cascades and device delivery passed');
}finally{await db.close()}
