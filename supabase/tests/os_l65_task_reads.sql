begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(40);
-- A real chat-created task, verified phone seat and explicit site approval.
-- Native SQL tests enter after signature verification; the signed service
-- fixture separately exercises the device frame and public read end to end.
create temp table seat as select gen_random_uuid() owner_id,gen_random_uuid() client_id,
 gen_random_uuid() device_id,gen_random_uuid() auth_id,gen_random_uuid() oauth_id,
 gen_random_uuid() chat_id,gen_random_uuid() session_id,gen_random_uuid() grant_id,gen_random_uuid() request_id,
 gen_random_uuid() attach_id,null::text task_ref;
insert into auth.users(id) select owner_id from seat;
insert into auth.oauth_clients(id) select oauth_id from seat;
insert into auth.sessions(id,user_id,oauth_client_id)
 select chat_id,owner_id,oauth_id from seat union all select auth_id,owner_id,null from seat;
insert into public.life_policy(user_id,enabled) select owner_id,true from seat;
insert into public.life_clients(user_id,id,oauth_client_id,label,status)
 select owner_id,client_id,oauth_id,'Main','active' from seat;
insert into public.settings(user_id,flags) select owner_id,'{"driveTasks":true}' from seat;
insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
 select owner_id,request_id,client_id,'life.browser',900,0,now(),now()+interval '5 minutes','approved',clock_timestamp() from seat;
insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
 select owner_id,grant_id,client_id,request_id,'life.browser',0,now(),now()+interval '15 minutes' from seat;
insert into public.app_devices(user_id,id,device_key,platform,label)
 select owner_id,device_id,'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M','android','Fixture' from seat;
do $$ declare f seat; begin
 select * into strict f from seat;
 perform set_config('request.jwt.claims',jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
  'role','authenticated','aud','authenticated','is_anonymous',false,'sub',f.owner_id,'session_id',f.auth_id)::text,true);
 perform public.life_register_device_key(f.device_id,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M');
end $$;
insert into public.life_browser_sessions(user_id,id,device_id,client_id,generation,mode,state,task,expires_at)
 select owner_id,session_id,device_id,client_id,0,'drive','active','Task read',now()+interval '10 minutes' from seat;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version) select owner_id,session_id,1 from seat;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
 select owner_id,session_id,client_id,'life.browser',grant_id,1 from seat;
insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
 select owner_id,attach_id,client_id,grant_id,'life.browser','served' from seat;
insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome,session_id)
 select owner_id,attach_id,'browser_read','attach','done',session_id from seat;
insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,
 scope,grant_id,attachment_version,tool,operation,released_at)
 select owner_id,attach_id,gen_random_uuid(),session_id,client_id,chat_id,'life.browser',grant_id,1,
 'browser_read','attach',clock_timestamp() from seat;
select public.drive_report_capabilities(owner_id,auth_id,device_id,k.id,gen_random_uuid(),clock_timestamp(),
 array['tab_profiles_v1','drive_task_v1']) from seat join public.life_device_keys k on k.user_id=owner_id;
select gen_random_uuid() create_key \gset
select public.drive_chat_admit(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+300,:'create_key',
 'drive_task','create',true) from seat;
update seat set task_ref=public.drive_chat_create(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+300,
 :'create_key','Task','Read the assigned page',null)->>'task_ref';
insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision)
 select owner_id,device_id,'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',1 from seat returning id enrollment \gset
select jsonb_build_object('task',task_ref,'domain','lemma.drive-device.v1','device_id',device_id,
 'key_id',public.drive_device_authority(owner_id,auth_id,device_id,null)->>'keyId','expires_at',now()+interval '2 minutes')
 statement from seat \gset
select public.drive_phone_action(owner_id,auth_id,:'statement'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'action','session_start','args',jsonb_build_object('generation',0,'browser_session_ref',session_id))) from seat;
select '{"profile":"private","site":"https://apply.example.org","tab_version":1,"frame":"top","field":"page",
 "recipient":"https://apply.example.org"}'::jsonb snapshot \gset
