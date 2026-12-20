begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions,pg_catalog;
select plan(102);
-- Synthetic active Drive seat and first-party phone. Exercise real RPCs
-- against the queue, including the legacy database carrier constraints.
create temp table seat as select gen_random_uuid() owner_id,gen_random_uuid() client_id,
  gen_random_uuid() device_id,gen_random_uuid() auth_id,gen_random_uuid() oauth_id,
  gen_random_uuid() chat_id,gen_random_uuid() session_id,gen_random_uuid() grant_id,gen_random_uuid() request_id;
insert into auth.users(id) select owner_id from seat;
insert into auth.oauth_clients(id) select oauth_id from seat;
insert into auth.sessions(id,user_id,oauth_client_id)
  select chat_id,owner_id,oauth_id from seat union all select auth_id,owner_id,null from seat;
insert into public.life_policy(user_id,enabled) select owner_id,true from seat;
insert into public.life_clients(user_id,id,oauth_client_id,label,status) select owner_id,client_id,oauth_id,'Test','active' from seat;
insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
  select owner_id,request_id,client_id,'life.browser',900,0,now(),now()+interval '5 minutes','approved',clock_timestamp() from seat;
insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
  select owner_id,grant_id,client_id,request_id,'life.browser',0,now(),now()+interval '15 minutes' from seat;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner_id,device_id,'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M','android','Fixture' from seat;
do $$ declare row seat; begin
  select * into strict row from seat;
  perform set_config('request.jwt.claims',jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'role','authenticated','aud','authenticated','is_anonymous',false,'sub',row.owner_id,'session_id',row.auth_id)::text,true);
  perform public.life_register_device_key(row.device_id,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M');
end $$;
insert into public.life_browser_sessions(user_id,id,device_id,client_id,generation,mode,state,task,expires_at)
  select owner_id,session_id,device_id,client_id,0,'drive','active','Test',now()+interval '10 minutes' from seat;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner_id,session_id,1 from seat;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
  select owner_id,session_id,client_id,'life.browser',grant_id,1 from seat;

create function pg_temp.open_v3(k uuid,op text,args jsonb,families text[] default '{}')
returns jsonb language sql as $$
  select case when op='act' then public.life_browser_begin_v3(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,k,
    'browser_act',op,session_id,args || '{"protocol_version":3}',20000,families) else
    public.life_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,k,
    'browser_read',op,session_id,args || '{"protocol_version":3}',20000) end
    from seat
$$;
create function pg_temp.finish_v3(k uuid,result jsonb)
returns jsonb language plpgsql as $$
declare f seat; c uuid; claimed jsonb; signed_at timestamptz; key_id text;
begin
  select * into strict f from seat;
  select command_id into strict c from lemma_life.browser_calls where request_key = k;
  claimed := public.life_phone_command(f.device_id,c,1);
  if claimed->>'protocol_version' is distinct from '3' then raise exception 'Wrong claimed command %',claimed; end if;
  select d.key_id into strict key_id from public.life_device_keys d where d.user_id = f.owner_id;
  if public.life_record_browser_v3_result(f.owner_id,f.auth_id,c,key_id,date_trunc('second',clock_timestamp()),
      'done',result,2,sha256(convert_to(result::text,'UTF8')),decode('3006020101020102','hex')) is not true
    then raise exception 'Result not recorded'; end if;
  signed_at := (public.life_browser_poll(f.owner_id,k)#>>'{result,completed_at}')::timestamptz;
  return public.life_browser_release(f.owner_id,f.oauth_id,f.chat_id,extract(epoch from now())::bigint+120,k,signed_at,true);
end $$;
insert into public.settings(user_id,flags) select owner_id,'{"driveTasks":true}' from seat
 on conflict(user_id) do update set flags=excluded.flags;
create temp table checks as select gen_random_uuid() shot,gen_random_uuid() act,gen_random_uuid() missing,gen_random_uuid() personal,
 gen_random_uuid() abandoned,'{"protocol_version":3,"steps":[{"kind":"tab_open","url":"https://example.org/"}],
 "opening":{"source_kind":"standalone","opener_ref":null,"opener_version":null}}'::jsonb opened;
select is(public.drive_chat_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),'browser_act','act',session_id,opened,20000,array['navigate'])->>'code',
 'unsupported_step','opening is never queued for a phone with no report') from seat,checks;
select ok(public.drive_report_capabilities(owner_id,auth_id,device_id,d.id,gen_random_uuid(),clock_timestamp(),
 array['tab_profiles_v1','drive_task_v1']),'record enrolled capabilities') from seat join public.life_device_keys d on d.user_id=owner_id;
