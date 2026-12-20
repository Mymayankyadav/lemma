-- Context is advisory. The task and participant are already locked by the
-- chat service. Lock the latest report and its enrolled key until the new
-- work commits. A competing withdrawal must win first or wait for this call.
-- A planning task may reach any eligible handset. A live task is pinned to
-- its own session. Delivery independently checks the actual signed receiver
-- in drive_require_device, including planning status, events and invitation.
create function lemma_life.drive_require_chat_phone(t lemma_life.drive_tasks)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from lemma_life.drive_device_capabilities c join public.life_device_keys k
  on (k.user_id,k.app_device_id,k.id)=(c.user_id,c.device_id,c.device_key_id)
 where c.user_id=t.user_id and k.purpose='device' and k.revoked_at is null and c.capabilities @> array['drive_task_v1']
  and (t.state='planning' or (lemma_life.drive_live_session(t) and exists(
   select 1 from lemma_life.drive_task_sessions s join public.life_browser_sessions b
    on b.user_id=t.user_id and b.id::text=s.browser_session_ref
   where s.task_id=t.id and s.generation=t.generation and s.ended is null
    and (b.device_id,b.device_key_id)=(c.device_id,c.device_key_id))))
 limit 1 for share of k,c;
 if not found or (t.state<>'planning' and not lemma_life.drive_live_session(t)) then
  raise exception 'Phone update required' using errcode='LD065';
 end if;
end
$$;
revoke all on function lemma_life.drive_require_chat_phone(lemma_life.drive_tasks) from public,anon,authenticated,service_role;

create or replace function public.drive_chat_request_worker(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
 p_role text,p_inputs text[],p_output text) returns boolean language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; requested jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 if actor.role<>'main' or p_role not in ('worker','reviewer','workspace') or p_role is null or p_inputs is null
 or p_output not in ('derived','checkpoint','export') or p_output is null or cardinality(p_inputs)>100
 or exists(select from unnest(p_inputs) f where not exists(select from lemma_life.drive_task_files a
   where a.task_id=t.id and a.ref=f and a.state='admitted')) then return false; end if;
 perform lemma_life.drive_require_chat_phone(t);
 requested:=jsonb_build_object('role',p_role,'inputs',p_inputs,'output',p_output,'reports_to',actor.ref);
 if not exists(select from lemma_life.drive_worker_requests r where r.task_id=t.id and r.generation=t.generation
   and r.proposal=requested and r.issued is null and r.expires>clock_timestamp()) then
  insert into lemma_life.drive_worker_requests(task_id,generation,proposal,expires)
   values(t.id,t.generation,requested,least(t.retention_until,clock_timestamp()+interval '5 minutes'));
 end if;
 return true;
end
$$;

create or replace function public.drive_chat_perform(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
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
   if p_args#>>'{p_body,kind}'='ask_owner' then perform lemma_life.drive_require_chat_phone(t); end if;
   return public.drive_task_event_post(p_owner,p_task,p_client,p_args->'p_body',
    array(select jsonb_array_elements_text(p_args->'p_mentions')),p_args->>'p_tab',p_args->>'p_profile',
    case when p_args->>'p_tab' is not null then p_generation end);
  when 'drive_security_policy' then
   return public.drive_security_policy(p_owner,p_task,p_client,p_args->'p_request');
  when 'drive_security_nominate' then
   perform lemma_life.drive_require_chat_phone(t);
   return public.drive_security_nominate(p_owner,p_task,p_client,p_args->'p_request');
  when 'drive_security_review' then
   -- Recovery returns an existing opaque receipt. Only a new clarification needs a phone.
   if p_args#>>'{p_answer,assessment}'='need_fact' then
    if lemma_life.drive_security_receipt(t,p_client,p_args->'p_answer',false) is null then
     perform lemma_life.drive_require_chat_phone(t);
    end if;
   end if;
   return public.drive_security_review(p_owner,p_task,p_client,nullif(p_args->'p_answer','null'::jsonb));
  when 'drive_task_request' then
   perform lemma_life.drive_require_chat_phone(t);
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
