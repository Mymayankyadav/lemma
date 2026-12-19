-- OS-F11: ask_owner delivery without changing the existing step families.
-- The signed-answer registry remains the authority; the phone sees the question in its owner session event feed.
create table lemma_life.cobrowse_question_delivery (
  user_id uuid not null,
  session_id uuid not null,
  step_ref uuid not null,
  payload jsonb not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  answered_at timestamptz,
  primary key (user_id,session_id,step_ref),
  foreign key (user_id,session_id,step_ref)
    references lemma_life.cobrowse_owner_questions(user_id,session_id,id) on delete cascade
);
revoke insert, update, delete, truncate on table lemma_life.cobrowse_question_delivery from anon, authenticated;
alter table lemma_life.cobrowse_question_delivery enable row level security;
-- No direct client access; the existing owner-filtered session feed is the delivery channel.

create function lemma_life.cobrowse_question_delivered_answer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state = 'answered' and old.state is distinct from new.state then
    update lemma_life.cobrowse_question_delivery d set answered_at = clock_timestamp()
      where (d.user_id,d.session_id,d.step_ref) = (new.user_id,new.session_id,new.id);
  end if;
  return new;
end
$$;
revoke all on function lemma_life.cobrowse_question_delivered_answer() from public,anon,authenticated,service_role;
create trigger cobrowse_question_delivered_answer after update on lemma_life.cobrowse_owner_questions
  for each row execute function lemma_life.cobrowse_question_delivered_answer();

create function public.life_cobrowse_deliver_question(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,
  p_expires_at bigint,p_request_key uuid,p_session uuid,p_step jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt jsonb;
  q lemma_life.cobrowse_owner_questions;
  step_id uuid;
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  browser public.life_browser_sessions;
begin
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if jsonb_typeof(p_step) is distinct from 'object' or p_step->>'kind' is distinct from 'ask_owner'
    or p_step - array['kind','id','question','choices','allow_text','expires_in','tab_ref'] <> '{}'::jsonb
    or jsonb_typeof(p_step->'id') is distinct from 'string' or pg_input_is_valid(p_step->>'id','uuid') is not true
    or jsonb_typeof(p_step->'question') is distinct from 'string' or btrim(p_step->>'question') = ''
    or jsonb_typeof(p_step->'allow_text') is distinct from 'boolean'
    or jsonb_typeof(p_step->'expires_in') is distinct from 'number'
    or (p_step->>'expires_in') !~ '^[0-9]{1,4}$'
    or (p_step ? 'tab_ref' and jsonb_typeof(p_step->'tab_ref') is distinct from 'string')
    then return '{"code":"refused"}'; end if;
  step_id := (p_step->>'id')::uuid;
  if p_step->>'id' <> step_id::text then return '{"code":"refused"}'; end if;
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session);
  end if;
  if binding.session_id is null then return '{"code":"denied"}'; end if;
  select s.* into browser from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,p_session);
  if browser.state is distinct from 'active' or lemma_life.cobrowse_owner_wait(p_owner,p_session,binding.attachment_version) is not null
    then return '{"code":"refused"}'; end if;
  if browser.steps_used + 1 > least(60,browser.step_budget) then return '{"code":"budget_exceeded"}'; end if;
  if exists (select 1 from lemma_life.cobrowse_owner_questions a where (a.user_id,a.session_id,a.id) = (p_owner,p_session,step_id))
    then return '{"code":"refused"}'; end if;
  receipt := public.life_cobrowse_open_question(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_session,
    step_id,p_step->>'question',p_step->'choices',(p_step->>'allow_text')::boolean,(p_step->>'expires_in')::integer,p_step->>'tab_ref');
  if receipt#>>'{value,state}' is distinct from 'pending' then return receipt; end if;
  select * into strict q from lemma_life.cobrowse_owner_questions a where (a.user_id,a.session_id,a.id) = (p_owner,p_session,step_id);
  insert into lemma_life.cobrowse_question_delivery(user_id,session_id,step_ref,payload,created_at,expires_at)
    values (p_owner,p_session,step_id,p_step,q.created_at,q.expires_at);
  insert into public.life_browser_events(user_id,session_id,kind,payload)
    values (p_owner,p_session,'waiting_for_owner',p_step || jsonb_build_object('expires_at',q.expires_at,'attachment_version',q.attachment_version));
  update public.life_browser_sessions s set steps_used = s.steps_used + 1 where (s.user_id,s.id) = (p_owner,p_session);
  return receipt;