-- A claimed v3 ref action outlives its HTTP relay only inside the original
-- owner window. Use the production dispatch, claim and timeout paths. This
-- boundary accepts an already edge-verified digest and DER signature.
create function pg_temp.retain_action(k uuid,context jsonb) returns uuid language plpgsql as $$
declare f seat; queued jsonb; command uuid; released jsonb;
begin
 select * into strict f from seat;
 update lemma_life.browser_bindings set snapshot_ref='fixture-map',snapshot_targets='{"target":"fixture-field"}'
  where (user_id,session_id)=(f.owner_id,f.session_id);
 queued:=pg_temp.open_v3(k,'act',context||'{"steps":[{"kind":"fill_text","target_ref":"target","text":"Typed secret"}]}',array['fill_text']);
 command:=(queued#>>'{command,command_id}')::uuid;
 if command is null or public.life_phone_command(f.device_id,command,1)#>>'{args,steps,0,target_ref}' is distinct from 'fixture-field'
 then raise exception 'ref action unavailable %',queued; end if;
 update lemma_life.browser_owner_waits set claim_until=clock_timestamp() where request_key=k;
 released:=public.life_browser_release(f.owner_id,f.oauth_id,f.chat_id,extract(epoch from now())::bigint+120,k,null,true);
 if released->>'code' is distinct from 'needs_phone' or not public.life_browser_record_step_details(f.owner_id,k,1,'fill_text','{}',null)
 then raise exception 'not retained %',released; end if;
 return command;
end
$$;
create function pg_temp.settle_action(c uuid,result text default 'done',site text default 'https://apply.example.org')
returns boolean language sql as $$
 with payload as (
  select jsonb_build_object('kind','steps','results',jsonb_build_array(jsonb_build_object('step_index',0,
    'outcome',case when result='done' then 'applied' else 'refused' end)),
   'page',jsonb_build_object('url',site||'/personal-path','title','Secret title','profile','private','tab','t1')) body
 )
 select public.life_record_browser_v3_result(f.owner_id,f.auth_id,c,d.key_id,date_trunc('second',clock_timestamp()),
  result,p.body,2,sha256(convert_to(p.body::text,'UTF8')),decode('3006020101020102','hex'))
 from seat f join public.life_device_keys d on d.user_id=f.owner_id cross join payload p
$$;
savepoint before_claim;
select gen_random_uuid() retained \gset
select pg_temp.retain_action(:'retained','{}') retained_id \gset
select ok((select c.status='claimed' and w.waiting and c.expires_at>clock_timestamp() and b.released_at is not null
 from public.life_device_commands c join lemma_life.browser_calls b on b.command_id=c.id
 join lemma_life.browser_owner_waits w on w.request_key=b.request_key where c.id=:'retained_id'),
 'the claimed v3 ref action remains live after a timeout');
select ok(not exists(select from lemma_life.drive_browser_handoff where command_id=:'retained_id'
 and (args::text like '%Typed secret%' or payload is not null)), 'the timeout scrubs typed text and page data');
select ok(public.life_phone_result_authority(owner_id,auth_id,:'retained_id')#>>'{command,command_id}'=:'retained_id',
 'the exact retained command still supplies a result witness') from seat;
select ok(public.life_phone_command(device_id,:'retained_id',2) is null,'the retained command cannot run again') from seat;
select ok(not has_table_privilege('authenticated','lemma_life.drive_browser_claims','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 and not has_function_privilege('service_role','lemma_life.drive_retained_next(uuid,uuid,uuid,uuid,uuid,bigint,text,integer,text)','EXECUTE'),
 'the reduced witness and its internal reader are not client entry points');
select ok((select target_hashes=array[encode(sha256(convert_to('fixture-field','UTF8')),'hex')]
 and to_jsonb(c)::text not like '%Typed secret%' from lemma_life.drive_browser_claims c where command_id=:'retained_id'),
 'only target digests survive the timeout');
savepoint pending_claim;
update public.life_device_commands set cancelled_at=clock_timestamp() where id=:'retained_id';
select ok(not exists(select from lemma_life.drive_browser_claims where command_id=:'retained_id')
 and not pg_temp.settle_action(:'retained_id'),'cancelling a retained command retires its witness');
rollback to pending_claim;
update public.life_grants set revoked_at=clock_timestamp() where id=(select grant_id from seat);
select ok(public.life_phone_result_authority(owner_id,auth_id,:'retained_id') is null
 and not pg_temp.settle_action(:'retained_id'),'Life grant revocation blocks authority and storage') from seat;
rollback to pending_claim;
update public.life_policy set generation=generation+1 where user_id=(select owner_id from seat);
select ok(public.life_phone_result_authority(owner_id,auth_id,:'retained_id') is null
 and not pg_temp.settle_action(:'retained_id'),'Stop blocks late authority and storage') from seat;
rollback to pending_claim;
update lemma_life.browser_owner_waits set claim_until=clock_timestamp()-interval '2 seconds',
 owner_until=clock_timestamp()-interval '1 second' where request_key=:'retained';
select ok(public.life_phone_result_authority(owner_id,auth_id,:'retained_id') is null
 and not pg_temp.settle_action(:'retained_id'),'the original owner deadline cannot be extended') from seat;
rollback to pending_claim;
select ok(pg_temp.settle_action(:'retained_id'),'a valid late applied result is accepted');
select is((select payload from public.life_device_results where command_id=:'retained_id'),
 '{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}]}'::jsonb,'only step positions and outcomes remain');
select is((select jsonb_build_array(outcome,detail,screenshot_path,domain) from lemma_life.browser_step_details
 where request_key=:'retained'),'["applied",{},null,null]'::jsonb,'an applied receipt cannot include Private data');
select ok(public.life_phone_result_authority(owner_id,auth_id,:'retained_id') is null
 and not pg_temp.settle_action(:'retained_id','refused'),'the retired witness cannot be reused for a different answer') from seat;
select ok(not exists(select from lemma_life.drive_browser_handoff where command_id=:'retained_id')
 and exists(select from lemma_life.browser_v3_commands where command_id=:'retained_id' and args is null and payload is null),
 'no page, target or typed values remain after settlement');
rollback to pending_claim;
select ok(pg_temp.settle_action(:'retained_id','refused'),'a late refusal is also a terminal receipt');
select is((select outcome from lemma_life.mcp_browser_step_receipts where request_key=:'retained'),
 'refused','an authenticated refusal replaces only an unreported action');
rollback to before_claim;

select is(pg_temp.open_v3(shot,'screenshot','{"marks":false}')#>>'{command,kind}','screenshot','phone can claim a provisional Private read') from checks;
select ok((select args is null and payload is null from lemma_life.browser_v3_commands where request_key=shot),
 'profile-aware argument stays outside logged command') from checks;
select is(pg_temp.finish_v3(shot,'{"kind":"screenshot","screenshot":{"id":"s1","width":60,"height":40,"tab":"t1","marks":[]},
 "page":{"url":"https://sub.example.org/path","title":"Transient page","tab":"t1","profile":"private"}}')#>>'{value,payload,page,title}',
 'Transient page','the waiting chat receives the signed result') from checks;
select is((select count(*) from lemma_life.drive_browser_handoff),0::bigint,'handoff removed by release');
select ok(not exists(select 1 from lemma_life.browser_v3_commands where payload::text like '%Transient page%'),
 'released screenshot metadata contains no page text');
select is(public.life_security_browser_details(owner_id,array[shot]),'[]'::jsonb,'private screenshots have no audit download') from seat,checks;
select is(public.drive_chat_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,act,
 'browser_act','act',session_id,opened,20000,array['navigate'])#>'{command,args,opening}',opened->'opening',
 'live queue preserves opening and null opener fields') from seat,checks;
select is(pg_temp.finish_v3(act,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}],
 "page":{"url":"https://sub.example.org/path","title":"Transient page","tab":"t1","profile":"private"}}')#>>'{value,status}',
 'done','private action reaches release') from checks;
