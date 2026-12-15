-- Per-request access receipts contain no task, file, site, participant or message content.
create table lemma_life.drive_tool_receipts (
 user_id uuid not null references auth.users(id) on delete cascade,
 request_key uuid not null, oauth_client uuid not null,
 tool text not null check(tool in ('drive_task','drive_workspace','drive_review')),
 operation text check(operation in ('create','join','status','events','say','ask_owner','report','request_worker',
  'request_security','join_security','offer','read','versions','propose_use','next','decide','assess')),
 outcome text not null check(outcome in ('allowed','invalid_arguments','rate_limited','denied','expired','done','refused')),
 created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,request_key)
);
revoke insert, update, delete, truncate on lemma_life.drive_tool_receipts from anon, authenticated;
alter table lemma_life.drive_tool_receipts enable row level security;
grant select on lemma_life.drive_tool_receipts to authenticated;
create policy drive_tool_receipts_owner on lemma_life.drive_tool_receipts for select to authenticated
 using (user_id=(select lemma_life.first_party_owner()));

create function lemma_life.drive_chat_enabled(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.settings s where s.user_id=p_owner and s.flags->'driveTasks'='true'::jsonb)
 and exists(select 1 from public.life_policy p where p.user_id=p_owner and p.enabled)
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner)
$$;
revoke all on function lemma_life.drive_chat_enabled(uuid) from public,anon,authenticated,service_role;

create function public.drive_chat_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_tool text,p_operation text,p_valid boolean) returns text
language plpgsql security definer set search_path='' as $$
declare actor public.life_clients; result text; used integer;
begin
 perform 1 from public.life_policy where user_id=p_owner for share;
 actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
 if actor.status is distinct from 'active' or not lemma_life.drive_chat_enabled(p_owner) then result:='denied';
 else
  insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
   values(p_owner,actor.id,date_trunc('minute',clock_timestamp(),'UTC'),1)
   on conflict(user_id,client_id) do update set window_start=greatest(w.window_start,excluded.window_start),
    calls=case when w.window_start<excluded.window_start then 1 else w.calls+1 end
   where w.window_start<excluded.window_start or w.calls<120 returning calls into used;
  result:=case when used is null then 'rate_limited' when p_valid is not true or p_operation is null then 'invalid_arguments' else 'allowed' end;
 end if;
 insert into lemma_life.drive_tool_receipts(user_id,request_key,oauth_client,tool,operation,outcome)
  values(p_owner,p_request_key,p_oauth_client,p_tool,p_operation,result);
 return result;