select public.drive_phone_action(owner_id,auth_id,:'statement'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'action','tab','args',jsonb_build_object('generation',1,'tab_ref','t1','snapshot',:'snapshot'::jsonb))) from seat;
select jsonb_build_object('domain','drive-participant-v1','action','grant_scope','statement_id',gen_random_uuid(),
 'expires_at',clock_timestamp()+interval '2 minutes','task',t.ref,'generation',t.generation,'device_id',device_id,
 'key_id',public.drive_device_authority(owner_id,auth_id,device_id,:'enrollment')->>'keyId','enrollment_id',:'enrollment',
 'ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),
 'scope',jsonb_build_object('resource','site','resource_ref',session_id,'site','https://apply.example.org','access','read_page'))
 approval from seat,lemma_life.drive_tasks t join lemma_life.drive_task_participants p on p.task_id=t.id
 where t.ref=task_ref and p.role='main' \gset
select public.drive_owner_apply(owner_id,auth_id,:'approval') from seat;

create function pg_temp.task_read(overrides jsonb default '{}') returns jsonb language plpgsql as $$
declare f seat; answer jsonb;
begin
 select * into strict f from seat;
 set local role service_role;
 answer:=public.drive_chat_browser_read(f.owner_id,coalesce((overrides->>'client')::uuid,f.oauth_id),
  coalesce((overrides->>'auth_session')::uuid,f.chat_id),extract(epoch from now())::bigint+300,gen_random_uuid(),
  coalesce((overrides->>'session')::uuid,f.session_id),coalesce(overrides->>'op','next'),
  coalesce(overrides->>'task',f.task_ref),coalesce((overrides->>'generation')::int,1));
 reset role;
 return answer;
exception when others then reset role; raise;
end $$;
create function pg_temp.task_codes(overrides jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_array(pg_temp.task_read(overrides||'{"op":"next"}'::jsonb)->>'code',
  pg_temp.task_read(overrides||'{"op":"tabs"}'::jsonb)->>'code')
$$;
create function pg_temp.observe_tab(tab text,site text,approve boolean default true,profile text default 'private')
returns void language plpgsql as $$
declare f seat; t lemma_life.drive_tasks; p lemma_life.drive_task_participants; enrollment uuid; reply jsonb;
begin
 select * into strict f from seat;
 reply:=public.drive_phone_action(f.owner_id,f.auth_id,jsonb_build_object('task',f.task_ref,'domain','lemma.drive-device.v1',
  'device_id',f.device_id,'key_id',public.drive_device_authority(f.owner_id,f.auth_id,f.device_id,null)->>'keyId',
  'expires_at',clock_timestamp()+interval '2 minutes','statement_id',gen_random_uuid(),'action','tab',
  'args',jsonb_build_object('generation',1,'tab_ref',tab,'snapshot',jsonb_build_object('profile',profile,'tab_version',1,
   'site',site,'frame','private_frame','field','private_field','recipient','recipient_fixture'))));
 if reply is distinct from 'true'::jsonb then raise exception 'Fixture observation refused'; end if;
 if approve then
  select * into strict t from lemma_life.drive_tasks where ref=f.task_ref;
  select * into strict p from lemma_life.drive_task_participants where task_id=t.id and role='main';
  select id into strict enrollment from public.app_device_approval_keys where device_id=f.device_id;
  reply:=public.drive_owner_apply(f.owner_id,f.auth_id,jsonb_build_object('domain','drive-participant-v1','action','grant_scope',
   'statement_id',gen_random_uuid(),'expires_at',clock_timestamp()+interval '2 minutes','task',t.ref,'generation',t.generation,
   'device_id',f.device_id,'key_id',public.drive_device_authority(f.owner_id,f.auth_id,f.device_id,enrollment)->>'keyId',
   'enrollment_id',enrollment,'ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),
   'scope',jsonb_build_object('resource','site','resource_ref',f.session_id,'site',site,'access','read_page')));
  if reply->>'accepted' is distinct from 'true' then raise exception 'Fixture approval refused'; end if;
 end if;
end $$;
select ok(has_function_privilege('service_role','public.drive_chat_browser_read(uuid,uuid,uuid,bigint,uuid,uuid,text,text,integer)','EXECUTE')
 and not has_function_privilege('anon','public.drive_chat_browser_read(uuid,uuid,uuid,bigint,uuid,uuid,text,text,integer)','EXECUTE')
 and not has_function_privilege('authenticated','public.drive_chat_browser_read(uuid,uuid,uuid,bigint,uuid,uuid,text,text,integer)','EXECUTE'),
 'Design 8: only the service role may read a task continuation');
select is(public.drive_chat_browser_read(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+300,
 gen_random_uuid(),session_id,'next',task_ref,1)->>'code','denied','Design 8: another role fails closed') from seat;
select is(pg_temp.task_read(),jsonb_build_object('value',jsonb_build_object('status','done','session',session_id,
 'untrusted',true,'payload',jsonb_build_object('kind','ack'))),'Design 8: a current task next reads an empty continuation') from seat;
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload}',
 '{"kind":"tabs","tabs":[{"tab_ref":"t1","title":"https://apply.example.org"}]}'::jsonb,
 'Design 8: task tabs returns the exact signed origin label and no page fields');