select ok(public.life_browser_record_step_details(owner_id,act,1,'tab_open','{}',null),'record only the private action') from seat,checks;
select is((select jsonb_build_object('kind',kind,'outcome',outcome,'time',created_at is not null,'domain',domain,
 'detail',detail,'path',screenshot_path) from lemma_life.browser_step_details where request_key=act),
 '{"kind":"tab_open","outcome":"applied","time":true,"domain":null,"detail":{},"path":null}'::jsonb,
 'only kind, outcome, time and null domain remain') from checks;
-- A Personal terminal page cannot reclassify the source of either
-- action. Even an older edge submitting details must hit the DB guard.
create temp table mixed as select gen_random_uuid() batch,gen_random_uuid() switch;
select pg_temp.open_v3(batch,'act','{"steps":[{"kind":"go","url":"https://private.example/secret"},
 {"kind":"tab_switch","tab":"t2"}]}',array['navigate','navigate']) from mixed;
select is(pg_temp.finish_v3(batch,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"},
 {"step_index":1,"outcome":"applied"}],"page":{"url":"https://personal.example/","title":"Personal","tab":"t2",
 "profile":"personal"}}')->>'private_step','true','a Private to Personal batch stays minimized') from mixed;
select ok(not public.life_browser_record_step_details(owner_id,batch,1,'go','{"url":"https://private.example"}',null),
 'the original step origin is refused by the database') from seat,mixed;
select ok(not public.life_browser_record_step_details(owner_id,batch,2,'tab_switch','{"tab":"t2"}',null),
 'the switch tab identifier is refused by the database') from seat,mixed;
select is((select count(*) from lemma_life.browser_step_details d where d.request_key=batch and detail='{}'
 and screenshot_path is null and domain is null and outcome='applied'),2::bigint,'neither step contains profile-specific data') from mixed;
