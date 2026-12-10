-- BUG2094: preserve the OS-L38 site-access state and refusal metadata.
create or replace function public.life_site_access_list(p_expected_owner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  sites jsonb;
  phone uuid;
  syncing boolean := false;
  pending uuid;
begin
  for pending in select r.id from lemma_life.site_access_revocations r where r.user_id = owner_id and r.confirmed_at is null
  loop
    perform lemma_life.queue_site_access_revoke(owner_id,pending);
  end loop;
  for phone in select d.id from public.app_devices d where d.user_id = owner_id and d.platform = 'android'
  loop
    -- Only an enrolled phone with a live inventory request can still respond.
    if lemma_life.queue_site_access_sync(owner_id,phone) is not null then syncing := true; end if;
  end loop;
  with candidates as (
    select s.origin,'installed' as source,s.level,'installed' as duration,s.since,null::text as grant_id,
      case when r.confirmed_at is null then r.revoked_at end as revoked_at
    from lemma_life.site_access_installed(owner_id) s left join lateral (
      select v.* from lemma_life.site_access_revocations v where (v.user_id,v.origin) = (owner_id,s.origin) and v.grant_id is null
      order by v.revoked_at desc,v.id limit 1
    ) r on true
    where r.id is null or r.confirmed_at is null or lemma_life.site_access_restored(owner_id,s.origin,r.revoked_at)
      or exists (select 1 from lemma_life.site_access_inventory i where (i.user_id,i.origin) = (owner_id,s.origin)
        and i.observed_at > r.confirmed_at)
    union all
    select r.origin,'installed','read-only','installed',r.revoked_at,null::text,r.revoked_at
    from lemma_life.site_access_revocations r where r.user_id = owner_id and r.grant_id is null and r.confirmed_at is null
      and not exists (select 1 from lemma_life.site_access_installed(owner_id) s where s.origin = r.origin)
    union all
    select g.origin,'granted',g.level,g.duration,g.granted_at,g.grant_id,r.revoked_at
    from public.life_site_grants g left join lemma_life.site_access_revocations r
      on (r.user_id,r.grant_id) = (g.user_id,g.grant_id)
    where g.user_id = owner_id and r.confirmed_at is null
      and (r.id is not null or (g.revoked_at is null and g.expires_at > statement_timestamp() and
        exists (select 1 from public.life_device_keys k where
          (k.user_id,k.app_device_id,k.purpose) = (g.user_id,g.phone_id,'device') and k.revoked_at is null) and
        exists (select 1 from lemma_life.site_access_grant_authority(g.user_id,g.phone_id) current_pin(authority)
          where (current_pin.authority->>'rulesKeyId',current_pin.authority->>'approvalKeyId',
            current_pin.authority->>'defaultsRevision') =
            (g.rules_key_id,g.approval_key_id,split_part(g.signed_statement,chr(10),11))) and
        (g.session_id is null or not exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id::text) = (g.user_id,g.session_id))
          or exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id::text,s.device_id) = (g.user_id,g.session_id,g.phone_id)
            and s.ended_at is null and s.expires_at > statement_timestamp()))))
      and not exists (select 1 from lemma_life.site_access_installed(owner_id) s where s.origin = g.origin)
  ), current_sites as (
    select distinct on (c.origin) c.* from candidates c
    order by c.origin,c.revoked_at desc nulls last,c.since desc,c.grant_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('origin',origin,'source',source,'level',level,'duration',duration,
    'since',to_char(since at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'grant_id',grant_id,
    'status',case when revoked_at is null then 'active' else 'revoking' end) order by origin),'[]'::jsonb)
  into sites from current_sites;
  return jsonb_build_object('sites',sites,'syncing',syncing);
end
$$;