savepoint inventory;
select pg_temp.observe_tab('t2','https://study.example.org',true,'personal');
select pg_temp.observe_tab('t3','https://ungranted.example.org',false);
select is(pg_temp.task_read('{"op":"tabs"}')->>'code','denied',
 'Design 8: inventory is refused while the current tab lacks a site grant');
select pg_temp.observe_tab('t4','https://expired.example.org');
update lemma_life.drive_task_transient set expires=clock_timestamp()-interval '1 second' where category='tab' and tab_ref='t4';
select pg_temp.observe_tab('t1','https://apply.example.org',false);
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}',
 '[{"tab_ref":"t1","title":"https://apply.example.org"},{"tab_ref":"t2","title":"https://study.example.org"}]'::jsonb,
 'Design 8: current tab comes first, followed by granted non-expired tabs with either profile');
savepoint two_tabs;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where ref in
 (select ref from lemma_life.drive_task_transient where category='scope' and tab_ref='t2');
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}',
 '[{"tab_ref":"t1","title":"https://apply.example.org"}]'::jsonb,
 'Design 8: revoking a background tab grant removes only that tab');
rollback to two_tabs;
update lemma_life.drive_task_transient set expires=clock_timestamp()-interval '1 second' where category='scope' and tab_ref='t2';
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}',
 '[{"tab_ref":"t1","title":"https://apply.example.org"}]'::jsonb,
 'Design 8: an expired background site scope is not an inventory grant');
rollback to two_tabs;
select public.drive_task_tab(owner_id,task_ref,1,'t2',null) from seat;
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}',
 '[{"tab_ref":"t1","title":"https://apply.example.org"}]'::jsonb,
 'Design 8: a signed tab close removes its observation and grant scope');
rollback to two_tabs;
select pg_temp.observe_tab('oldtab','https://old.example.org');
select pg_temp.observe_tab('t1','https://apply.example.org',false);
update lemma_life.drive_task_transient set generation=0 where category='tab' and tab_ref='oldtab';
select public.drive_task_create(owner_id,'Other task','Unrelated inventory',null,now()+interval '1 day') other_task from seat \gset
insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
 select (select id from lemma_life.drive_tasks where ref=:'other_task'),1,tab_ref,'tab',ref,payload,expires
 from lemma_life.drive_task_transient where category='tab' and tab_ref='t2';
select is(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}',
 '[{"tab_ref":"t1","title":"https://apply.example.org"},{"tab_ref":"t2","title":"https://study.example.org"}]'::jsonb,
 'Design 8: another task or generation never contributes a tab with a matching site grant');
rollback to two_tabs;
do $$ begin for i in 1..20 loop
 perform pg_temp.observe_tab('tab'||lpad(i::text,2,'0'),'https://study.example.org');
end loop; end $$;
select pg_temp.observe_tab('t1','https://apply.example.org',false);
select is(jsonb_array_length(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}'),20,
 'Design 8: task inventory is bounded to twenty entries');