select pg_temp.open_v3(switch,'act','{"steps":[{"kind":"tab_switch","tab":"t1"}]}',array['navigate']) from mixed;
select is(pg_temp.finish_v3(switch,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}],
 "page":{"url":"https://personal.example","title":"Personal","tab":"t1","profile":"personal"}}')->>'private_step',
 'true','a single switch also has an ambiguous source') from mixed;
select pg_temp.open_v3(missing,'snapshot','{"scope":"page","from":0}') from checks;
select pg_temp.finish_v3(missing,jsonb_build_object('kind','snapshot','document',jsonb_build_object(
 'session_id',session_id,'snapshot_ref','live-map','tab','t1','targets','[]'::jsonb))) from checks,seat;
select ok((select private_step from lemma_life.browser_v3_commands where request_key=missing),
 'missing profile on a capable phone counts as Private') from checks;
select pg_temp.open_v3(personal,'screenshot','{"marks":false}') from checks;
select pg_temp.finish_v3(personal,'{"kind":"screenshot","screenshot":{"id":"s2","width":60,"height":40,"tab":"t2","marks":[]},
 "page":{"url":"https://example.org","title":"Personal","tab":"t2","profile":"personal"}}') from checks;
select ok(not (select private_step from lemma_life.browser_v3_commands where request_key=personal),
 'explicit Personal retains OS-L62 behavior') from checks;
select pg_temp.open_v3(abandoned,'screenshot','{"marks":false}') from checks;
update lemma_life.drive_browser_handoff set created_at=now()-interval '4 minutes';
create temp table orphan as select 'browser-private/'||owner_id||'/'||session_id||'/'||abandoned||'.jpg' path from seat,checks;
insert into storage.objects(bucket_id,name,created_at) select 'owner-captures',path,now()-interval '4 minutes' from orphan;
do $$ declare token text; paths jsonb; begin
 select secret into strict token from lemma_life.cobrowse_cleanup_secret;
 set local role service_role;
 paths:=public.life_cobrowse_cleanup(token)->'paths';
 reset role;
 perform set_config('test.paths',paths::text,true);
end $$;
select ok(current_setting('test.paths')::jsonb ? path,'missed Private read swept before five minutes') from orphan;
select is((select count(*) from lemma_life.drive_browser_handoff),0::bigint,'sweep removed undelivered metadata');
select ok(not has_table_privilege('authenticated','lemma_life.drive_browser_handoff','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
 'private handoff unavailable to clients');

-- End the simulated abandoned read. This fixture backdated just its
-- transport row, leaving the test clock and its SQL wait window intact.
select public.life_browser_release(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 abandoned,null,false) from seat,checks;
-- Bootstrap Main through the real chat path. The phone confirms this
-- existing browser session and scopes its approval to one signed origin.
-- Synthetic verified statements enter at the service boundary, after the
-- cryptographic checks covered in the device tests.
select gen_random_uuid() create_key \gset
select is(public.drive_chat_admit(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,:'create_key',
 'drive_task','create',true),'allowed','admit task creation') from seat;
select public.drive_chat_create(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,:'create_key',
 'Task','Test browser','Brief')->>'task_ref' task_ref from seat \gset
select id task_id from lemma_life.drive_tasks where ref=:'task_ref' \gset
insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision)
 select owner_id,device_id,'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',1 from seat returning id enrollment \gset
select jsonb_build_object('task',:'task_ref','domain','lemma.drive-device.v1','device_id',device_id,
 'key_id',public.drive_device_authority(owner_id,auth_id,device_id,null)->>'keyId','expires_at',now()+interval '2 minutes')
 as device_statement from seat \gset
-- A plain Life grant cannot retain access across a signed task link. Hold
-- a real phone wait open in each direction, then retire the exact wait.
create function pg_temp.seat_link(statement jsonb,op text,generation integer)
returns jsonb language sql as $$
 select public.drive_phone_action(owner_id,auth_id,statement||jsonb_build_object(
  'statement_id',gen_random_uuid(),'action',op,
  'args',jsonb_build_object('generation',generation,'browser_session_ref',session_id))) from seat
$$;
select gen_random_uuid() before_link \gset
select '{"kind":"screenshot","screenshot":{"id":"s3","width":60,"height":40,"tab":"t1","marks":[]},
 "page":{"url":"https://example.org/","title":"Prior read","tab":"t1","profile":"private"}}'::jsonb prior_page \gset
savepoint before_link;
select is(pg_temp.open_v3(:'before_link','screenshot','{"marks":false}')#>>'{command,kind}','screenshot',
 'ordinary unlinked read starts with a live Life attachment');
select is(pg_temp.seat_link(:'device_statement','session_start',0)->>'generation','1',
 'phone links this seat while the ordinary read is pending');