create or replace function lemma_life.rule_override(p_owner uuid,p_kind text,p_target text,p_action text,p_session uuid,
  p_exact_scope boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  with edits as (
    select p.id,p.session_id,p.decision,p.created_at as changed_at,
      jsonb_build_object('action',p.action_class,'decision',p.decision,'unsigned',p.unsigned) ||
      case when p.unsigned then '{}'::jsonb else jsonb_build_object('policyEdit',
        jsonb_build_object('statement',p.statement,'signatureBase64',p.signature),'acceptedAt',p.created_at) end as choice
      from (select user_id,id,target_kind,target,action_class,decision,session_id,statement,signature,unsigned,applied,created_at
          from lemma_life.policy_edits
        union all
        select user_id,id,target_kind,target,action_class,decision,session_id,statement,signature,unsigned,applied,created_at
          from lemma_life.browser_v2_policy_edits) p
      where (p.user_id,p.target_kind,p.target,p.action_class) = (p_owner,p_kind,p_target,p_action)
        and p.applied and (p.session_id is null or p.session_id = p_session)
  ), legacy as (
    select distinct on (r.session_id) r.id,r.session_id,r.decision,r.updated_at as changed_at,
      jsonb_build_object('action',p_action,'decision',r.decision,'unsigned',r.made_on = 'web') ||
      case when r.made_on = 'phone' then jsonb_build_object('policyEdit',jsonb_build_object(
        'statement',r.signed_statement,'signatureBase64',replace(encode(r.device_signature,'base64'),chr(10),'')),
        'acceptedAt',r.updated_at) else '{}'::jsonb end as choice
      from public.life_site_rules r where (r.user_id,r.action_class) = (p_owner,p_action)
        and (r.session_id is null or r.session_id = p_session)
        and ((p_kind = 'site' and r.origin = p_target) or (p_kind = 'group' and r.origin is null and '_' || r.group_id::text = p_target))
      order by r.session_id,lemma_life.rule_decision_rank(r.decision),r.updated_at desc,r.id
  ), choices as (
    select * from edits
    union all select * from legacy
    union all
    -- Older installed-site revocations wrote only the legacy action classes.
    -- Read the durable revoke as a permanent edit at its original time, so
    -- a later phone-approved edit still participates in the usual ordering.
    select r.id,null::uuid,'blocked',r.revoked_at,
      jsonb_build_object('action',p_action,'decision','blocked','unsigned',true)
      from lemma_life.site_access_revocations r
      where p_kind = 'site' and p_action in ('account.change','delete','secret.fill.code','secret.fill.password')
        and (r.user_id,r.origin) = (p_owner,p_target) and r.grant_id is null
  ), saved as (
    select * from choices where session_id is null order by changed_at desc,lemma_life.rule_decision_rank(decision),id limit 1
  ), session_edit as (
    select * from choices where session_id = p_session order by changed_at desc,lemma_life.rule_decision_rank(decision),id limit 1
  )
  select case when p_exact_scope and p_session is not null then (select choice from session_edit) else coalesce((
    select s.choice from session_edit s left join saved p on true
    where p.changed_at is null or
      lemma_life.rule_decision_rank(s.decision) <= lemma_life.rule_decision_rank(p.decision)
  ),(select choice from saved)) end
$$;

create or replace function public.life_browser_record_safety_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  call lemma_life.browser_calls;
  v2_steps lemma_life.browser_call_steps;
  kinds text[];
  marker jsonb;
  proof jsonb;
  enrollment public.app_device_approval_keys;
  issued_at timestamptz;
  completed_at timestamptz;
  command_start timestamptz;
  step_position integer;
  step_outcome text;
  event_type text;
  origin text;
  performed_at timestamptz;
  device uuid;
  command public.life_device_commands;
  owner_wait lemma_life.browser_owner_waits;
  progress boolean := p_outcome = 'waiting_for_owner' and (p_payload->'results'->-1->>'outcome') in ('code_waiting','passkey_required');
  handover jsonb := p_payload->'payment';
  markers jsonb := coalesce(p_payload->'audit','[]'::jsonb);
begin
  if jsonb_typeof(p_payload) is distinct from 'object' then return false; end if;
  if p_payload->>'kind' is distinct from 'steps' or
    p_payload - array['kind','results','audit','payment','site_refusal'] <> '{}'::jsonb or
    jsonb_typeof(p_payload->'results') is distinct from 'array' or
    jsonb_typeof(markers) is distinct from 'array' or jsonb_array_length(p_payload->'results') not between 1 and 5 then
    return false;
  end if;
  if p_payload ? 'site_refusal' and (
    p_outcome is distinct from 'done' or not (p_payload->'results' @> '[{"outcome":"refused"}]')
    or jsonb_typeof(p_payload->'site_refusal') is distinct from 'object'
    or (p_payload->'site_refusal') - array['origin','reason'] <> '{}'::jsonb
    or lemma_life.site_access_exact_origin(p_payload#>>'{site_refusal,origin}') is not true
    or (p_payload#>>'{site_refusal,reason}' in ('notListed','neverAsk','grantInvalid')) is not true
  ) then return false; end if;
  -- Serialize progress and terminal writes with Stop, key changes and release.
  perform 1 from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  select b.* into call from lemma_life.browser_calls b join public.life_browser_sessions s
    on (s.user_id,s.id) = (b.user_id,b.session_id) and s.mode = 'drive'
    where (b.user_id,b.command_id) = (p_owner,p_command) and b.operation = 'act' and b.scope = 'life.browser';
  if not found then return false; end if;
  select * into owner_wait from lemma_life.browser_owner_waits w where (w.user_id,w.request_key) = (p_owner,call.request_key) for update;
  if progress then
    if owner_wait.request_key is null or not lemma_life.rule_session(p_owner,p_auth_session) or
      not coalesce(lemma_life.browser_wait_permits(owner_wait,p_payload,p_outcome),false) then return false; end if;
    command := lemma_life.live_phone_command(p_owner,p_command,true);
    if command.id is null or command.status <> 'claimed' or command.version is distinct from p_version or
      p_completed_at is null or p_completed_at not between date_trunc('second',command.claimed_at) and date_trunc('second',clock_timestamp()) or
      p_completed_at < date_trunc('second',owner_wait.progress_at) or octet_length(p_result_sha256) is distinct from 32 or
      p_signature is null or not lemma_life.is_a5_result_signature(p_signature) or not exists (
        select 1 from public.life_device_keys d where (d.user_id,d.id,d.key_id) = (p_owner,command.device_key_id,p_key) and d.revoked_at is null)
    then return false; end if;
    if owner_wait.progress_digest = p_result_sha256 then
      return (owner_wait.progress_payload,owner_wait.progress_signature) = (p_payload,p_signature);
    end if;
    device := command.device_id;
    command_start := date_trunc('second',command.issued_at);
    completed_at := greatest(command.claimed_at,p_completed_at);
  else
    if not public.life_record_phone_result(p_owner,p_auth_session,p_command,p_key,p_completed_at,p_outcome,p_payload,
      p_version,p_result_sha256,p_signature) then return false; end if;
    select c.device_id,r.completed_at,date_trunc('second',c.issued_at) into strict device,completed_at,command_start from public.life_device_commands c
      join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id) where (c.user_id,c.id) = (p_owner,p_command);
  end if;
  select * into v2_steps from lemma_life.browser_call_steps s where (s.user_id,s.request_key) = (p_owner,call.request_key);
  kinds := coalesce(v2_steps.step_kinds,call.step_kinds);

  for marker in select value from jsonb_array_elements(markers) loop
    if jsonb_typeof(marker) is distinct from 'object' or
      marker - array['step_index','event','origin','approval','performed_at'] <> '{}'::jsonb or
      coalesce(marker->>'step_index','') !~ '^[0-4]$' or
      coalesce(marker->>'origin','') !~ '^https?://[^/?#@[:space:]]+$' then
      raise exception using errcode = 'LS001';
    end if;
    step_position := (marker->>'step_index')::integer + 1;
    event_type := marker->>'event';
    origin := marker->>'origin';
    step_outcome := p_payload->'results'->(step_position-1)->>'outcome';
    if step_position > cardinality(kinds) or char_length(origin) > 300 or event_type is null or
      event_type not in ('code_filled','password_filled','approved_with_passkey') or
      (event_type = 'approved_with_passkey') is distinct from (marker ? 'approval') or
      (event_type in ('code_filled','password_filled') and
        (step_outcome is distinct from 'filled' or event_type is distinct from v2_steps.fill_kinds[step_position] || '_filled')) or
      (event_type = 'approved_with_passkey' and step_outcome is distinct from
        case when kinds[step_position] = 'secure_fill' then 'filled' else 'applied' end) then
      raise exception using errcode = 'LS001';
    end if;
    proof := marker->'approval';
    enrollment := null;
    if proof is not null then
      if jsonb_typeof(proof) is distinct from 'object' or
        not (proof ?& array['enrollment_id','key_id','frame_sha256','signature_der_base64','nonce_sha256','issued_at_ms']) or
        proof - array['enrollment_id','key_id','frame_sha256','signature_der_base64','nonce_sha256','issued_at_ms'] <> '{}'::jsonb or
        coalesce(proof->>'frame_sha256','') !~ '^[0-9a-f]{64}$' or coalesce(proof->>'nonce_sha256','') !~ '^[0-9a-f]{64}$' or
        coalesce(proof->>'signature_der_base64','') !~ '^([A-Za-z0-9+/]{4}){2,24}([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' or
        jsonb_typeof(proof->'issued_at_ms') is distinct from 'number' or proof->>'issued_at_ms' !~ '^[0-9]{1,16}$' then
        raise exception using errcode = 'LS001';
      end if;
      if not lemma_life.is_a5_result_signature(decode(proof->>'signature_der_base64','base64')) or
        (proof->>'issued_at_ms')::bigint > 9007199254740991 then
        raise exception using errcode = 'LS001';
      end if;
      issued_at := to_timestamp((proof->>'issued_at_ms')::numeric/1000);
      select k.* into enrollment from public.app_device_approval_keys k
        where (k.user_id,k.device_id) = (p_owner,device) and k.id::text = lower(proof->>'enrollment_id') for share;
      if not found or issued_at < command_start or date_trunc('milliseconds',enrollment.created_at) > issued_at or enrollment.retired_at <= issued_at or
        issued_at >= completed_at + interval '1 second' or
        proof->>'key_id' is distinct from lemma_life.compressed_p256_key_id(
          decode(translate(substr(enrollment.approval_key,8),'-_','+/'),'base64')) then
        raise exception using errcode = 'LS001';
      end if;
    end if;
    if marker ? 'performed_at' and (marker->>'performed_at') !~ '^[1-9][0-9]{3}-' then raise exception using errcode = 'LS001'; end if;
    performed_at := coalesce((marker->>'performed_at')::timestamptz,completed_at);
    if performed_at < command_start or performed_at >= date_trunc('second',completed_at) + interval '1 second' then
      raise exception using errcode = 'LS001';
    end if;
    insert into lemma_life.mcp_browser_safety_receipts(
      user_id,request_key,client_id,session_id,position,step_kind,outcome,event,origin,performed_at,
      approval_proof,approval_key_id,approval_nonce_sha256,approval_public_key)
    values (p_owner,call.request_key,call.client_id,call.session_id,step_position,kinds[step_position],step_outcome,event_type,origin,
      performed_at,proof - array['nonce_sha256','issued_at_ms'],proof->>'key_id',proof->>'nonce_sha256',enrollment.approval_key)
    on conflict do nothing;
  end loop;
  -- The per-key nonce digest is unique across requests and within a batch.
  -- An exact retry already has every row. A replay or duplicate marker leaves a gap.
  if (select count(*) from lemma_life.mcp_browser_safety_receipts r
      where (r.user_id,r.request_key) = (p_owner,call.request_key) and r.event in
        ('code_filled','password_filled','approved_with_passkey')) <> jsonb_array_length(markers) then
    raise exception using errcode = 'LS001';
  end if;
  if exists (select 1 from lemma_life.browser_step_outcomes(kinds,p_payload) s
    where s.outcome = 'filled' and (
      s.kind <> 'secure_fill' or not exists (
        select 1 from lemma_life.mcp_browser_safety_receipts a join lemma_life.mcp_browser_safety_receipts f
          on (f.user_id,f.request_key,f.position,f.origin) = (a.user_id,a.request_key,a.position,a.origin)
        where (a.user_id,a.request_key,a.position) = (p_owner,call.request_key,s.ordinal)
          and a.event = 'approved_with_passkey' and f.event = v2_steps.fill_kinds[s.ordinal] || '_filled'
      ))) then
    raise exception using errcode = 'LS001';
  end if;

  if handover is not null then
    if jsonb_typeof(handover) is distinct from 'object' or handover - array['step_index','origin'] <> '{}'::jsonb or
      coalesce(handover->>'step_index','') !~ '^[0-4]$' or coalesce(handover->>'origin','') !~ '^https?://[^/?#@[:space:]]+$' or
      char_length(handover->>'origin') > 300 or p_outcome is distinct from 'handed_over' then
      raise exception using errcode = 'LS001';
    end if;
    step_position := (handover->>'step_index')::integer + 1;
    if step_position > cardinality(kinds) or step_position <> jsonb_array_length(p_payload->'results') or
      p_payload->'results'->(step_position-1)->>'outcome' is distinct from 'your_turn_payment' or exists (
        select 1 from lemma_life.browser_payment_handovers h join lemma_life.browser_calls b using (user_id,request_key)
        where (b.user_id,b.session_id,b.attachment_version) = (p_owner,call.session_id,call.attachment_version)
          and h.completed_at is null and h.command_id <> p_command) then
      raise exception using errcode = 'LS001';
    end if;
    if not exists (select 1 from lemma_life.browser_payment_handovers h where (h.user_id,h.command_id) = (p_owner,p_command)) then
      update public.life_browser_sessions set state = 'handed_over',pause_reason = 'hand_over'
        where (user_id,id) = (p_owner,call.session_id) and state = 'active';
      insert into lemma_life.browser_payment_handovers(user_id,request_key,command_id,position,step_kind,origin,started_at)
        values (p_owner,call.request_key,p_command,step_position,kinds[step_position],handover->>'origin',completed_at);
    end if;
  elsif exists (select 1 from lemma_life.browser_step_outcomes(kinds,p_payload) s where s.outcome = 'your_turn_payment') then
    raise exception using errcode = 'LS001';
  end if;
  if progress then
    update lemma_life.browser_owner_waits set waiting = true,progress_at = completed_at,progress_payload = p_payload,
      progress_digest = p_result_sha256,progress_signature = p_signature where (user_id,request_key) = (p_owner,call.request_key);
    perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed_at);
  elsif owner_wait.waiting then
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,outcome)
      select p_owner,call.request_key,call.client_id,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,p_payload) step where step.outcome <> 'unreported'
      on conflict (user_id,request_key,position,(coalesce(event,''))) do update set outcome = excluded.outcome;
  end if;
  return true;