select is((select jsonb_agg(x->>'tab_ref') from jsonb_array_elements(pg_temp.task_read('{"op":"tabs"}')#>'{value,payload,tabs}') x),
 '["t1","t2","tab01","tab02","tab03","tab04","tab05","tab06","tab07","tab08","tab09","tab10","tab11","tab12","tab13","tab14","tab15","tab16","tab17","tab18"]'::jsonb,
 'Design 8: the bounded inventory keeps current first then exact tab-ref order');
rollback to two_tabs;
select pg_temp.observe_tab('tab:private','https://study.example.org');
select is(pg_temp.task_read('{"op":"tabs"}')->>'code','refused',
 'Design 8: an unrepresentable signed reference is refused without renaming it');
rollback to two_tabs;
select pg_temp.observe_tab('t5','https://'||repeat('a',60)||'.'||repeat('b',60)||'.example.org');
select is(pg_temp.task_read('{"op":"tabs"}')->>'code','refused',
 'Design 8: an origin that exceeds the existing label bound is refused without shortening it');
select is((select payload->>'site' from lemma_life.drive_task_transient where category='tab' and tab_ref='t5'),
 'https://'||repeat('a',60)||'.'||repeat('b',60)||'.example.org',
 'Design 8: the exact signed origin remains unchanged after projection refusal');
rollback to inventory;
select is((select count(*) from public.life_device_commands),0::bigint,'Design 8: task next does not queue a phone-wide command');
select is((select count(*) from lemma_life.browser_owner_message_cursors),0::bigint,'Design 8: task next does not advance ordinary messages');
do $$ declare f seat; answer jsonb; begin
 select * into strict f from seat;
 set local role service_role;
 answer:=public.life_browser_next(f.owner_id,f.oauth_id,f.chat_id,extract(epoch from now())::bigint+300,
  gen_random_uuid(),f.session_id,1000);
 reset role;
 perform set_config('test.unbound_next',answer::text,true);
end $$;
select is(current_setting('test.unbound_next')::jsonb->>'code','denied','Design 8: unbound next on the same linked seat stays closed');
select is(public.life_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+300,
 gen_random_uuid(),'browser_read','tabs',session_id,'{}',1000)->>'code','denied',
 'Design 8: unbound global tabs on the same linked seat stay closed') from seat;
select throws_ok($q$select pg_temp.task_read('{"generation":0}')$q$,'22023','Invalid task browser read',
 'Design 8: a non-live generation is invalid input');
select is(pg_temp.task_codes('{"generation":2}'),'["denied","denied"]'::jsonb,'Design 8: a stale task generation is refused');
select is(pg_temp.task_codes('{"task":"another_task"}'),'["denied","denied"]'::jsonb,'Design 8: an unrelated task is refused');
select is(pg_temp.task_codes(jsonb_build_object('session',gen_random_uuid())),'["denied","denied"]'::jsonb,'Design 8: another browser seat is refused');
select is(pg_temp.task_codes(jsonb_build_object('client',gen_random_uuid())),'["denied","denied"]'::jsonb,'Design 8: another participant principal is refused');
insert into auth.sessions(id,user_id,oauth_client_id) select gen_random_uuid(),owner_id,oauth_id from seat returning id other_chat \gset
select is(pg_temp.task_codes(jsonb_build_object('auth_session',:'other_chat')),'["denied","denied"]'::jsonb,
 'Design 8: a second valid OAuth session cannot use the original attachment');
savepoint live_seat;
update lemma_life.drive_task_participants set role='security' where role='main';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: the Security role cannot use either task browser read');
rollback to live_seat;
update auth.sessions set not_after=now()-interval '1 minute' where id=(select chat_id from seat);
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: an expired caller session is refused');
rollback to live_seat;
update lemma_life.drive_device_capabilities set capabilities=array['tab_profiles_v1'];
select is(pg_temp.task_codes(),'["unsupported_step","unsupported_step"]'::jsonb,'Design 6: latest capability withdrawal refuses task next');
rollback to live_seat;
delete from lemma_life.drive_device_capabilities;
select is(pg_temp.task_codes(),'["unsupported_step","unsupported_step"]'::jsonb,'Design 6: a missing capability report refuses task next');
rollback to live_seat;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where resource='site';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: a revoked task site grant is refused');
rollback to live_seat;
update lemma_life.drive_task_participants set state='revoked' where role='main';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: a revoked participant is refused');
rollback to live_seat;
update public.life_grants set revoked_at=clock_timestamp();
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: a revoked Life grant is refused');
rollback to live_seat;
update lemma_life.browser_attachment_versions set version=2;
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: a replaced attachment is refused');
rollback to live_seat;
delete from lemma_life.browser_calls where operation='attach';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: a bare binding without successful attach is refused');
rollback to live_seat;
update public.settings set flags='{}';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: Drive defaults off for task next');
rollback to live_seat;
update public.life_policy set enabled=false;
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: disabled Life policy is refused');
rollback to live_seat;
update public.life_device_keys set revoked_at=clock_timestamp();
select is(pg_temp.task_codes(),'["unsupported_step","unsupported_step"]'::jsonb,'Design 6: a revoked device key supplies no task capability');
rollback to live_seat;
update lemma_life.drive_task_transient set expires=clock_timestamp()-interval '1 second' where category='tab';
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: an expired current observation is refused');
rollback to live_seat;
select public.drive_task_stop(owner_id,task_ref,'Stop') from seat;
select is(pg_temp.task_codes(),'["denied","denied"]'::jsonb,'Design 8: Owner Stop refuses a follow-up next');
select is((select count(*) from public.life_device_commands),0::bigint,'Design 8: all refused reads leave no device command');
select * from finish();
rollback;