select is(pg_temp.finish_v3(:'before_link',:'prior_page'),'{"code":"refused"}'::jsonb,
 'a newly linked seat releases no earlier page, screenshot or aliases');
select ok(not exists(select from lemma_life.drive_browser_handoff h join lemma_life.browser_v3_commands v using(user_id,command_id)
 where v.request_key=:'before_link'),'denied ordinary release retires its Private handoff');
rollback to before_link;

select is(public.drive_chat_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,:'before_link',
 'browser_act','act',session_id,opened,20000,array['navigate'])#>'{command,args,opening}',opened->'opening',
 'a standalone opening without a task starts on the unlinked seat') from seat,checks;
select is(pg_temp.seat_link(:'device_statement','session_start',0)->>'generation','1','link during an opening');
select is(pg_temp.seat_link(:'device_statement','session_end',1)->>'generation','2','end that link before release');
select is(pg_temp.finish_v3(:'before_link','{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}],
 "page":{"url":"https://example.org/","title":"Prior step","tab":"t1","profile":"private"}}') - array['record_steps','private_step'],
 '{"code":"refused"}'::jsonb,'an intervening link retires the opening even after unlink');
select gen_random_uuid() new_wait \gset
select is(pg_temp.open_v3(:'new_wait','screenshot','{"marks":false}')#>>'{command,kind}','screenshot',
 'a fresh ordinary read is admitted after unlink');
select is(pg_temp.finish_v3(:'new_wait',:'prior_page')#>>'{value,payload,page,title}','Prior read',
 'a fresh ordinary read on the same seat can receive its result');
rollback to before_link;
-- A completed attach receipt is required for the separate co-browsing
-- carrier. Use the registered Life client and its exact OAuth session.
select gen_random_uuid() attach_request,gen_random_uuid() media_request \gset
insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
 select owner_id,:'attach_request',client_id,grant_id,'life.browser','served' from seat;
insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome,session_id)
 select owner_id,:'attach_request','browser_read','attach','done',session_id from seat;
insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,
 calling_session,scope,grant_id,attachment_version,tool,operation,released_at)
 select owner_id,:'attach_request',gen_random_uuid(),session_id,client_id,chat_id,
 'life.browser',grant_id,1,'browser_read','attach',clock_timestamp() from seat;
select is((lemma_life.cobrowse_attached_binding(owner_id,client_id,oauth_id,chat_id,session_id)).session_id,
 session_id,'the signed-in chat has a valid attachment for the media and message controls') from seat;
grant select on seat to service_role;
set local role service_role;
select public.life_cobrowse_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 :'media_request','media_info',null,'{}',20000) as media_start from seat \gset
reset role;
select is(:'media_start'::jsonb#>>'{command,session_id}',session_id::text,
 'media without a session resolves the sole unlinked attachment') from seat;
select is(pg_temp.seat_link(:'device_statement','session_start',0)->>'generation','1','link during a media wait');
insert into public.life_browser_events(user_id,session_id,kind,payload)
 select owner_id,session_id,'owner_message','{"text":"First note","capture_ids":[]}' from seat;
set local role service_role;
select public.life_cobrowse_release(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 :'media_request',null,true) as media_finish from seat \gset
select public.life_cobrowse_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),'media_info',null,'{}',20000) as media_retry from seat \gset
select public.life_browser_next(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),session_id,1000) as denied_next from seat \gset
reset role;
select is(:'media_finish'::jsonb,'{"code":"refused"}'::jsonb,'a new link retires the original pending media call');
select is(:'media_retry'::jsonb,'{"code":"denied"}'::jsonb,'omitting the media session still checks its resolved seat');
select is(:'denied_next'::jsonb,'{"code":"denied"}'::jsonb,'next cannot return immediate messages from a linked seat');
-- Neither the immediate delivery RPC nor a direct registry call may
-- write a new question to the linked seat. Keep its original budget.
select jsonb_build_object('kind','ask_owner','id',gen_random_uuid(),'question','Continue?',
 'choices','[]'::jsonb,'allow_text',true,'expires_in',60) as ask \gset
select steps_used as previous_budget from public.life_browser_sessions b join seat s
 on (b.user_id,b.id) = (s.owner_id,s.session_id) \gset
savepoint question_check;
set local role service_role;
select public.life_cobrowse_deliver_question(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),session_id,:'ask') as denied_question from seat \gset
select public.life_cobrowse_open_question(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),session_id,gen_random_uuid(),'Continue?','[]',true,60) as denied_registry from seat \gset
reset role;
select is(:'denied_question'::jsonb,'{"code":"denied"}'::jsonb,'a linked seat denies an immediate owner question');
select is(:'denied_registry'::jsonb,'{"code":"denied"}'::jsonb,'registration itself checks the linked seat');
select ok(not exists (select from lemma_life.cobrowse_owner_questions q join seat s
 on (q.user_id,q.session_id)=(s.owner_id,s.session_id)) and
 (select b.steps_used=:'previous_budget'::int from public.life_browser_sessions b join seat s
 on (b.user_id,b.id)=(s.owner_id,s.session_id)), 'no pending question, delivery or spent step on denial');