exception when sqlstate 'LS001' then return false;
end
$$;

create or replace function public.life_browser_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<browser_begin>>
declare
  actor public.life_clients;
  policy public.life_policy;
  session public.life_browser_sessions;
  code lemma_life.browser_attach_codes;
  binding lemma_life.browser_bindings;
  command public.life_device_commands;
  chosen_session uuid := p_session;
  outcome text;
  checked_grant uuid;
  scope_name text := 'life.browser';
  call_attachment_version bigint;
  args jsonb := p_args;
  launched_at timestamptz;
  grant_expires timestamptz;
  command_expires timestamptz;
  steps integer;
  phone_steps jsonb;
  approval jsonb;
  attach_decision text;
  approved_attach_grant uuid;
  started_seq bigint;
  call_generation bigint := 0;
  step_kinds text[];
  fill_kinds text[];
  owner_window interval;
  waiting_result record;
  projected jsonb;
begin
  if p_op not in ('attach','next','snapshot','tabs','history','act') or p_wait_ms not between 1000 and 25000
    or p_tool is distinct from (case when p_op = 'act' then 'browser_act' else 'browser_read' end) then
    raise exception 'Invalid browser call' using errcode = '22023';
  end if;
  select * into policy from public.life_policy where user_id = p_owner for update;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'::jsonb; end if;
  if actor.status <> 'active' then
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,null,p_tool,p_op,'denied');
    return '{"code":"denied"}'::jsonb;
  end if;
  if p_op = 'attach' then
    checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    if checked_grant is null then
      scope_name := 'life.watch';
      checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    end if;
  else
    select b.* into binding from lemma_life.browser_bindings b join lemma_life.browser_attachment_versions v
      on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
    where (b.user_id,b.session_id,b.client_id) = (p_owner,chosen_session,actor.id);
    if found and lemma_life.grant_allows(p_owner,actor.id,binding.grant_id,binding.scope,p_oauth_client,p_auth_session) then
      scope_name := binding.scope;
      checked_grant := binding.grant_id;
      call_attachment_version := binding.attachment_version;
    end if;
  end if;
  launched_at := pg_catalog.clock_timestamp();
  if checked_grant is null then outcome := 'denied';
  elsif args is null then outcome := 'refused';
  elsif p_op = 'attach' then
    select * into code from lemma_life.browser_attach_codes c where c.user_id = p_owner
      and c.digest = pg_catalog.sha256(pg_catalog.convert_to(args->>'attach_ref','UTF8'));
    if not found or code.consumed_at is not null then outcome := 'refused';
    elsif code.expires_at <= launched_at then outcome := 'expired';
    elsif not exists (select 1 from lemma_life.browser_attachment_versions v
      where (v.user_id,v.session_id,v.version) = (p_owner,code.session_id,code.attachment_version)) then outcome := 'expired';
    else
      chosen_session := code.session_id;
      call_attachment_version := code.attachment_version;
      args := jsonb_build_object('attach_ref',code.attach_ref);
    end if;
  end if;

  if outcome is null then
    select s.* into session from public.life_browser_sessions s
      join public.life_device_keys d on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
    where (s.user_id,s.id,s.generation) = (p_owner,chosen_session,policy.generation)
      and d.revoked_at is null and s.ended_at is null and s.expires_at > launched_at and s.mode in ('drive','watch')
    for share of d;
    -- A native pause can update the session without taking the owner policy lock.
    -- Pin the current state and budget after the device key, in revocation order.
    if found then
      select s.* into session from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_key_id,s.generation) = (p_owner,chosen_session,session.device_key_id,policy.generation)
        and s.ended_at is null and s.expires_at > clock_timestamp() for no key update;
    end if;
    if not found then outcome := 'expired';
    elsif session.client_id is not null and session.client_id <> actor.id then outcome := 'denied';
    elsif session.state in ('paused','handed_over') then outcome := session.state;
    elsif exists (
      select 1 from lemma_life.browser_payment_handovers h join lemma_life.browser_calls b using (user_id,request_key)
      where (b.user_id,b.session_id,b.attachment_version) = (p_owner,session.id,call_attachment_version)
        and h.completed_at is null
    ) then outcome := 'handed_over';
    elsif p_op = 'attach' then
      scope_name := case when session.mode = 'watch' then 'life.watch' else 'life.browser' end;
      -- An owner denial for this code takes precedence over approval or trust from another session.
      select r.decision into attach_decision
        from lemma_life.mcp_access_details d join public.life_access_requests r
          on (r.user_id,r.id) = (d.user_id,d.request_id)
        where (d.user_id,d.attach_session_id,d.attach_version,r.client_id,r.generation) =
          (p_owner,session.id,code.attachment_version,actor.id,policy.generation)
          and (r.decision = 'denied' or (r.decision = 'pending' and r.deadline_at > launched_at))
        order by (r.decision = 'denied') desc limit 1;
      select * into binding from lemma_life.browser_bindings b
        where (b.user_id,b.session_id) = (p_owner,session.id);
      select g.id into approved_attach_grant from public.life_grants g
        join lemma_life.mcp_access_details d on (d.user_id,d.request_id) = (g.user_id,g.request_id)
        join lemma_life.mcp_approval_devices a on (a.user_id,a.request_id) = (d.user_id,d.request_id)
        where (g.user_id,g.client_id,g.scope,d.attach_session_id,d.attach_version,a.device_key_id) =
          (p_owner,actor.id,scope_name,session.id,code.attachment_version,session.device_key_id)
          and lemma_life.grant_allows(p_owner,actor.id,g.id,scope_name,p_oauth_client,p_auth_session)
        order by g.expires_at desc,g.id limit 1;
      checked_grant := coalesce(approved_attach_grant,case when binding.client_id = actor.id and binding.scope = scope_name and
        lemma_life.grant_allows(p_owner,actor.id,binding.grant_id,scope_name,p_oauth_client,p_auth_session)
        then binding.grant_id else lemma_life.mcp_grant(actor,scope_name,p_auth_session) end);
      if attach_decision = 'denied' then
        checked_grant := null;
        outcome := 'denied';
      elsif checked_grant is null then outcome := 'denied';
      elsif binding.client_id is not null and binding.client_id <> actor.id then outcome := 'denied';
      elsif approved_attach_grant is null and (attach_decision = 'pending' or not exists (
        select 1 from lemma_life.browser_trusted_clients t
        where (t.user_id,t.device_key_id,t.client_id,t.scope) = (p_owner,session.device_key_id,actor.id,scope_name)
      )) then outcome := 'waiting_for_owner'; end if;
    elsif session.state = 'waiting_for_chat' or session.client_id is null then outcome := 'denied';
    else
      if p_op = 'history' and not (binding.allow_history and session.allow_history) then outcome := 'denied';
      elsif p_op = 'act' then
        steps := jsonb_array_length(args->'steps');
        if session.mode <> 'drive' then outcome := 'denied';
        elsif exists (select 1 from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
          left join lemma_life.browser_call_steps v2 using (user_id,request_key)
          join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
          where (b.user_id,b.session_id,b.client_id,b.attachment_version) = (p_owner,chosen_session,actor.id,call_attachment_version)
            and w.waiting and (w.progress_at is not null or v2.request_key is not null)
            and c.status = 'claimed' and c.expires_at > clock_timestamp()) then outcome := 'waiting_for_owner';
        elsif binding.snapshot_ref is null then outcome := 'stale_ref';
        elsif steps is null or steps not between 1 and 5 then outcome := 'refused';
        elsif exists (select 1 from jsonb_array_elements(args->'steps') as s(step) where step->>'kind' = 'secure_fill'
          and not lemma_life.browser_secure_fill_enabled(p_owner,step->>'fill_kind')) then outcome := 'refused';
        elsif session.steps_used + steps > least(60,session.step_budget) then outcome := 'budget_exceeded';
        elsif exists (
          select 1 from jsonb_array_elements(args->'steps') as s(step)
          where step ? 'target_ref' and (binding.snapshot_targets->(step->>'target_ref')) is null
        ) then outcome := 'stale_ref';
        else
          select jsonb_agg(case when step ? 'target_ref'
            then jsonb_set(step,'{target_ref}',binding.snapshot_targets->(step->>'target_ref')) else step end order by position)
          into phone_steps from jsonb_array_elements(args->'steps') with ordinality as s(step,position);
          args := jsonb_build_object('snapshot_ref',binding.snapshot_ref,'steps',phone_steps);
        end if;
      end if;
    end if;
  end if;
  -- Collect the pending decision without dispatching another command. A
  -- signed payment handover is still deliverable while the owner has control.
  if p_op = 'next' and (outcome is null or outcome in ('paused','handed_over')) then
    select w.request_key,case when c.status = 'done' then 'done' when w.owner_until <= clock_timestamp()
        then 'expired' else c.status end as status,r.outcome,r.payload,w.progress_payload into waiting_result
      from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
      left join lemma_life.browser_call_steps v2 using (user_id,request_key)
      left join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
      left join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
      where (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version) =
        (p_owner,chosen_session,actor.id,checked_grant,call_attachment_version)
        and w.delivered_at is null and
        ((browser_begin.outcome is null and w.waiting and
          (w.progress_at is not null or v2.request_key is not null or c.status = 'done')) or
          (r.outcome = 'handed_over' and r.payload ? 'payment')) and
        ((c.status = 'claimed' and c.expires_at > clock_timestamp()) or
         (b.released_at is not null and c.status = 'done' and r.result_sha256 is not null) or
         (b.released_at is not null and w.owner_until <= clock_timestamp() and (c.id is null or c.status in ('claimed','expired'))))
      order by w.claim_until limit 1 for update of w;
    if found and waiting_result.status = 'claimed' then outcome := 'waiting_for_owner';
    elsif found and waiting_result.status = 'expired' then
      -- The owner deadline can elapse without another phone receipt. This
      -- closes the wait without creating evidence of a fill or approval.
      update lemma_life.browser_owner_waits set delivered_at = clock_timestamp()
        where (user_id,request_key) = (p_owner,waiting_result.request_key);
      if waiting_result.progress_payload is null then outcome := 'expired';
      else
        select jsonb_build_object('kind','steps','results',jsonb_agg(jsonb_build_object('step_index',n-1,'outcome',
          case when n = jsonb_array_length(waiting_result.progress_payload->'results') then 'expired' else step->>'outcome' end)
          order by n)) into projected from jsonb_array_elements(waiting_result.progress_payload->'results') with ordinality as a(step,n);
        perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,'expired');
        update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
        return jsonb_build_object('code','expired','details',jsonb_build_object('session',chosen_session,'untrusted',true,'payload',projected));
      end if;
    elsif found then
      update lemma_life.browser_owner_waits set delivered_at = clock_timestamp()
        where (user_id,request_key) = (p_owner,waiting_result.request_key);
      if not lemma_life.browser_safety_recorded(p_owner,waiting_result.request_key,waiting_result.payload) or
        exists (select 1 from lemma_life.mcp_browser_safety_receipts r
        where (r.user_id,r.request_key) = (p_owner,waiting_result.request_key) and r.event in ('code_filled','password_filled')
          and (not lemma_life.browser_secure_fill_enabled(p_owner,split_part(r.event,'_',1)) or
            lemma_life.rule_choice(p_owner,'site',r.origin,'secret.fill.' || split_part(r.event,'_',1),chosen_session)->>'decision' = 'blocked'))
      then outcome := 'refused';
      else
        select jsonb_build_object('kind','steps','results',jsonb_agg(jsonb_build_object('step_index',n-1,
          'outcome',step->'outcome') order by n)) into projected
          from jsonb_array_elements(waiting_result.payload->'results') with ordinality as a(step,n);
        if waiting_result.payload ? 'site_refusal' then
          projected := projected || jsonb_build_object('site_refusal',waiting_result.payload->'site_refusal');
        end if;
        perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,waiting_result.outcome);
        update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
        projected := jsonb_build_object('session',chosen_session,'untrusted',true,'payload',projected);
        return case when waiting_result.outcome = 'done' then jsonb_build_object('value',projected || '{"status":"done"}'::jsonb)
          else jsonb_build_object('code',waiting_result.outcome,'details',projected) end;
      end if;
    end if;
  end if;
  if outcome is null and p_op in ('snapshot','next') and exists (
    select 1 from lemma_life.browser_calls b join public.life_device_commands c
      on (c.user_id,c.id) = (b.user_id,b.command_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,chosen_session,call_attachment_version)
      and b.operation in ('snapshot','next') and b.released_at is null
      and c.status in ('queued','claimed') and c.expires_at > clock_timestamp()
  ) then
    -- The phone finishes one snapshot-producing read before the next is queued.
    -- HTTP release may still overlap; its generation is checked separately.
    outcome := 'refused';
  end if;
  if outcome is null then
    select expires_at into grant_expires from public.life_grants where (user_id,id) = (p_owner,checked_grant);
    -- A targetless scroll can also encounter a payment handover. The original
    -- claim deadline below still bounds dispatch on the phone.
    if p_op = 'act' and exists (select 1 from jsonb_array_elements(args->'steps') a(step)
      where step ? 'target_ref' or step->>'kind' = 'scroll') then
      owner_window := case when exists (select 1 from jsonb_array_elements(args->'steps') a(step)
        where step->>'kind' = 'secure_fill' and step->>'fill_kind' = 'code') then interval '5 minutes' else interval '2 minutes' end;
    end if;
    command_expires := least(session.expires_at,grant_expires,launched_at+coalesce(owner_window,p_wait_ms*interval '1 ms'),
      to_timestamp(p_expires_at),session.attach_expires_at,code.expires_at);
    if command_expires <= pg_catalog.clock_timestamp() then outcome := 'expired'; end if;
  end if;
  if outcome is not null then
    if outcome = 'waiting_for_owner' and p_op = 'attach' then
      approval := lemma_life.request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
        jsonb_build_object('op','request','kind',session.mode,'task',session.task),chosen_session,call_attachment_version);
      -- Keep the approval and the one browser-call receipt in this transaction.
      update lemma_life.mcp_call_details set tool = p_tool,operation = p_op,session_id = chosen_session
        where (user_id,request_key) = (p_owner,p_request_key);
      if approval ? 'code' then return approval; end if;
      return jsonb_build_object('code','waiting_for_owner','requestId',approval#>'{value,requestId}');
    end if;
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,outcome);
    return jsonb_build_object('code',outcome);
  end if;
  if p_op = 'next' then
    select e.seq into started_seq from public.life_browser_events e
      where (e.user_id,e.session_id,e.kind) = (p_owner,chosen_session,'started') and e.seq > binding.last_event_seq
      order by e.seq limit 1;
    if found then
      update lemma_life.browser_bindings b set last_event_seq = started_seq
        where (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version) =
          (p_owner,chosen_session,actor.id,checked_grant,binding.attachment_version);
      perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,'done');
      update lemma_life.mcp_call_details set session_id = chosen_session where (user_id,request_key) = (p_owner,p_request_key);
      return jsonb_build_object('value',jsonb_build_object('status','done',
        'session',jsonb_build_object('id',chosen_session,'state',session.state),
        'events',jsonb_build_array(jsonb_build_object('seq',started_seq,'kind','started'))));
    end if;
  end if;
  if p_op in ('snapshot','next','act') then
    update lemma_life.browser_bindings b set command_generation = b.command_generation + 1
      where (b.user_id,b.session_id) = (p_owner,chosen_session)
      returning b.command_generation into strict call_generation;
  end if;
  if p_op = 'attach' then
    update lemma_life.browser_attach_codes set consumed_at = launched_at,client_id = actor.id,grant_id = checked_grant
      where (user_id,digest) = (p_owner,code.digest);
  elsif p_op = 'act' then
    -- A timed-out ordinary act can still report a signed safety result. A
    -- replacement act supersedes its claim if no owner wait was reported.
    update public.life_device_commands c set cancelled_at = launched_at
      from lemma_life.browser_calls b join lemma_life.browser_owner_waits w using (user_id,request_key)
      left join lemma_life.browser_call_steps v2 using (user_id,request_key)
      where (c.user_id,c.id) = (b.user_id,b.command_id) and c.status = 'claimed' and c.expires_at > launched_at
        and (b.user_id,b.session_id,b.client_id,b.attachment_version) = (p_owner,chosen_session,actor.id,call_attachment_version)
        and (b.released_at is not null or w.claim_until <= launched_at) and w.progress_at is null and v2.request_key is null;
    update public.life_browser_sessions set steps_used = steps_used + steps where (user_id,id) = (p_owner,chosen_session);
    update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb,
      snapshot_generation = call_generation
      where (user_id,session_id) = (p_owner,chosen_session);
  end if;
  if p_op = 'history' then args := jsonb_build_object('limit',coalesce(args->'limit','20'::jsonb)); end if;
  if p_op = 'act' then
    select array_agg(wire->>'kind' order by position),
      array_agg(case when wire->>'kind' = 'secure_fill' then wire->>'fill_kind' end order by position)
    into step_kinds,fill_kinds
    from jsonb_array_elements(args->'steps') with ordinality as step(wire,position);
  end if;
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,session.device_id,policy.generation,case when p_op <> 'attach' then chosen_session end,
      checked_grant,p_request_key::text,1,p_op,args,launched_at,command_expires) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
    attachment_version,command_generation,tool,operation,allow_history,step_kinds,history_limit)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,scope_name,checked_grant,call_attachment_version,call_generation,
      p_tool,p_op,coalesce(code.allow_history,false) and session.allow_history,
      case when 'secure_fill' = any(step_kinds) then '{}'::text[] else coalesce(step_kinds,'{}'::text[]) end,
      case when p_op = 'history' then (args->>'limit')::integer end);
  if p_op = 'act' then
    insert into lemma_life.browser_owner_waits(user_id,request_key,claim_until,owner_until) values
      (p_owner,p_request_key,least(command_expires,launched_at+p_wait_ms*interval '1 ms'),command_expires);
  end if;
  if 'secure_fill' = any(step_kinds) then
    insert into lemma_life.browser_call_steps(user_id,request_key,step_kinds,fill_kinds)
      values (p_owner,p_request_key,step_kinds,fill_kinds);
  end if;
  return jsonb_build_object('command',jsonb_strip_nulls(jsonb_build_object('kind',p_op,'command_id',command.id,
    'device_id',command.device_id,'correlation_id',command.correlation_id,'session_id',command.session_id,
    'issued_at',to_char(command.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(command.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'protocol_version',1,'args',args)));
end
$$;