end
$$;
revoke all on function public.life_cobrowse_deliver_question(uuid,uuid,uuid,bigint,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_deliver_question(uuid,uuid,uuid,bigint,uuid,uuid,jsonb) to service_role;

create or replace function public.life_cobrowse_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  browser public.life_browser_sessions;
  command public.life_device_commands;
  chosen_session uuid := p_session;
  media_sessions uuid[];
  tool text := case when p_op = 'act' then 'browser_act' else 'browser_read' end;
  blocked text;
  step_kinds text[];
  question jsonb;
  now_at timestamptz;
  deadline timestamptz;
begin
  perform lemma_life.cobrowse_provenance('mcp',tool,'Queue co-browsing command');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_op in ('act','media_info') and p_wait_ms between 1000 and 25000) is not true
    or p_request_key is null or (p_op = 'act' and p_session is null) then
    raise exception 'Invalid co-browsing command' using errcode = '22023';
  end if;
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'; end if;
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    if chosen_session is null then
      media_sessions := array(
        select eligible.session_id from lemma_life.browser_bindings b
          cross join lateral lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,b.session_id) eligible
        where (b.user_id,b.client_id) = (p_owner,actor.id) and eligible.session_id is not null
          and lemma_life.cobrowse_owner_wait(p_owner,b.session_id,eligible.attachment_version) is null
        limit 2
      );
      if cardinality(media_sessions) = 1 then chosen_session := media_sessions[1];
      elsif cardinality(media_sessions) > 1 then blocked := 'refused'; end if;
    end if;
    if chosen_session is not null then
      binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,chosen_session,true);
    end if;
  end if;
  if binding.session_id is null then blocked := coalesce(blocked,'denied');
  elsif jsonb_typeof(p_args) is distinct from 'object' or octet_length(p_args::text) > 128 * 1024 then blocked := 'refused';
  else
    -- Watch and Drive are the two persisted modes for the attached Live chat.
    -- This route never enters a Drive approval flow or clears a Drive snapshot.
    select s.* into strict browser from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,chosen_session);
    blocked := case when browser.state <> 'active' then browser.state
      else lemma_life.cobrowse_owner_wait(p_owner,chosen_session,binding.attachment_version) end;
  end if;
  if blocked is null and p_op = 'act' then
    if p_args - 'steps' <> '{}'::jsonb or jsonb_typeof(p_args->'steps') is distinct from 'array' then blocked := 'refused';
    else
      select array_agg(e.step->>'kind' order by e.position) into step_kinds
        from jsonb_array_elements(p_args->'steps') with ordinality e(step,position);
      if step_kinds = array['ask_owner'] then
        question := p_args->'steps'->0;
        if browser.steps_used + 1 > least(60,browser.step_budget) then blocked := 'budget_exceeded';
        else
          return public.life_cobrowse_deliver_question(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,chosen_session,question);
        end if;
      elsif (cardinality(step_kinds) between 1 and 5 and step_kinds <@ array['say','annotate','clear_marks','highlight','dim','hide','scroll_to'])
        is not true then blocked := 'refused';
      elsif browser.steps_used + cardinality(step_kinds) > least(60,browser.step_budget) then blocked := 'budget_exceeded'; end if;
    end if;
  elsif blocked is null and (p_args - 'tab_ref' <> '{}'::jsonb or (p_args ? 'tab_ref' and (
    jsonb_typeof(p_args->'tab_ref') is distinct from 'string' or char_length(p_args->>'tab_ref') not between 1 and 256
  ))) then blocked := 'refused'; end if;

  now_at := clock_timestamp();
  if blocked is null then
    select least(browser.expires_at,g.expires_at,to_timestamp(p_expires_at),now_at+p_wait_ms*interval '1 ms') into deadline
      from public.life_grants g where (g.user_id,g.id) = (p_owner,binding.grant_id);
    if deadline <= clock_timestamp() then blocked := 'expired'; end if;
  end if;
  if blocked is not null then
    perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,tool,p_op,blocked,binding.session_id);
    return jsonb_build_object('code',blocked);
  end if;

  insert into public.life_device_commands(user_id,device_id,session_id,generation,grant_id,correlation_id,protocol_version,
    kind,args,issued_at,expires_at)
    values (p_owner,browser.device_id,chosen_session,browser.generation,binding.grant_id,p_request_key::text,
      case when p_op = 'act' then 1 else 2 end,case when p_op = 'act' then 'act' else 'tab' end,
      case when p_op = 'act' then '{}'::jsonb else p_args end,now_at,deadline) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
      attachment_version,tool,operation)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,binding.scope,binding.grant_id,
      binding.attachment_version,tool,case when p_op = 'act' then 'cobrowse_act' else 'media_info' end);
  if p_op = 'act' then
    insert into lemma_life.cobrowse_call_steps(user_id,request_key,kinds,args) values (p_owner,p_request_key,step_kinds,p_args);
    update public.life_browser_sessions s set steps_used = s.steps_used + cardinality(step_kinds)
      where (s.user_id,s.id) = (p_owner,chosen_session);
  end if;
  return jsonb_build_object('command',lemma_life.phone_command_json(command));
end
$$;