rollback to question_check;
release savepoint question_check;
select is(pg_temp.seat_link(:'device_statement','session_end',1)->>'generation','2','unlink after the media wait');
set local role service_role;
select public.life_browser_next(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),session_id,1000) as allowed_next from seat \gset
reset role;
select is(:'allowed_next'::jsonb#>>'{value,payload,messages,0,text}','First note',
 'denied next did not consume a message and a fresh unlinked next can read it');
set local role service_role;
select public.life_cobrowse_deliver_question(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),session_id,:'ask') as allowed_question from seat \gset
reset role;
select is(:'allowed_question'::jsonb#>>'{value,state}','pending','the same question can start after unlink');
select is((select count(*) from lemma_life.cobrowse_question_delivery where step_ref=(:'ask'::jsonb->>'id')::uuid),
 1::bigint,'the ordinary unlinked chat delivers exactly once');
rollback to before_link;

release savepoint before_link;
select is(public.drive_phone_action(owner_id,auth_id,:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','session_start',
 'args',jsonb_build_object('generation',0,'browser_session_ref',session_id)))->>'generation','1',
 'an enrolled phone links the active seat to the chat task') from seat;
select '{"profile":"private","site":"https://apply.example.org","tab_version":1,"frame":"top","field":"page",
 "recipient":"https://apply.example.org"}'::jsonb live \gset
select is(public.drive_phone_action(owner_id,auth_id,:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','tab','args',jsonb_build_object(
 'generation',1,'tab_ref','t1','snapshot',:'live'::jsonb))),'true'::jsonb,'only the enrolled phone supplies the site') from seat;
create temp table guarded as select jsonb_build_object('protocol_version',3,'generation',1,'task_ref',:'task_ref',
 'scope','page','from',0) args,gen_random_uuid() first_read,gen_random_uuid() changed,gen_random_uuid() sibling;
create function pg_temp.guard_start(k uuid,body jsonb) returns jsonb language sql as $$
 select public.drive_chat_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,k,
 'browser_read','snapshot',session_id,body,20000) from seat
