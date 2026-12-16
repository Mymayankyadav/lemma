begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions,pg_catalog;
select plan(28);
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
create temp table calls as select gen_random_uuid() snap,gen_random_uuid() shot,gen_random_uuid() act;
select is(pg_temp.open_v3(snap,'snapshot','{"scope":"page","from":0}')#>>'{command,protocol_version}','3','snapshot uses protocol 3') from calls;
select is(pg_temp.finish_v3(snap,jsonb_build_object('kind','snapshot','document',jsonb_build_object(
  'session_id',session_id,'snapshot_ref','live-map','tab','t1','targets','[{"target_ref":"e6"}]'::jsonb)))
  #>>'{value,payload,document,targets,0,target_ref}','e1','allocate a fresh chat ref') from calls,seat;
select ok(not has_function_privilege('authenticated','public.life_browser_begin_v3(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer,text[])','EXECUTE'),
 'only the service can start a v3 act');
select throws_ok($test$select pg_temp.open_v3(gen_random_uuid(),'act','{"steps":[{"kind":"wait","ms":100}]}',array['click'])$test$,
 '22023','Invalid receipt family','a mismatched receipt family cannot be queued');
select is(public.life_browser_begin(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,gen_random_uuid(),
 'browser_act','act',session_id,'{"protocol_version":3,"steps":[{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"},
 {"kind":"click","target_ref":"e1"}]}',20000)->>'code','refused','refuse a v3 secure fill even through the underlying RPC') from seat;
select is((select count(*) from public.life_device_commands where kind='act'),0::bigint,'no mixed fill reached the queue');
select is(pg_temp.open_v3(shot,'screenshot','{"marks":true}')#>>'{command,kind}','screenshot','command sent as screenshot') from calls;
create temp table released as select pg_temp.finish_v3(shot,
 '{"kind":"screenshot","screenshot":{"id":"s8","width":40,"height":20,"tab":"t1","marks":[{"n":6,"target_ref":"e6"}]}}') reply from calls;
select is(reply#>>'{value,payload,screenshot,id}','s8','release only a signed screenshot') from released;
select is(reply->'mark_aliases','{"e6":"e1"}'::jsonb,'project marks to the chat alias for the same tab') from released;
select is(pg_temp.open_v3(gen_random_uuid(),'act','{"steps":[{"kind":"tap","screenshot":"s7","x":2,"y":2,"count":1}]}',
  array['click'])->>'code','stale_ref','reject a point on a prior image');
select is(pg_temp.open_v3(gen_random_uuid(),'act','{"steps":[{"kind":"tap","screenshot":"s8","x":40,"y":2,"count":1}]}',
  array['click'])->>'code','stale_ref','reject a point outside the captured image');
select is(pg_temp.open_v3(act,'act','{"steps":[{"kind":"check","target_ref":"e1","checked":true},
  {"kind":"tap","screenshot":"s8","x":2,"y":2,"count":1}]}',array['click','click'])
  #>>'{command,args,steps,0,target_ref}','e6','use the phone ref that was in the map') from calls;
select is(pg_temp.finish_v3(act,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"},{"step_index":1,"outcome":"applied"}]}')
  ->>'record_steps','true','the release requests safe detail recording') from calls;
select is((select count(*) from lemma_life.mcp_browser_step_receipts,calls where request_key=act and step_kind='click'),
  2::bigint,'both actions use the existing click receipt family');
select is((select snapshot_ref from lemma_life.browser_bindings b,seat f where b.session_id=f.session_id),
  'live-map','a v3 snapshot survives an act');
select ok(public.life_browser_record_step_details(owner_id,act,2,'tap','{"screenshot":"s8","x":2,"y":2,"count":1}',
  'browser-screens/' || owner_id || '/' || b.session_id || '/' || b.command_id || '.jpg'),'bind a point to the verified screenshot') from seat,calls,lemma_life.browser_calls b where b.request_key=shot;
select ok(not exists (select 1 from lemma_life.browser_v3_commands where args is not null or payload ? 'document'),
  'the argument and transport rows are scrubbed before the chat sees its result');
-- Admit the full B48 wait and settle window without sleeping in the test.
create temp table longest as select gen_random_uuid() k,gen_random_uuid() limited,
  jsonb_build_object('protocol_version',3,'steps',jsonb_agg(jsonb_build_object('kind','wait','ms',5000))) args,
  array_fill('scroll'::text,array[5]) families from generate_series(1,5);
select is(public.life_browser_begin_v3(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,k,
 'browser_act','act',session_id,args,85000,families)#>>'{command,kind}','act','five maximum waits admitted') from longest,seat;
select is(c.expires_at-c.issued_at,interval '85 seconds','all sleeps, per-step settle windows and transport fit')
 from longest l join public.life_device_commands c on c.correlation_id=l.k::text;
select is(pg_temp.finish_v3(k,jsonb_build_object('kind','steps','results',(select jsonb_agg(
 jsonb_build_object('step_index',i,'outcome','applied') order by i) from generate_series(0,4) i)))#>>'{value,status}',
 'done','the supervised release accepts the full result') from longest;
select throws_ok($test$select public.life_browser_begin_v3(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,
 gen_random_uuid(),'browser_act','act',session_id,'{"protocol_version":3,"steps":[{"kind":"wait","ms":100}]}',
 85000,array['scroll']) from seat$test$,'22023','Invalid v3 deadline','a shorter batch cannot borrow the longest window');
update public.life_grants g set expires_at=clock_timestamp()+interval '35 seconds' from seat s where g.id=s.grant_id;
select public.life_browser_begin_v3(owner_id,oauth_id,chat_id,extract(epoch from now())::bigint+120,limited,
 'browser_act','act',session_id,args,85000,families) from longest,seat;
select is(c.expires_at,g.expires_at,'an earlier grant expiry wins') from longest l
 join public.life_device_commands c on c.correlation_id=l.limited::text
 join public.life_grants g on (g.user_id,g.id)=(c.user_id,c.grant_id);
-- Exercise the existing capture cleanup and the new browser prefix together.
create temp table cleanup as select owner_id::text || '/' || chat_id::text legacy,
   'browser-screens/' || owner_id || '/' || session_id || '/' || request_id || '.jpg' browser,
   'browser-screens/' || owner_id || '/' || session_id || '/' || client_id || '.jpg' recent from seat;
insert into storage.objects(bucket_id,name,created_at)
  select 'owner-captures', legacy, now()-interval '2 hours' from cleanup union all
  select 'owner-captures', browser, now()-interval '25 hours' from cleanup union all
  select 'owner-captures', recent, now()-interval '2 hours' from cleanup;
do $$ declare token text; paths jsonb; begin
  select secret into strict token from lemma_life.cobrowse_cleanup_secret;
  set local role service_role;
  paths := public.life_cobrowse_cleanup(token)->'paths';
  reset role;
  perform set_config('test.paths',paths::text,true);
end $$;
select ok(current_setting('test.paths')::jsonb ? legacy,'legacy co-browse orphan cleanup remains active') from cleanup;
select ok(current_setting('test.paths')::jsonb ? browser,'expired browser screenshot reaches storage cleanup') from cleanup;
select ok(not (current_setting('test.paths')::jsonb ? recent),'fresh browser screenshot is retained') from cleanup;
-- Exercise the Storage policy the authenticated client uses when signing.
grant usage on schema storage,extensions to authenticated;
grant select on storage.objects to authenticated;
create temp table access_check as select owner_id,shot,
  'browser-screens/' || owner_id || '/' || b.session_id || '/' || b.command_id || '.jpg' path,
  gen_random_uuid() other_owner,gen_random_uuid() other_session from seat,calls,lemma_life.browser_calls b where b.request_key=shot;
insert into storage.objects(bucket_id,name,created_at) select 'owner-captures',path,now() from access_check;
insert into auth.users(id) select other_owner from access_check;
insert into auth.sessions(id,user_id) select other_session,other_owner from access_check;
grant select on access_check to authenticated;
set local role authenticated;
select is((select count(*) from storage.objects o,access_check where o.name=path),1::bigint,
  'the authenticated owner can sign their committed screenshot');
select is(public.life_security_browser_details(owner_id,array[shot])#>>'{0,screenshot_path}',path,
  'the app looks up this exact screenshot path for its audit receipt') from access_check;
do $$ declare f access_check; begin
  select * into strict f from access_check;
  perform set_config('request.jwt.claims',jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'role','authenticated','aud','authenticated','is_anonymous',false,'sub',f.other_owner,'session_id',f.other_session)::text,true);
end $$;
select is((select count(*) from storage.objects o,access_check where o.name=path),0::bigint,
  'another authenticated owner cannot sign the committed screenshot');
reset role;
select * from finish();
rollback;