end
$$;
revoke all on function public.drive_chat_admit(uuid,uuid,uuid,bigint,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.drive_chat_admit(uuid,uuid,uuid,bigint,uuid,text,text,boolean) to service_role;

create function public.drive_chat_finish(p_owner uuid,p_oauth_client uuid,p_request_key uuid,p_outcome text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_outcome not in ('done','denied','expired','refused') then return false; end if;
 if p_outcome='done' and not lemma_life.drive_chat_enabled(p_owner) then return false; end if;
 update lemma_life.drive_tool_receipts set outcome=p_outcome where (user_id,oauth_client,request_key)=(p_owner,p_oauth_client,p_request_key)
  and outcome='allowed';
 return found or exists(select 1 from lemma_life.drive_tool_receipts where (user_id,oauth_client,request_key,outcome)=
  (p_owner,p_oauth_client,p_request_key,p_outcome));
end
$$;
revoke all on function public.drive_chat_finish(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.drive_chat_finish(uuid,uuid,uuid,text) to service_role;

-- Creation confers Main on this one verified chat, never owner or phone authority.
create function public.drive_chat_create(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_title text,p_goal text,p_brief text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.life_clients; task text;
begin
 actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
 if actor.status is distinct from 'active' or not lemma_life.drive_chat_enabled(p_owner)
  or not exists(select 1 from lemma_life.drive_tool_receipts where (user_id,oauth_client,request_key,tool,operation,outcome)=
   (p_owner,p_oauth_client,p_request_key,'drive_task','create','allowed') for update)
 then raise exception 'Creation refused' using errcode='42501'; end if;
 task:=public.drive_task_create(p_owner,coalesce(p_title,left(p_goal,80)),p_goal,p_brief,clock_timestamp()+interval '24 hours');
 insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined)
  select id,p_oauth_client::text,'main','Main','active',clock_timestamp()
  from lemma_life.drive_tasks where user_id=p_owner and ref=task;
 perform public.drive_chat_finish(p_owner,p_oauth_client,p_request_key,'done');
 return jsonb_build_object('task_ref',task,'generation',0,'role','main');
end
$$;
revoke all on function public.drive_chat_create(uuid,uuid,uuid,bigint,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.drive_chat_create(uuid,uuid,uuid,bigint,uuid,text,text,text) to service_role;

create function public.drive_chat_join(p_owner uuid,p_client uuid,p_task text,p_token text,p_name text) returns boolean
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if not lemma_life.drive_chat_enabled(p_owner) or exists(select from lemma_life.drive_task_participants
   where task_id=t.id and principal=p_client::text and state in ('active','requested','revoked'))
   or not exists(select from lemma_life.drive_task_invitations i where i.task_id=t.id and i.generation=t.generation
    and i.role<>'security' and i.reference_hash=sha256(convert_to(p_token,'UTF8'))) then return false; end if;
 return public.drive_task_join(p_owner,p_task,p_client,p_token,p_name,'{}') is not null;
end
$$;
revoke all on function public.drive_chat_join(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.drive_chat_join(uuid,uuid,text,text,text) to service_role;

create function lemma_life.drive_chat_actor(t lemma_life.drive_tasks,p_client uuid,p_generation integer,p_epoch integer)
returns lemma_life.drive_task_participants language plpgsql security definer set search_path='' as $$
declare actor lemma_life.drive_task_participants;
begin
 actor:=lemma_life.drive_task_actor(t.id,p_client);
 -- Keep the exact participant row stable alongside the already locked task.
 select m.* into actor from lemma_life.drive_task_participants m
   where m.task_id=t.id and m.id=actor.id and m.principal=p_client::text and m.state='active' for update;
 if not found or actor.epoch is distinct from p_epoch or t.generation is distinct from p_generation or not lemma_life.drive_chat_enabled(t.user_id)
 then raise exception 'Stale participant' using errcode='42501'; end if;
 return actor;
end
$$;
revoke all on function lemma_life.drive_chat_actor(lemma_life.drive_tasks,uuid,integer,integer) from public,anon,authenticated,service_role;

-- The capability migration supplies the device check. A rolling deployment
-- never advertises phone support before a verified report has arrived.
create function public.drive_chat_context(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,p_tab text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; tab jsonb; phone boolean:=false;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 if to_regprocedure('lemma_life.drive_task_phone(lemma_life.drive_tasks)') is not null then
  execute 'select lemma_life.drive_task_phone($1)' into phone using t;
 end if;
 if p_tab is not null then
  if not lemma_life.drive_live_session(t) or actor.role not in ('main','workspace') then raise exception 'Tab unavailable'; end if;
  select jsonb_build_object('profile',x.payload->'profile','ref',x.ref) into strict tab
   from lemma_life.drive_task_transient x where x.task_id=t.id and x.generation=t.generation and x.category='tab'
    and x.ref=p_tab and x.expires>clock_timestamp();
 end if;
 return jsonb_build_object('role',actor.role,'ref',actor.ref,'generation',t.generation,'epoch',actor.epoch,'phone',phone,
  'state',t.state,'tab',tab) || case when actor.role='security' then '{}'::jsonb else
  jsonb_build_object('public_brief',t.public_brief,'goal',case when actor.role='main' then t.goal end) end;
end
$$;
revoke all on function public.drive_chat_context(uuid,uuid,text,integer,integer,text) from public,anon,authenticated;
grant execute on function public.drive_chat_context(uuid,uuid,text,integer,integer,text) to service_role;

-- Main can ask for a worker. Only the separate signed phone operation may
-- consume the pending request and issue the five-minute invitation.
create table lemma_life.drive_worker_requests (
 id uuid primary key default gen_random_uuid(), task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 generation integer not null, proposal jsonb not null, expires timestamptz not null, issued timestamptz
);
revoke insert, update, delete, truncate on lemma_life.drive_worker_requests from anon, authenticated;
alter table lemma_life.drive_worker_requests enable row level security;
create index drive_worker_pending on lemma_life.drive_worker_requests(task_id,generation,expires) where issued is null;

create function public.drive_chat_request_worker(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
 p_role text,p_inputs text[],p_output text) returns boolean language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; requested jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 if actor.role<>'main' or p_role not in ('worker','reviewer','workspace') or p_role is null or p_inputs is null
 or p_output not in ('derived','checkpoint','export') or p_output is null or cardinality(p_inputs)>100
 or exists(select from unnest(p_inputs) f where not exists(select from lemma_life.drive_task_files a
   where a.task_id=t.id and a.ref=f and a.state='admitted')) then return false; end if;
 requested:=jsonb_build_object('role',p_role,'inputs',p_inputs,'output',p_output,'reports_to',actor.ref);
 if not exists(select from lemma_life.drive_worker_requests r where r.task_id=t.id and r.generation=t.generation
   and r.proposal=requested and r.issued is null and r.expires>clock_timestamp()) then
  insert into lemma_life.drive_worker_requests(task_id,generation,proposal,expires)
   values(t.id,t.generation,requested,least(t.retention_until,clock_timestamp()+interval '5 minutes'));
 end if;
 return true;
end
$$;
revoke all on function public.drive_chat_request_worker(uuid,uuid,text,integer,integer,text,text[],text) from public,anon,authenticated;
grant execute on function public.drive_chat_request_worker(uuid,uuid,text,integer,integer,text,text[],text) to service_role;

create function public.drive_pending_workers(p_owner uuid,p_task text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 return coalesce((select jsonb_agg(r.proposal order by r.expires) from lemma_life.drive_worker_requests r
  join lemma_life.drive_task_participants p on p.task_id=t.id and p.ref=r.proposal->>'reports_to'
  where r.task_id=t.id and r.generation=t.generation and r.issued is null and r.expires>clock_timestamp()
   and p.role='main' and p.state='active'),'[]');
end
$$;
revoke all on function public.drive_pending_workers(uuid,text) from public,anon,authenticated,service_role;

create function public.drive_issue_worker(p_owner uuid,p_task text,p_request jsonb) returns text
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 update lemma_life.drive_worker_requests r set issued=clock_timestamp()
  where r.task_id=t.id and r.generation=t.generation and r.proposal=p_request and r.issued is null and r.expires>clock_timestamp();
 if not found then raise exception 'Request no longer pending' using errcode='42501'; end if;
 return public.drive_task_invite(p_owner,p_task,null,p_request->>'role',
  array(select jsonb_array_elements_text(p_request->'inputs')),p_request->>'output',p_request->>'reports_to');
end
$$;
revoke all on function public.drive_issue_worker(uuid,text,jsonb) from public,anon,authenticated,service_role;

-- Every call made by an admitted chat service, including the checks after
-- Storage reads and signing, acquires this lock before running the existing
-- operation in the same transaction. Identity never comes from p_args.
create function public.drive_chat_perform(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
 p_participant text,p_role text,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 if actor.ref is distinct from p_participant or actor.role is distinct from p_role
   or jsonb_typeof(p_args) is distinct from 'object'
 then raise exception 'Stale participant' using errcode='42501'; end if;
 case p_operation
  when 'drive_chat_request_worker' then
   return to_jsonb(public.drive_chat_request_worker(p_owner,p_client,p_task,p_generation,p_epoch,p_args->>'p_role',
    array(select jsonb_array_elements_text(p_args->'p_inputs')),p_args->>'p_output'));
  when 'drive_chat_use_binding' then
   return public.drive_chat_use_binding(p_owner,p_client,p_task,p_generation,p_epoch,p_args->>'p_version',
    p_args->>'p_tab',p_args->>'p_field',p_args->>'p_frame');
  when 'drive_chat_file_check' then
   return public.drive_chat_file_check(p_owner,p_client,p_task,p_generation,p_epoch,p_args->>'p_ref',
    (p_args->>'p_revision')::integer,p_args->>'p_digest',p_args->>'p_decision');
  when 'drive_task_member' then
   return public.drive_task_member(p_owner,p_task,p_client);
  when 'drive_task_events_read' then
   return public.drive_task_events_read(p_owner,p_task,p_client,(p_args->>'p_after')::bigint);
  when 'drive_task_event_post' then
   return public.drive_task_event_post(p_owner,p_task,p_client,p_args->'p_body',
    array(select jsonb_array_elements_text(p_args->'p_mentions')),p_args->>'p_tab',p_args->>'p_profile',
    case when p_args->>'p_tab' is not null then p_generation end);
  when 'drive_security_policy' then
   return public.drive_security_policy(p_owner,p_task,p_client,p_args->'p_request');
  when 'drive_security_nominate' then
   return public.drive_security_nominate(p_owner,p_task,p_client,p_args->'p_request');
  when 'drive_security_review' then
   return public.drive_security_review(p_owner,p_task,p_client,nullif(p_args->'p_answer','null'::jsonb));
  when 'drive_task_request' then
   return public.drive_task_request(p_owner,p_task,p_client,p_args->'p_binding','send','screen_lock',
    (p_args->>'p_expires')::timestamptz,p_args->>'p_replace');
  when 'drive_file_offer' then
   return public.drive_file_offer(p_owner,p_task,p_client,p_args->>'p_name',p_args->>'p_hash',
    (p_args->>'p_size')::integer,p_args->>'p_mime',p_args->>'p_purpose',p_args->>'p_file');
  when 'drive_file_upload_target' then
   -- The underlying upload service normally receives only an opaque
   -- version. Require the same task, generation and offering principal.
   if not exists(select 1 from lemma_life.drive_task_file_versions v where v.task_id=t.id
      and v.ref=p_args->>'p_version' and v.generation=t.generation and v.offered_by=actor.id)
   then raise exception 'Unavailable upload' using errcode='42501'; end if;
   return public.drive_file_upload_target(p_args->>'p_version');
  when 'drive_file_read' then
   return public.drive_file_read(p_owner,p_task,p_client,p_args->>'p_version');
  when 'drive_file_list' then
   return public.drive_file_list(p_owner,p_task,p_client);
  when 'drive_file_admission_candidate' then
   return public.drive_file_admission_candidate(p_owner,p_task,p_client,p_args->>'p_version');
  when 'drive_file_admit' then
   return to_jsonb(public.drive_file_admit(p_owner,p_task,p_client,p_args->>'p_version',
    p_args->>'p_hash',(p_args->>'p_size')::integer));
  else raise exception 'Unavailable operation' using errcode='42501';
 end case;
end
$$;
revoke all on function public.drive_chat_perform(uuid,uuid,text,integer,integer,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.drive_chat_perform(uuid,uuid,text,integer,integer,text,text,text,jsonb) to service_role;

-- A final assessment retires the Security role. Recover a lost reply for
-- that completed case without ever reactivating the assessor or opening a
-- second path to drive_security_review. Require a fresh admitted chat call.
create function public.drive_chat_assessment_receipt(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_task text,p_generation integer,p_answer jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor public.life_clients;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
 if actor.status is distinct from 'active' or p_generation is distinct from t.generation
  or not lemma_life.drive_chat_enabled(p_owner) or p_answer->>'kind' is distinct from 'assess'
  or not exists(select 1 from lemma_life.drive_tool_receipts where (user_id,oauth_client,request_key,tool,operation,outcome)=
   (p_owner,p_oauth_client,p_request_key,'drive_review','assess','allowed') for update)
 then return null; end if;
 return lemma_life.drive_security_receipt(t,p_oauth_client,p_answer,true);
exception when unique_violation then
 return jsonb_build_object('conflict',true);
end
$$;
revoke all on function public.drive_chat_assessment_receipt(uuid,uuid,uuid,bigint,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.drive_chat_assessment_receipt(uuid,uuid,uuid,bigint,uuid,text,integer,jsonb) to service_role;