$$;
create function pg_temp.guard_finish(k uuid,site text) returns jsonb language plpgsql as $$
declare f seat; c uuid; signed_at timestamptz; key_id text; payload jsonb;
begin
 select * into strict f from seat;
 select command_id into strict c from lemma_life.browser_calls where request_key=k;
 if public.life_phone_command(f.device_id,c,1)->>'protocol_version' is distinct from '3' then raise exception 'claim refused'; end if;
 select d.key_id into strict key_id from public.life_device_keys d where d.user_id=f.owner_id;
 payload:=jsonb_build_object('kind','snapshot','document',jsonb_build_object('session_id',f.session_id,'url',site||'/demo',
   'snapshot_ref','task-map','tab','t1','targets','[]'::jsonb),'page',jsonb_build_object('url',site||'/demo',
   'tab','t1','title','Task page','profile','private'));
 if public.life_record_browser_v3_result(f.owner_id,f.auth_id,c,key_id,date_trunc('second',clock_timestamp()),
   'done',payload,2,sha256(convert_to(payload::text,'UTF8')),decode('3006020101020102','hex')) is not true
 then raise exception 'Result unavailable'; end if;
 signed_at:=(public.life_browser_poll(f.owner_id,k)#>>'{result,completed_at}')::timestamptz;
 return public.drive_chat_browser_release(f.owner_id,f.oauth_id,f.chat_id,extract(epoch from now())::bigint+120,k,signed_at,true);
end
$$;
select is(pg_temp.guard_start(gen_random_uuid(),args)->>'code','denied','no site grant, no task read') from guarded;
select jsonb_build_object('domain','drive-participant-v1','action','grant_scope','statement_id',gen_random_uuid(),
 'expires_at',clock_timestamp()+interval '2 minutes','task',t.ref,'generation',t.generation,'device_id',device_id,
 'key_id',public.drive_device_authority(owner_id,auth_id,device_id,:'enrollment')->>'keyId',
 'enrollment_id',:'enrollment','ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),
 'scope',jsonb_build_object('resource','site','resource_ref',session_id,'site','https://apply.example.org','access','read_page'))
 as approval from seat,lemma_life.drive_tasks t join lemma_life.drive_task_participants p on t.id=p.task_id
 where t.id=:'task_id' and p.role='main' \gset
select ok(:'approval'::jsonb->>'digest' ~ '^[0-9a-f]{64}$','chat-created Main is approvable without an invitation');
select is(public.drive_owner_apply(owner_id,auth_id,:'approval')->>'accepted','true',
 'explicit signed participant approval grants this Main access') from seat;
select is(pg_temp.guard_start(gen_random_uuid(),args||'{"generation":2}')->>'code','denied',
 'stale generation cannot enter the queue') from guarded;
update lemma_life.drive_device_capabilities set capabilities=array['tab_profiles_v1'];
select is(pg_temp.guard_start(gen_random_uuid(),args)->>'code','unsupported_step',
 'tab support does not grant task capabilities') from guarded;
update lemma_life.drive_device_capabilities set capabilities=array['tab_profiles_v1','drive_task_v1'];
select is(pg_temp.guard_start(first_read,args)#>>'{command,args,task_ref}',:'task_ref',
 'live grant queues the bound task') from guarded;
select is(pg_temp.guard_finish(first_read,'https://apply.example.org')#>>'{value,status}','done',
 'live signed origin and generation reach the chat') from guarded;
-- A retained task action stays pinned to its original signed permission.
savepoint before_task_claim;
select gen_random_uuid() bound_key \gset
select pg_temp.retain_action(:'bound_key',jsonb_build_object('task_ref',:'task_ref','generation',1)) bound_command \gset
create function pg_temp.bound_next(changes jsonb default '{}') returns jsonb language sql as $$
 select lemma_life.drive_retained_next(owner_id,coalesce((changes->>'actor')::uuid,client_id),
  coalesce((changes->>'chat')::uuid,chat_id),coalesce((changes->>'seat')::uuid,session_id),
  coalesce((changes->>'grant')::uuid,grant_id),coalesce((changes->>'attachment')::bigint,1),
  coalesce(changes->>'task',h.task_ref),coalesce((changes->>'generation')::int,h.generation),
  coalesce(changes->>'binding',h.binding)) from seat cross join lemma_life.drive_browser_claims h
 where h.task_ref is not null
$$;
select is(pg_temp.bound_next(),'{"code":"waiting_for_owner"}'::jsonb,'pending task continuation contains no content');
savepoint pending_task_claim;
update lemma_life.drive_browser_claims set expires_at=clock_timestamp()-interval '1 second' where command_id=:'bound_command';
select is(pg_temp.bound_next(),'{"code":"expired"}'::jsonb,'an expired witness cannot return content');
select ok(pg_temp.bound_next() is null and not pg_temp.settle_action(:'bound_command'),
 'an expired continuation is retired exactly once');
rollback to pending_task_claim;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=:'task_id' and resource='site';
select ok(public.life_phone_result_authority(owner_id,auth_id,:'bound_command') is null
 and not pg_temp.settle_action(:'bound_command'),'site grant withdrawal blocks a retained claim') from seat;
rollback to pending_task_claim;
select ok(not pg_temp.settle_action(:'bound_command','done','https://sibling.example.org'),
 'a result from another site cannot complete the signed task action');
rollback to pending_task_claim;
-- A signed bare stale_ref identifies a target but no position. Preserve
-- the status without inventing an applied prefix or exposing the ref.
create function pg_temp.settle_stale(c uuid,target text) returns boolean language sql as $$
 with payload as (select jsonb_build_object('target_ref',target) body)
 select public.life_record_browser_v3_result(f.owner_id,f.auth_id,c,d.key_id,date_trunc('second',clock_timestamp()),
  'stale_ref',p.body,2,sha256(convert_to(p.body::text,'UTF8')),decode('3006020101020102','hex'))
 from seat f join public.life_device_keys d on d.user_id=f.owner_id cross join payload p
$$;
select ok(not pg_temp.settle_stale(:'bound_command','other-field'),'a bare stale ref must match the retained target digest');
select ok(pg_temp.settle_stale(:'bound_command','fixture-field'),'the matching signed stale reference can complete the claim');
select is(pg_temp.bound_next(),jsonb_build_object('code','stale_ref','details',jsonb_build_object(
 'session',session_id,'untrusted',true,'payload','{"kind":"steps","results":[]}'::jsonb)),
 'bare stale continuation carries the status without a target or manufactured step') from seat;
rollback to pending_task_claim;
select ok(pg_temp.settle_action(:'bound_command'),'the live task action can settle inside its owner window');
select ok(not exists(select from lemma_life.browser_owner_waits where request_key=:'bound_key' and waiting),
 'an ordinary next cannot consume a completed task action after unlink');
select ok(pg_temp.bound_next(jsonb_build_object('actor',gen_random_uuid())) is null
 and pg_temp.bound_next(jsonb_build_object('chat',gen_random_uuid())) is null
 and pg_temp.bound_next(jsonb_build_object('seat',gen_random_uuid())) is null
 and pg_temp.bound_next(jsonb_build_object('grant',gen_random_uuid())) is null
 and pg_temp.bound_next('{"attachment":2}') is null
 and pg_temp.bound_next('{"task":"other"}') is null
 and pg_temp.bound_next('{"generation":2}') is null
 and pg_temp.bound_next('{"binding":"different"}') is null,
 'another actor, session, grant, attachment, task, generation or binding cannot consume a completed action');
select is(pg_temp.bound_next(),jsonb_build_object('value',jsonb_build_object('session',session_id,'untrusted',true,
 'status','done','payload','{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}]}'::jsonb)),
 'the exact task continuation contains only the signed step outcome') from seat;
select ok(pg_temp.bound_next() is null and not exists(select from lemma_life.drive_browser_claims where command_id=:'bound_command'),
 'the continuation cannot be read twice');
rollback to before_task_claim;
-- A refreshed observation remains the same tab. Replacing its signed
-- authorization or the tab itself must not release a pending old read.
savepoint original_tab;
select gen_random_uuid() pending_read \gset
select is(pg_temp.guard_start(:'pending_read',args)#>>'{command,kind}','snapshot',
 'the signed task read starts before grant revocation') from guarded;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=:'task_id' and resource='site';
select is(pg_temp.guard_finish(:'pending_read','https://apply.example.org'),'{"code":"refused"}'::jsonb,
 'the signed task cannot release after revocation even when the ordinary Life grant remains');
rollback to original_tab;
select is(pg_temp.guard_start(:'pending_read',args)#>>'{command,kind}','snapshot',
 'the second task read is bound before revocation') from guarded;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=:'task_id' and resource='site';
select is(pg_temp.finish_v3(:'pending_read',jsonb_build_object('kind','snapshot','document',jsonb_build_object(
 'session_id',session_id,'url','https://apply.example.org/demo','snapshot_ref','map','tab','t1','targets','[]'::jsonb),
 'page',jsonb_build_object('url','https://apply.example.org/demo','title','Task page','tab','t1','profile','private'))),
 '{"code":"refused"}'::jsonb,'an ordinary release cannot sidestep the original signed task binding') from seat;
select is((select count(*) from lemma_life.drive_browser_bindings where request_key=:'pending_read'),0::bigint,
 'the original binding is retired on either release path');
rollback to original_tab;
select pg_temp.guard_start(:'pending_read',args) from guarded;
select public.drive_task_tab(owner_id,:'task_ref',1,'t1',:'live') from seat;
select is(pg_temp.guard_finish(:'pending_read','https://apply.example.org')#>>'{value,status}','done',
 'a fresh observation of the same tab preserves its pending read');
rollback to original_tab;
select pg_temp.guard_start(:'pending_read',args) from guarded;
update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=:'task_id' and resource='site';
select is(public.drive_owner_apply(owner_id,auth_id,:'approval'::jsonb||jsonb_build_object('statement_id',gen_random_uuid()))->>'accepted',
 'true','a new approval independently authorizes the same site') from seat;
select is(pg_temp.guard_finish(:'pending_read','https://apply.example.org')->>'code','refused',
 'a replacement grant does not release an earlier pending read');
rollback to original_tab;
select pg_temp.guard_start(:'pending_read',args) from guarded;
select public.drive_task_tab(owner_id,:'task_ref',1,'t1',null) from seat;
select public.drive_task_tab(owner_id,:'task_ref',1,'t1',:'live') from seat;
select is(public.drive_owner_apply(owner_id,auth_id,:'approval'::jsonb||jsonb_build_object('statement_id',gen_random_uuid()))->>'accepted',
 'true','a reopened tab has a new independent approval') from seat;
select is(pg_temp.guard_finish(:'pending_read','https://apply.example.org')->>'code','refused',
 'reusing the tab reference, version and site cannot release a closed tab’s read');
select ok(not exists(select from lemma_life.drive_browser_handoff h join lemma_life.browser_v3_commands v using(user_id,command_id)
 where v.request_key=:'pending_read'),'an invalidated read retains no pending page or image');
rollback to original_tab;
select is(pg_temp.guard_start(sibling,args)#>>'{command,args,generation}','1','bound read carries generation') from guarded;
select is(pg_temp.guard_finish(sibling,'https://fees.example.org')->>'code','refused',
 'a different signed origin prevents release') from guarded;
select is(pg_temp.guard_start(changed,args)#>>'{command,kind}','snapshot','new read on the same page') from guarded;
select public.drive_task_tab(owner_id,:'task_ref',1,'t1',:'live'::jsonb||'{"tab_version":2}') from seat;
select is(pg_temp.guard_finish(changed,'https://apply.example.org')->>'code','refused',
 'a changed tab version prevents release') from guarded;
select is((select count(*) from lemma_life.drive_browser_bindings),0::bigint,'release clears transient binding');
select public.drive_task_stop(owner_id,:'task_ref','Stop') from seat;
select is(pg_temp.guard_start(gen_random_uuid(),args)->>'code','denied','Stop prevents any follow-up read') from guarded;
select * from finish();
rollback;
