-- OS-L28: Browser use v2 in core (secure fill, passkey results and Browser safety settings).
-- Additive only. The v1 ledgers keep their CHECK constraints and rows. New decisions, secure-fill
-- batches and safety statuses get their own private ledgers. Replaced functions keep their signatures.
-- Filled values and raw approval frames stay off the server's stored results.
set search_path = lemma_life, pg_catalog;
create table browser_v2_policy_edits (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  target_kind text not null check (target_kind in ('site','group')),
  target text not null check (char_length(target) <= 300),
  action_class text not null check (action_class in
    ('order','send','account.create','account.change','delete','secret.fill.code','secret.fill.password')),
  decision text not null check (decision in ('blocked','passkey')),
  session_id uuid,
  statement text,
  signature text,
  request_revision text check (request_revision ~ '^[0-9a-f]{64}$'),
  unsigned boolean not null,
  applied boolean not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_id,id),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade
);
create index life_browser_v2_policy_edits_target on browser_v2_policy_edits(user_id,target_kind,target,action_class,session_id,created_at desc,id)
  where applied;

-- The step kinds of a batch that contains a secure fill. browser_calls.step_kinds stays empty for it.
create table browser_call_steps (
  user_id uuid not null,
  request_key uuid not null,
  step_kinds text[] not null check (cardinality(step_kinds) between 1 and 5
    and step_kinds <@ array['navigate','click','fill_text','select','scroll','secure_fill']),
  fill_kinds text[] not null check (cardinality(fill_kinds) = cardinality(step_kinds)
    and array_remove(fill_kinds,null) <@ array['code','password']),
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references browser_calls(user_id,request_key) on delete cascade
);

-- A claimed action may wait for its owner beyond the chat response deadline.
-- Progress uses the original signed A5 envelope. Only the terminal result goes
-- into life_device_results, so a wait never consumes or reissues the command.
create table browser_owner_waits (
  user_id uuid not null,
  request_key uuid not null,
  claim_until timestamptz not null,
  owner_until timestamptz not null check (owner_until >= claim_until),
  waiting boolean not null default false,
  progress_at timestamptz,
  progress_payload jsonb,
  progress_digest bytea,
  progress_signature bytea,
  delivered_at timestamptz,
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references browser_calls(user_id,request_key) on delete cascade,
  check ((progress_at is null) = (progress_payload is null) and
    (progress_at is null) = (progress_digest is null) and (progress_at is null) = (progress_signature is null)),
  check (progress_digest is null or (waiting and octet_length(progress_digest) = 32 and
    lemma_life.is_a5_result_signature(progress_signature)))
);
-- The owner's durable safety journal. A row is a v2 step status (event is null) or one owner event
-- for a step. An approval row keeps the frame digest, signature and the public key it was checked with.
create table mcp_browser_safety_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  request_key uuid not null,
  client_id uuid not null,
  session_id uuid not null,
  position smallint not null check (position between 1 and 5),
  step_kind text not null check (step_kind in ('navigate','click','fill_text','select','scroll','secure_fill')),
  outcome text not null check (outcome in ('applied','refused','paused','stale_ref','unreported',
    'filled','declined','expired','passkey_required','code_waiting','your_turn_payment')),
  event text check (event in ('code_filled','password_filled','approved_with_passkey','paid_in_upi_app')),
  origin text check (char_length(origin) <= 300 and origin ~ '^https?://[^/?#[:space:]]+$'),
  performed_at timestamptz check (isfinite(performed_at)),
  approval_proof jsonb,
  approval_key_id text,
  approval_nonce_sha256 text,
  approval_public_key text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_id,id),
  check ((event is null) = (origin is null) and (event is null) = (performed_at is null)),
  check ((approval_proof is not null) = (event is not distinct from 'approved_with_passkey')),
  check ((approval_proof is null) = (approval_key_id is null) and (approval_proof is null) = (approval_nonce_sha256 is null)
    and (approval_proof is null) = (approval_public_key is null)),
  check (approval_proof is null or (
    jsonb_typeof(approval_proof) = 'object'
    and approval_proof ?& array['enrollment_id','key_id','frame_sha256','signature_der_base64']
    and approval_proof - array['enrollment_id','key_id','frame_sha256','signature_der_base64'] = '{}'::jsonb
    and jsonb_typeof(approval_proof->'enrollment_id') = 'string'
    and jsonb_typeof(approval_proof->'signature_der_base64') = 'string'
    and jsonb_typeof(approval_proof->'frame_sha256') = 'string' and approval_proof->>'frame_sha256' ~ '^[0-9a-f]{64}$'
    and approval_key_id is not distinct from approval_proof->>'key_id'
    and approval_nonce_sha256 ~ '^[0-9a-f]{64}$'
    and approval_public_key ~ '^p256v1:A[g-z0-9_-][A-Za-z0-9_-]{42}$'))
);
create unique index life_browser_safety_receipt_once on mcp_browser_safety_receipts(user_id,request_key,position,coalesce(event,''));
-- A per-use passkey approval is accepted once.
create unique index life_browser_safety_approval_once on mcp_browser_safety_receipts(user_id,approval_key_id,approval_nonce_sha256)
  where approval_proof is not null;
create index life_browser_safety_receipts_by_age on mcp_browser_safety_receipts(created_at);
create index life_browser_safety_receipts_owner_time on mcp_browser_safety_receipts(user_id,(coalesce(performed_at,created_at)) desc,id);

-- A handover has an original signed request and an independent signed owner decision.
-- The command deadline ends the chat call, while the Drive attachment owns the pending payment.
create table browser_payment_handovers (
  user_id uuid not null,
  request_key uuid not null,
  command_id uuid not null,
  position smallint not null check (position between 1 and 5),
  step_kind text not null check (step_kind in ('navigate','click','fill_text','select','scroll','secure_fill')),
  origin text not null check (char_length(origin) <= 300 and origin ~ '^https?://[^/?#[:space:]]+$'),
  started_at timestamptz not null check (isfinite(started_at)),
  completed_at timestamptz check (isfinite(completed_at) and completed_at >= started_at),
  paid boolean,
  result_sha256 bytea check (octet_length(result_sha256) = 32),
  signature bytea,
  primary key (user_id,command_id),
  unique (user_id,request_key),
  foreign key (user_id,request_key) references browser_calls(user_id,request_key) on delete cascade,
  check ((completed_at is null) = (paid is null) and (paid is null) = (result_sha256 is null)
    and (paid is null) = (signature is null))
);

revoke all on table browser_v2_policy_edits,browser_call_steps,mcp_browser_safety_receipts,browser_payment_handovers,browser_owner_waits
  from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on table browser_v2_policy_edits,browser_call_steps,mcp_browser_safety_receipts,browser_payment_handovers,browser_owner_waits
  from anon,authenticated;
reset search_path;

create function lemma_life.browser_v2_action(p_action text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_action in ('order','send','account.create','account.change','delete','secret.fill.code','secret.fill.password'),false)
$$;
revoke all on function lemma_life.browser_v2_action(text) from public,anon,authenticated,service_role;

create function lemma_life.browser_rule_actions()
returns text[] language sql immutable set search_path = '' as $$
  select array['read','navigate','download','field.edit','form.submit','upload','account.sign_in',
    'order','send','account.create','account.change','delete','secret.fill.code','secret.fill.password']
$$;
revoke all on function lemma_life.browser_rule_actions() from public,anon,authenticated,service_role;

-- Replaces function: lemma_life.rule_decision_rank. Same signature; Passkey ranks between Block and Ask each time.
create or replace function lemma_life.rule_decision_rank(p_value text)
returns int language sql immutable strict set search_path = '' as $$
  select pg_catalog.array_position(array['blocked','passkey','ask-every-time','session-only','allow'],p_value)
$$;

-- Replaces function: lemma_life.rule_site_origins. Same signature; includes sites named by v2 edits.
create or replace function lemma_life.rule_site_origins(p_owner uuid)
returns table(origin text) language sql stable set search_path = '' as $$
  select s.origin from public.life_sites s where s.user_id = p_owner
  union select unnest(g.sites) from public.life_site_groups g where g.user_id = p_owner
  union select r.origin from public.life_site_rules r where r.user_id = p_owner and r.origin is not null
  union select e.target from lemma_life.policy_edits e where e.user_id = p_owner and e.target_kind = 'site' and e.applied
  union select e.target from lemma_life.browser_v2_policy_edits e where e.user_id = p_owner and e.target_kind = 'site' and e.applied
$$;

-- Replaces function: lemma_life.track_rule_group_membership. A v2 Block also guards its group members.
create or replace function lemma_life.track_rule_group_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  adds_sites boolean := not (old.sites @> new.sites);
  removes_sites boolean := not (new.sites @> old.sites);
begin
  if not (adds_sites or removes_sites) then return new; end if;
  perform lemma_life.advance_rule_edit_revision(new.user_id);
  if current_setting('role',true) = 'authenticated' and exists (
    select 1 from (
      select null::uuid as id union all select id from public.life_browser_sessions
        where user_id = old.user_id and ended_at is null and expires_at > statement_timestamp()
    ) session cross join unnest(lemma_life.browser_rule_actions()) a(action)
    cross join lateral (select lemma_life.rule_override(old.user_id,'group','_' || old.id::text,a.action,session.id)->>'decision' as value) d
    where (not lemma_life.browser_v2_action(a.action) and
      ((adds_sites and d.value <> 'blocked') or (removes_sites and d.value <> 'allow')))
      or (lemma_life.browser_v2_action(a.action) and removes_sites and d.value = 'blocked')
  ) then raise exception 'Loosening Life group membership requires phone approval' using errcode = '42501'; end if;
  return new;
end
$$;

-- Replaces function: lemma_life.rule_override. Reads both ledgers while preserving exact-scope lookup.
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

-- Replaces function: lemma_life.rule_choice. Same signature; v1 actions are unchanged.
create or replace function lemma_life.rule_choice(p_owner uuid,p_kind text,p_target text,p_action text,p_session uuid)
returns jsonb language sql stable set search_path = '' as $$
  -- Select the latest choices within each scope, then keep the strictest
  -- applicable site or group decision. Prefer direct proof on equal ranks.
  with choices(choice,group_id) as (
    select lemma_life.rule_override(p_owner,p_kind,p_target,p_action,p_session),null::uuid
    union all
    select lemma_life.rule_override(p_owner,'group','_' || g.id::text,p_action,p_session),g.id
    from public.life_site_groups g where p_kind = 'site' and g.user_id = p_owner and p_target = any(g.sites)
  )
  select coalesce((
    select choice from choices where choice is not null
    order by lemma_life.rule_decision_rank(choice->>'decision'),group_id nulls first limit 1
  ),jsonb_build_object('action',p_action,
    -- D21: order, send, account, delete and secure-fill steps need a passkey until a Block is saved.
    'decision',case when lemma_life.browser_v2_action(p_action) then 'passkey' end,'unsigned',false))
$$;

create function lemma_life.browser_secure_fill_enabled(p_owner uuid,p_kind text)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_kind in ('code','password'),false) and
    lemma_life.rule_choice(p_owner,'group','_browser_safety','secret.fill.' || p_kind,null)->>'decision' is distinct from 'blocked'
$$;
revoke all on function lemma_life.browser_secure_fill_enabled(uuid,text) from public,anon,authenticated,service_role;

-- Replaces function: public.life_site_rules_snapshot. Adds the v2 choices and switches.
create or replace function public.life_site_rules_snapshot(p_expected_owner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  state lemma_life.rule_policy_revisions;
  session_ref uuid;
  session_phone uuid;
  active_revision text;
  installed_defaults text;
  listing jsonb;
begin
  select * into state from lemma_life.rule_policy_revisions where user_id = owner_id;
  select id,device_id into session_ref,session_phone from lemma_life.active_rule_session(owner_id);
  active_revision := lemma_life.active_rule_revision(coalesce(state.revision,lemma_life.initial_rule_revision(owner_id)),
    session_ref,session_phone);
  select k.installed_defaults_revision into installed_defaults
    from public.life_device_keys k join public.life_device_keys d
      on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
    join public.app_devices phone on (phone.user_id,phone.id) = (k.user_id,k.app_device_id) and phone.platform = 'android'
    where k.user_id = owner_id and k.purpose = 'rules' and k.algorithm = 'p256' and k.revoked_at is null
      and d.purpose = 'device' and d.revoked_at is null and (session_phone is null or d.app_device_id = session_phone)
    order by k.created_at desc,k.id limit 1;
  -- AF1 imports only choices with scopedDecision. Keep new exact edits in a separate
  -- field for the v2 editor. A19 reads their effective decision from the same row.
  with targets as (
    select 'group' as kind,'_' || id::text as target,label,null::text as inherited_group
      from public.life_site_groups where user_id = owner_id
    union all
    select 'site',site.origin,coalesce(s.label,site.origin),(select min(g.label) from public.life_site_groups g
      where g.user_id = owner_id and site.origin = any(g.sites))
      from lemma_life.rule_site_origins(owner_id) site
      left join public.life_sites s on (s.user_id,s.origin) = (owner_id,site.origin)
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',t.kind,'target',t.target,'label',t.label,
    'inheritedGroup',t.inherited_group,
    'permanent',(select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,null) ||
      jsonb_build_object(case when lemma_life.browser_v2_action(a.action) then 'browserScopedDecision' else 'scopedDecision' end,
        lemma_life.rule_override(owner_id,t.kind,t.target,a.action,null,p_exact_scope => true)->'decision')
      order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)),
    'session',case when session_ref is null then '[]'::jsonb else
      (select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,session_ref) ||
        jsonb_build_object(case when lemma_life.browser_v2_action(a.action) then 'browserScopedDecision' else 'scopedDecision' end,
        lemma_life.rule_override(owner_id,t.kind,t.target,a.action,session_ref,p_exact_scope => true)->'decision')
        order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)) end)
    order by t.kind,t.label,t.target),'[]'::jsonb) into listing from targets t;
  return jsonb_build_object('revision',active_revision,
    'defaultsRevision',installed_defaults,'sessionId',session_ref,
    'sessionRevision',case when session_ref is not null then active_revision end,'targets',listing,
    'browserSafety',jsonb_build_object('smsCodes',lemma_life.browser_secure_fill_enabled(owner_id,'code'),
      'passwordFill',lemma_life.browser_secure_fill_enabled(owner_id,'password')),
    'browserSafetyRules',(select jsonb_agg(
      lemma_life.rule_choice(owner_id,'group','_browser_safety',a.action,null) ||
      jsonb_build_object('scopedDecision',lemma_life.rule_override(owner_id,'group','_browser_safety',a.action,null,true)->'decision')
      order by a.action) from unnest(array['secret.fill.code','secret.fill.password']) a(action)));
end
$$;

-- Replaces function: public.life_site_rule_accepted. Confirms exact signed receipts in either ledger.
create or replace function public.life_site_rule_accepted(p_expected_owner uuid,p_change jsonb,p_proof jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  session_ref uuid := (p_change->>'sessionId')::uuid;
begin
  return exists (select 1 from (
    select user_id,target_kind,target,action_class,decision,applied,unsigned,session_id,statement,signature,request_revision
      from lemma_life.policy_edits
    union all
    select user_id,target_kind,target,action_class,decision,applied,unsigned,session_id,statement,signature,request_revision
      from lemma_life.browser_v2_policy_edits) e
    where (e.user_id,e.target_kind,e.target,e.action_class,e.decision) =
      (owner_id,p_change->>'targetKind',p_change->>'target',p_change->>'action',p_change->>'decision')
      and e.applied and not e.unsigned and e.session_id is not distinct from session_ref
      and ((p_change->>'scope' = 'permanent' and session_ref is null) or
        (p_change->>'scope' = 'session' and session_ref = (select s.id from lemma_life.active_rule_session(owner_id) s)))
      and e.statement = p_proof->>'statement' and e.signature = p_proof->>'signature'
      and e.request_revision = p_change->>'revision');
end
$$;

-- Replaces function: lemma_life.save_rule_edit. The v2 ledger uses the same proof and revision checks.
create or replace function lemma_life.save_rule_edit(owner_id uuid,p_change jsonb,p_proof jsonb,p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  kind text := p_change->>'targetKind';
  target_ref text := p_change->>'target';
  action_wire text := p_change->>'action';
  requested text := p_change->>'decision';
  safety_switch boolean := target_ref = '_browser_safety';
  v2_action boolean := lemma_life.browser_v2_action(action_wire);
  scope text := p_change->>'scope';
  session_ref uuid := (p_change->>'sessionId')::uuid;
  current_state lemma_life.rule_policy_revisions;
  current_session public.life_browser_sessions;
  trusted_revision text;
  phone_revision text;
  enrolled_defaults text;
  enrolled_device_key uuid;
  enrolled_rules_key uuid;
  effective_prior text;
  scoped_prior text;
  signed boolean := false;
  allowed boolean;
begin
  if jsonb_typeof(p_change) is distinct from 'object' or kind is null or kind not in ('site','group')
    or target_ref is null or scope is null or scope not in ('session','permanent')
    or (scope = 'session') is distinct from (session_ref is not null)
    or lemma_life.rule_decision_rank(requested) is null or action_wire is null
    or action_wire <> all(lemma_life.browser_rule_actions())
    or (v2_action and requested not in ('blocked','passkey')) or (not v2_action and requested = 'passkey')
    or (safety_switch and (kind <> 'group' or scope <> 'permanent' or action_wire not in ('secret.fill.code','secret.fill.password')))
    or (kind = 'group' and not safety_switch
      and not exists (select 1 from public.life_site_groups g where (g.user_id,'_' || g.id::text) = (owner_id,target_ref)))
    or (kind = 'site' and not exists (select 1 from lemma_life.rule_site_origins(owner_id) s where s.origin = target_ref)) then
    raise exception 'Invalid Life site rule' using errcode = '22023';
  end if;

  -- Session opening holds a share lock here before it can advance the
  -- revision. Stop takes an update lock before it closes the active context.
  perform 1 from public.life_policy where user_id = owner_id for update;
  insert into lemma_life.rule_policy_revisions(user_id,revision)
    values (owner_id,lemma_life.initial_rule_revision(owner_id)) on conflict (user_id) do nothing;
  select * into current_state from lemma_life.rule_policy_revisions where user_id = owner_id for update;
  if p_key is not null then
    -- Enrollment and revocation lock the inventory row before its keys.
    perform 1 from public.app_devices phone where phone.user_id = owner_id and phone.platform = 'android'
      and phone.id::text = pg_catalog.split_part(p_proof->>'statement',chr(10),4) for share;
    if found then
      select k.installed_defaults_revision,d.id,k.id into enrolled_defaults,enrolled_device_key,enrolled_rules_key
        from public.life_device_keys k join public.life_device_keys d
          on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
        where (k.user_id,k.key_id) = (owner_id,p_key) and k.purpose = 'rules' and k.algorithm = 'p256'
          and k.revoked_at is null and d.purpose = 'device' and d.revoked_at is null
          and k.app_device_id::text = pg_catalog.split_part(p_proof->>'statement',chr(10),4) for share of k,d;
    end if;
  end if;
  select * into current_session from lemma_life.active_rule_session(owner_id,clock_timestamp());
  trusted_revision := lemma_life.active_rule_revision(current_state.revision,current_session.id,current_session.device_id);
  if (session_ref is not null and current_session.id is distinct from session_ref) or
    trusted_revision is distinct from p_change->>'revision' then
    return '{"applied":false,"stale":true}'::jsonb;
  end if;
  effective_prior := lemma_life.rule_choice(owner_id,kind,target_ref,action_wire,session_ref)->>'decision';
  if enrolled_device_key is not null then
    phone_revision := pg_catalog.split_part(p_proof->>'statement',chr(10),5);
    -- The phone signs the prior decision for the exact target and scope.
    scoped_prior := lemma_life.rule_override(owner_id,kind,target_ref,action_wire,session_ref,p_exact_scope => true)->>'decision';
    signed := (scope = 'permanent' or enrolled_device_key = current_session.device_key_id)
      and enrolled_defaults = pg_catalog.split_part(p_proof->>'statement',chr(10),6)
      and phone_revision ~ '^[0-9a-f]{64}$'
      and (scoped_prior is null or scoped_prior = pg_catalog.split_part(p_proof->>'statement',chr(10),11))
      and pg_catalog.split_part(p_proof->>'statement',chr(10),13)::bigint between
        lemma_life.rule_proof_not_before(owner_id,enrolled_rules_key,current_session.started_at) and
        floor(extract(epoch from pg_catalog.clock_timestamp()))
      and extract(epoch from pg_catalog.clock_timestamp()) < pg_catalog.split_part(p_proof->>'statement',chr(10),14)::bigint;
  end if;
  if signed then
    -- The statement binds the phone's prior revision. A tightening may have
    -- already reported it, but only one verified write can consume it.
    insert into lemma_life.rule_phone_revisions as r(user_id,rules_key_id,revision,accepted_at)
      values (owner_id,enrolled_rules_key,phone_revision,clock_timestamp())
    on conflict (user_id,rules_key_id,revision) do update set accepted_at = excluded.accepted_at
      where r.accepted_at is null;
    if not found then return '{"applied":false,"stale":true}'::jsonb; end if;
  end if;
  -- A failed phone proof cannot be retried as an unsigned tightening.
  allowed := case when p_proof is not null then coalesce(signed,false)
    else lemma_life.rule_decision_rank(requested) <= lemma_life.rule_decision_rank(coalesce(effective_prior,'blocked')) end;
  if v2_action then
    insert into lemma_life.browser_v2_policy_edits(user_id,target_kind,target,action_class,decision,session_id,statement,signature,request_revision,unsigned,applied)
      values (owner_id,kind,target_ref,action_wire,requested,session_ref,left(p_proof->>'statement',1024),left(p_proof->>'signature',128),
        trusted_revision,not coalesce(signed,false),allowed);
  else
    insert into lemma_life.policy_edits(user_id,target_kind,target,action_class,decision,session_id,statement,signature,request_revision,unsigned,applied)
      values (owner_id,kind,target_ref,action_wire,requested,session_ref,left(p_proof->>'statement',1024),left(p_proof->>'signature',128),
        trusted_revision,not coalesce(signed,false),allowed);
  end if;
  -- Advance the editor's optimistic-lock token independently of the phone's
  -- authorization revision, which comes from the verified statement.
  if allowed then
    perform lemma_life.advance_rule_edit_revision(owner_id,not signed);
    -- The owner policy lock also guards enqueue and the signed result transaction.
    if safety_switch and requested = 'blocked' then
      update public.life_device_commands c set cancelled_at = pg_catalog.clock_timestamp()
        from lemma_life.browser_call_steps steps join lemma_life.browser_calls b using (user_id,request_key)
        where (c.user_id,c.id) = (b.user_id,b.command_id) and c.user_id = owner_id and c.status in ('queued','claimed')
          and split_part(action_wire,'.',3) = any(steps.fill_kinds);
    end if;
  end if;
  return jsonb_build_object('applied',allowed,'unsigned',not coalesce(signed,false));
end
$$;

-- Replaces function: public.life_browser_begin. Secure fills use the normal bounded Drive queue.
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
    if p_op = 'act' and exists (select 1 from jsonb_array_elements(args->'steps') a(step) where step ? 'target_ref') then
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

create function lemma_life.browser_step_outcomes(p_kinds text[],p_payload jsonb)
returns table(ordinal integer,kind text,outcome text) language sql immutable set search_path = '' as $$
  select step.position::integer,step.kind,case when reported.value in ('applied','refused','paused','stale_ref',
      'filled','declined','expired','passkey_required','code_waiting','your_turn_payment') then reported.value else 'unreported' end
  from unnest(p_kinds) with ordinality as step(kind,position)
  cross join lateral (select p_payload->'results'->((step.position-1)::integer)->>'outcome' as value) reported
$$;
revoke all on function lemma_life.browser_step_outcomes(text[],jsonb) from public,anon,authenticated,service_role;

create or replace function lemma_life.live_phone_command(p_owner uuid,p_command uuid,p_for_result boolean default false)
returns public.life_device_commands language plpgsql set search_path = '' as $$
declare
  command public.life_device_commands;
  binding record;
  after_release boolean := false;
  session public.life_browser_sessions;
begin
  perform 1 from public.life_policy where user_id = p_owner and enabled for share;
  if not found then return null; end if;
  select c.* into command from public.life_device_commands c
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    where (c.user_id,c.id) = (p_owner,p_command) and c.status in ('queued','claimed','done') and c.expires_at > clock_timestamp();
  if not found then return null; end if;
  -- Revoking a device locks its key before cancelling its commands.
  perform 1 from public.life_device_keys d where (d.user_id,d.app_device_id,d.id) =
    (p_owner,command.device_id,command.device_key_id) and d.purpose = 'device' and d.revoked_at is null for share;
  if not found then return null; end if;
  select * into command from public.life_device_commands c
    where (c.user_id,c.id) = (p_owner,p_command) and c.status in ('queued','claimed','done') and c.expires_at > clock_timestamp()
    for no key update;
  if not found then return null; end if;

  -- The result can arrive between the last poll and HTTP release. Once
  -- its claim deadline has passed, only the signed owner-settlement path is live.
  if p_for_result and command.kind = 'act' and command.status = 'claimed' then
    update lemma_life.browser_owner_waits w set waiting = true from lemma_life.browser_calls b
      where (b.user_id,b.command_id) = (p_owner,p_command) and (w.user_id,w.request_key) = (b.user_id,b.request_key)
        and b.released_at is null and not w.waiting and w.claim_until <= clock_timestamp();
  end if;
  if command.kind = 'lookup' then
    select t.client_id,t.grant_id,t.calling_session,t.id as session_id,'life.lookup' as scope
      into binding from lemma_life.lookup_tasks t where (t.user_id,t.id) = (p_owner,p_command)
        and t.cancelled_at is null and t.recipe_ref = command.args->>'recipe_id'
        and lemma_life.lookup_recipe_current(t);
  else
    select b.client_id,b.grant_id,b.calling_session,b.session_id,b.scope,b.released_at
      into binding from lemma_life.browser_calls b
        join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) =
          (b.user_id,b.session_id,b.attachment_version)
        left join lemma_life.browser_owner_waits w on (w.user_id,w.request_key) = (b.user_id,b.request_key)
      where (b.user_id,b.command_id) = (p_owner,p_command) and (
        (b.released_at is null and (w.request_key is null or w.claim_until > clock_timestamp())) or
        (p_for_result and w.waiting and command.status in ('claimed','done')));
    if found then after_release := binding.released_at is not null; end if;
  end if;
  if not found or command.grant_id is distinct from binding.grant_id then return null; end if;
  select s.* into session from public.life_browser_sessions s
    where (s.user_id,s.id,s.device_id,s.device_key_id,s.generation) =
      (p_owner,binding.session_id,command.device_id,command.device_key_id,command.generation)
      and (s.client_id = binding.client_id or (command.kind = 'attach' and s.client_id is null))
      and (command.kind <> 'lookup' or (s.mode = 'lookup' and s.state = 'active'))
      and (not after_release or s.state = 'active') and s.ended_at is null and s.expires_at > clock_timestamp() for share;
  if not found then return null; end if;
  if command.kind = 'act' and command.status in ('claimed','done') and session.state in ('paused','handed_over') then
    -- A takeover can interrupt a batch after a step has run. Preserve the
    -- claim for signed step results and return no work on a repeated claim.
    if not p_for_result then return null; end if;
  elsif command.kind <> 'lookup' and (
    session.state in ('paused','handed_over') or (command.kind <> 'attach' and session.state <> 'active')
    or (command.kind = 'history' and (not session.allow_history or not exists (
      select 1 from lemma_life.browser_bindings b where (b.user_id,b.session_id,b.client_id) =
        (p_owner,session.id,binding.client_id) and b.allow_history)))
  ) then
    update public.life_device_commands set status = 'cancelled'
      where (user_id,id) = (p_owner,p_command) and status in ('queued','claimed');
    return null;
  end if;
  if not exists (select 1 from public.life_clients c where (c.user_id,c.id) = (p_owner,binding.client_id)
    and (lemma_life.mcp_actor(p_owner,c.oauth_client_id,binding.calling_session,ceil(extract(epoch from command.expires_at))::bigint)).status = 'active'
    and lemma_life.grant_allows(p_owner,c.id,binding.grant_id,binding.scope,c.oauth_client_id,binding.calling_session)) then
    return null;
  end if;
  return command;
end
$$;

-- A later receipt must preserve the committed prefix and its redacted proof.
-- A plain "applied" cannot settle an owner wait without a matching passkey.
create function lemma_life.browser_wait_permits(w lemma_life.browser_owner_waits,p_payload jsonb,p_outcome text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  results jsonb := p_payload->'results';
  prior jsonb := w.progress_payload->'results';
  position integer;
  marker jsonb;
  payment boolean := p_outcome = 'handed_over' and p_payload ? 'payment';
begin
  if not coalesce(w.waiting,false) then return true; end if;
  if p_payload->>'kind' is distinct from 'steps' or jsonb_typeof(results) is distinct from 'array' or
    p_outcome not in ('done','refused','waiting_for_owner','paused','stale_ref','handed_over') then return false; end if;
  if prior is not null then
    position := jsonb_array_length(prior)-1;
    if jsonb_array_length(results) <= position or exists (select 1 from generate_series(0,position-1) n
      where prior->n is distinct from results->n) or not (coalesce(p_payload->'audit','[]') @>
        coalesce(w.progress_payload->'audit','[]')) then return false; end if;
    marker := results->position;
    return marker->>'outcome' in ('filled','declined','expired','passkey_required','code_waiting','paused','refused','stale_ref') or
      (payment and marker->>'outcome' = 'your_turn_payment') or
      (marker->>'outcome' = 'applied' and exists (select 1 from jsonb_array_elements(p_payload->'audit') a
        where a->>'event' = 'approved_with_passkey' and a->'step_index' = to_jsonb(position)));
  end if;
  return payment or exists (select 1 from jsonb_array_elements(results) a where a->>'outcome' in
    ('filled','declined','expired','passkey_required','code_waiting')) or exists (
      select 1 from jsonb_array_elements(p_payload->'audit') a where a->>'event' = 'approved_with_passkey');
end
$$;
revoke all on function lemma_life.browser_wait_permits(lemma_life.browser_owner_waits,jsonb,text) from public,anon,authenticated,service_role;

create or replace function public.life_record_phone_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  command public.life_device_commands;
  completed timestamptz;
  owner_wait lemma_life.browser_owner_waits;
begin
  -- Serialize result writes with Stop, approval changes and device revocation.
  perform 1 from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > clock_timestamp()) for share;
  if not found then return false; end if;
  command := lemma_life.live_phone_command(p_owner,p_command,true);
  if command.id is null or command.status not in ('claimed','done') or p_completed_at is null or
    octet_length(p_result_sha256) is distinct from 32 or p_signature is null or
    not lemma_life.is_a5_result_signature(p_signature) or
    p_completed_at not between date_trunc('second',command.claimed_at) and date_trunc('second',clock_timestamp())
    or not exists (select 1 from public.life_device_keys d
      where (d.user_id,d.id,d.key_id) = (p_owner,command.device_key_id,p_key) and d.revoked_at is null)
  then return false; end if;
  if command.kind = 'act' then
    select w.* into owner_wait from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
      where (b.user_id,b.command_id) = (p_owner,p_command);
    if not coalesce(lemma_life.browser_wait_permits(owner_wait,p_payload,p_outcome),false) or
      p_completed_at < date_trunc('second',owner_wait.progress_at) then return false; end if;
  end if;
  if command.kind = 'lookup' and (p_outcome is null or p_outcome not in ('pending','done','refused')
    or p_payload->>'outcome' is distinct from p_outcome) then
    return false;
  end if;
  completed := greatest(command.claimed_at,p_completed_at);
  if command.status = 'done' then
    return exists (select 1 from public.life_device_results r where (r.user_id,r.command_id) = (p_owner,p_command)
      and (r.outcome,r.payload,r.completed_at,r.result_sha256,r.signature) =
        (p_outcome,p_payload,completed,p_result_sha256,p_signature));
  end if;
  if command.version is distinct from p_version then return false; end if;
  -- A pending Lookup acknowledges progress on the claim. Only a terminal
  -- result completes the command and is released through the gateway.
  if command.kind = 'lookup' and p_outcome = 'pending' then
    perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed);
    return true;
  end if;
  if command.expires_at <= clock_timestamp() then return false; end if;
  insert into public.life_device_results(user_id,command_id,outcome,payload,completed_at,result_sha256,signature)
    values (p_owner,p_command,p_outcome,p_payload,completed,p_result_sha256,p_signature) on conflict do nothing;
  if not found then return false; end if;
  update public.life_device_commands set status = 'done' where (user_id,id) = (p_owner,p_command);
  if command.kind = 'lookup' then
    update lemma_life.lookup_tasks set completed_at = completed where (user_id,id) = (p_owner,p_command);
  end if;
  perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed);
  return true;
end
$$;

-- The queued A5 device is the only authority for its separate approval key.
create function public.life_browser_approval_authority(p_owner uuid,p_request_key uuid,p_enrollment uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('enrollment_id',k.id,'approval_key',k.approval_key,'created_at',k.created_at,'retired_at',k.retired_at)
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.app_device_approval_keys k on (k.user_id,k.device_id) = (c.user_id,c.device_id)
    where (b.user_id,b.request_key,k.id) = (p_owner,p_request_key,p_enrollment) and b.operation = 'act' and b.scope = 'life.browser'
  ),'{}'::jsonb)
$$;
revoke all on function public.life_browser_approval_authority(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_approval_authority(uuid,uuid,uuid) to service_role;

-- The edge verifies the A5 result and each A18 signature before SQL sees the
-- value-free projection. This stores the result and its owner evidence together.
create function public.life_browser_record_safety_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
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
    p_payload - array['kind','results','audit','payment'] <> '{}'::jsonb or
    jsonb_typeof(p_payload->'results') is distinct from 'array' or
    jsonb_typeof(markers) is distinct from 'array' or jsonb_array_length(p_payload->'results') not between 1 and 5 then
    return false;
  end if;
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
revoke all on function public.life_browser_record_safety_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_record_safety_result(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea) to service_role;

create function lemma_life.browser_safety_recorded(p_owner uuid,p_request uuid,p_payload jsonb)
returns boolean language sql stable set search_path = '' as $$
  select case when jsonb_typeof(coalesce(p_payload->'results','[]')) is distinct from 'array' or
    jsonb_typeof(coalesce(p_payload->'audit','[]')) is distinct from 'array' then false
  else
    jsonb_array_length(coalesce(p_payload->'audit','[]')) = (select count(*) from lemma_life.mcp_browser_safety_receipts r
      where (r.user_id,r.request_key) = (p_owner,p_request) and r.event in ('code_filled','password_filled','approved_with_passkey'))
    and ((p_payload ? 'payment') = exists (
      select 1 from lemma_life.browser_payment_handovers h where (h.user_id,h.request_key) = (p_owner,p_request)))
    and not exists (
      select 1 from jsonb_array_elements(coalesce(p_payload->'results','[]')) s(step)
      where (step->>'outcome' = 'filled' and jsonb_array_length(coalesce(p_payload->'audit','[]')) = 0)
        or (step->>'outcome' = 'your_turn_payment' and not (p_payload ? 'payment')))
  end
$$;
revoke all on function lemma_life.browser_safety_recorded(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- The original Drive attachment and device key still govern a later owner
-- decision. Command expiry and chat release aren't part of payment authority.
create function lemma_life.browser_payment_context(p_owner uuid,p_command uuid)
returns table(session_id uuid,device_id uuid,device_key_id uuid,key_id text,public_key bytea,version bigint,step_position smallint)
language sql stable set search_path = '' as $$
  select s.id,c.device_id,d.id,d.key_id,d.public_key,c.version,h.position
    from lemma_life.browser_payment_handovers h join lemma_life.browser_calls b using (user_id,request_key)
    join public.life_device_commands c on (c.user_id,c.id) = (h.user_id,h.command_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation) and p.enabled
    join public.life_browser_sessions s on (s.user_id,s.id,s.device_id,s.device_key_id,s.generation,s.client_id) =
      (b.user_id,b.session_id,c.device_id,c.device_key_id,p.generation,b.client_id)
    join public.life_device_keys d on (d.user_id,d.id,d.app_device_id) = (s.user_id,s.device_key_id,s.device_id)
    join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
    where (h.user_id,h.command_id) = (p_owner,p_command) and c.status = 'done' and s.mode = 'drive'
      and s.ended_at is null and s.expires_at > statement_timestamp() and d.revoked_at is null
$$;
revoke all on function lemma_life.browser_payment_context(uuid,uuid) from public,anon,authenticated,service_role;

create function public.life_browser_payment_authority(p_owner uuid,p_auth_session uuid,p_command uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('command',jsonb_build_object('kind','payment_completion','protocol_version',1,'command_id',p_command,
    'device_id',c.device_id,'session_id',c.session_id,'step_index',c.step_position-1),'keyId',c.key_id,
    'publicKey',encode(c.public_key,'hex'),'version',c.version)
  from lemma_life.browser_payment_context(p_owner,p_command) c
  where lemma_life.rule_session(p_owner,p_auth_session)
$$;
revoke all on function public.life_browser_payment_authority(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_payment_authority(uuid,uuid,uuid) to service_role;

create function public.life_browser_record_payment(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  context record;
  handover lemma_life.browser_payment_handovers;
  completion timestamptz;
  confirmed_paid boolean;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' then return false; end if;
  if p_outcome is distinct from 'done' or p_payload->>'kind' is distinct from 'payment_completion' or
    p_payload - array['kind','step_index','outcome'] <> '{}'::jsonb or
    coalesce(p_payload->>'outcome','') not in ('paid','cancelled') or
    p_completed_at is null or not isfinite(p_completed_at) or octet_length(p_result_sha256) is distinct from 32 or
    not coalesce(lemma_life.is_a5_result_signature(p_signature),false) then return false; end if;
  -- Serialize with Stop, device revocation and changes to the attachment.
  perform 1 from public.life_policy where user_id = p_owner and enabled for update;
  if not found then return false; end if;
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > clock_timestamp()) for share;
  if not found then return false; end if;
  select * into context from lemma_life.browser_payment_context(p_owner,p_command);
  if not found or context.key_id is distinct from p_key or context.version is distinct from p_version or
    to_jsonb(context.step_position-1) is distinct from p_payload->'step_index' then return false; end if;
  perform 1 from public.life_device_keys d where (d.user_id,d.id) = (p_owner,context.device_key_id) and d.revoked_at is null for share;
  if not found then return false; end if;
  perform 1 from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,context.session_id)
    and s.ended_at is null and s.expires_at > clock_timestamp() for no key update;
  if not found then return false; end if;
  select * into strict handover from lemma_life.browser_payment_handovers h where (h.user_id,h.command_id) = (p_owner,p_command);
  if p_completed_at not between date_trunc('second',handover.started_at) and date_trunc('second',clock_timestamp()) then return false; end if;
  completion := greatest(handover.started_at,p_completed_at);
  confirmed_paid := p_payload->>'outcome' = 'paid';
  if handover.completed_at is not null then
    return (handover.completed_at,handover.paid,handover.result_sha256,handover.signature) =
      (completion,confirmed_paid,p_result_sha256,p_signature);
  end if;
  update lemma_life.browser_payment_handovers h set completed_at = completion,paid = confirmed_paid,
    result_sha256 = p_result_sha256,signature = p_signature where (h.user_id,h.command_id) = (p_owner,p_command);
  if confirmed_paid then
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,
      outcome,event,origin,performed_at)
      select p_owner,b.request_key,b.client_id,b.session_id,handover.position,handover.step_kind,
        'your_turn_payment','paid_in_upi_app',handover.origin,completion
      from lemma_life.browser_calls b where (b.user_id,b.request_key) = (p_owner,handover.request_key);
  end if;
  return true;
end
$$;
revoke all on function public.life_browser_record_payment(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_record_payment(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea) to service_role;

-- Replaces function: public.life_browser_release. The v1 gates also govern safety results.
create or replace function public.life_browser_poll(p_owner uuid,p_request_key uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.command_id is not null then
      jsonb_build_object('state','result','result',jsonb_build_object('outcome',r.outcome,'protocol_version',1,
        'command_id',r.command_id,'completed_at',to_char(r.completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'payload',r.payload))
      else '{"state":"pending"}'::jsonb end
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation)
    left join lateral (
      select c.id as command_id,'waiting_for_owner' as outcome,w.progress_at as completed_at,w.progress_payload as payload,0 as priority
        from lemma_life.browser_owner_waits w where (w.user_id,w.request_key) = (b.user_id,b.request_key) and w.progress_at is not null
      union all select d.command_id,d.outcome,d.completed_at,d.payload,1 from public.life_device_results d
        where (d.user_id,d.command_id) = (c.user_id,c.id) and c.status = 'done' and d.result_sha256 is not null
      order by priority limit 1
    ) r on true
    where (b.user_id,b.request_key) = (p_owner,p_request_key) and p.enabled
      and b.released_at is null and c.status in ('queued','claimed','done') and s.ended_at is null
      and (s.state not in ('paused','handed_over') or (c.kind = 'act' and c.status in ('claimed','done')))
      and (r.command_id is not null or c.expires_at > statement_timestamp())
  ),'{"state":"closed"}'::jsonb)
$$;

create or replace function public.life_browser_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_completed_at timestamptz,p_valid boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy public.life_policy;
  call lemma_life.browser_calls;
  device_result public.life_device_results;
  grant_id uuid;
  outcome text;
  t timestamptz;
  targets jsonb;
  aliases jsonb;
  next_ref integer;
  target_count integer;
  accepted_generation bigint;
  session public.life_browser_sessions;
  v2_steps lemma_life.browser_call_steps;
  kinds text[];
  suppressed boolean := false;
  progress_at timestamptz;
  projected_progress jsonb;
  progress_receipt boolean := false;
  keep_claim boolean := false;
begin
  select * into policy from public.life_policy where user_id = p_owner for update;
  select * into call from lemma_life.browser_calls b
    where (b.user_id,b.request_key,b.calling_session) = (p_owner,p_request_key,p_auth_session)
      and b.released_at is null for update;
  if not found then return '{"code":"expired"}'::jsonb; end if;
  select * into actor from public.life_clients where (user_id,id,oauth_client_id) = (p_owner,call.client_id,p_oauth_client);
  if not found then return '{"code":"denied"}'::jsonb; end if;
  if (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status = 'active' and
    lemma_life.grant_allows(p_owner,actor.id,call.grant_id,call.scope,p_oauth_client,p_auth_session) then
    grant_id := call.grant_id;
  end if;
  t := pg_catalog.clock_timestamp();
  select s.* into session from public.life_browser_sessions s join public.life_device_keys d
    on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
    where (s.user_id,s.id,s.generation) = (p_owner,call.session_id,policy.generation)
      and s.ended_at is null and s.expires_at > t and d.revoked_at is null for share of d;
  if found then
    select s.* into session from public.life_browser_sessions s
      where (s.user_id,s.id,s.device_key_id,s.generation) = (p_owner,call.session_id,session.device_key_id,policy.generation)
        and s.ended_at is null and s.expires_at > clock_timestamp() for no key update;
  end if;
  if grant_id is null then outcome := 'expired';
  elsif p_valid is distinct from true then outcome := 'refused';
  elsif session.id is null then outcome := 'expired';
  -- A verified act completion carries step outcomes only. Keep checking its
  -- attachment and signed result during a pause or handover.
  elsif session.state in ('paused','handed_over') and (call.operation <> 'act' or p_completed_at is null)
    then outcome := session.state;
  elsif call.operation = 'history' and not session.allow_history then outcome := 'denied';
  elsif not exists (select 1 from lemma_life.browser_attachment_versions v
    where (v.user_id,v.session_id,v.version) = (p_owner,call.session_id,call.attachment_version)) then outcome := 'expired';
  elsif call.operation <> 'attach' and not exists (select 1 from lemma_life.browser_bindings b
    where (b.user_id,b.session_id,b.client_id) = (p_owner,call.session_id,actor.id)) then outcome := 'denied';
  elsif p_completed_at is null then outcome := 'needs_phone';
  else
    select r.* into device_result from public.life_device_results r
      join public.life_device_commands c on (c.user_id,c.id) = (r.user_id,r.command_id)
    where (r.user_id,r.command_id,c.grant_id) = (p_owner,call.command_id,call.grant_id) and c.status = 'done'
      and r.result_sha256 is not null
      and r.completed_at between c.issued_at and c.expires_at
      and date_trunc('second',r.completed_at) = p_completed_at;
    select w.progress_at,w.progress_payload into progress_at,projected_progress from lemma_life.browser_owner_waits w
      where (w.user_id,w.request_key) = (p_owner,p_request_key) and date_trunc('second',w.progress_at) = p_completed_at;
    if found then
      device_result.command_id := call.command_id;
      device_result.outcome := 'waiting_for_owner';
      device_result.payload := projected_progress;
      device_result.completed_at := progress_at;
      progress_receipt := true;
    end if;
    if device_result.command_id is null then
      outcome := case when session.state in ('paused','handed_over') then session.state else 'expired' end;
    elsif device_result.outcome = 'done' and call.operation = 'history' then
      -- Keep the requested bound even after expired command arguments are scrubbed.
      if call.history_limit is null or device_result.payload->>'kind' is distinct from 'history'
        or jsonb_typeof(device_result.payload->'items') is distinct from 'array' then outcome := 'refused';
      elsif jsonb_array_length(device_result.payload->'items') > call.history_limit then outcome := 'refused'; end if;
    elsif device_result.outcome = 'done' and call.operation = 'attach' then
      if device_result.payload->>'session_id' is distinct from call.session_id::text then outcome := 'refused';
      elsif exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,call.session_id)
        and ((s.client_id is not null and s.client_id <> actor.id) or s.attach_expires_at <= t)) then outcome := 'expired';
      else
        update public.life_browser_sessions set client_id = actor.id,
          state = case when state = 'waiting_for_chat' then 'active' else state end,
          attach_code_hash = null,attach_expires_at = null
          where (user_id,id) = (p_owner,call.session_id);
        insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version,allow_history)
          values (p_owner,call.session_id,actor.id,call.scope,call.grant_id,call.attachment_version,call.allow_history and session.allow_history)
          on conflict (user_id,session_id) do update set client_id = excluded.client_id,
            scope = excluded.scope,grant_id = excluded.grant_id,attachment_version = excluded.attachment_version,
            allow_history = excluded.allow_history,snapshot_ref = null,snapshot_targets = '{}'::jsonb;
        insert into lemma_life.browser_trusted_clients(user_id,device_key_id,client_id,scope)
          values (p_owner,session.device_key_id,actor.id,call.scope) on conflict do nothing;
      end if;
    elsif device_result.outcome = 'done' and call.operation in ('snapshot','next') and device_result.payload->>'kind' = 'snapshot' then
      if device_result.payload#>>'{document,session_id}' is distinct from call.session_id::text then outcome := 'refused';
      else
        targets := device_result.payload#>'{document,targets}';
        target_count := jsonb_array_length(targets);
        select next_target_ref,snapshot_generation into strict next_ref,accepted_generation from lemma_life.browser_bindings
          where (user_id,session_id) = (p_owner,call.session_id);
        if call.command_generation < accepted_generation then
          outcome := 'stale_ref';
        elsif next_ref + target_count > 100000 then
          outcome := 'budget_exceeded';
          update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb,
            snapshot_generation = call.command_generation
            where (user_id,session_id) = (p_owner,call.session_id);
        else
          -- Chat references never repeat in one session. A late action from a
          -- previous snapshot must be refused rather than resolve to a new target.
          select coalesce(jsonb_object_agg(alias,target->'target_ref'),'{}'::jsonb),
            coalesce(jsonb_agg(jsonb_set(target,'{target_ref}',to_jsonb(alias)) order by position),'[]'::jsonb)
          into aliases,targets
          from (select target,position,'e' || (next_ref + position - 1) as alias
            from jsonb_array_elements(targets) with ordinality as s(target,position)) projected;
          update lemma_life.browser_bindings set snapshot_ref = device_result.payload#>>'{document,snapshot_ref}',
            snapshot_targets = aliases,next_target_ref = next_ref + target_count,snapshot_generation = call.command_generation
            where (user_id,session_id) = (p_owner,call.session_id);
          device_result.payload := jsonb_set(device_result.payload,'{document,targets}',targets);
        end if;
      end if;
    end if;
  end if;
  select * into v2_steps from lemma_life.browser_call_steps s where (s.user_id,s.request_key) = (p_owner,p_request_key);
  kinds := coalesce(v2_steps.step_kinds,call.step_kinds);
  if outcome is null and device_result.command_id is not null and call.operation = 'act' then
    if not progress_receipt and not lemma_life.browser_safety_recorded(p_owner,p_request_key,device_result.payload) then
      device_result.payload := null;
      outcome := 'refused';
      suppressed := true;
    elsif exists (
      select 1 from unnest(v2_steps.fill_kinds) s(kind)
      where s.kind is not null and not lemma_life.browser_secure_fill_enabled(p_owner,s.kind)
    ) or exists (
      select 1 from lemma_life.mcp_browser_safety_receipts r
      where (r.user_id,r.request_key) = (p_owner,p_request_key) and r.event in ('code_filled','password_filled')
        and lemma_life.rule_choice(p_owner,'site',r.origin,
          'secret.fill.' || v2_steps.fill_kinds[r.position],call.session_id)->>'decision' = 'blocked'
    ) then
      -- Keep the owner's completed-fill evidence when the chat can no longer see the result.
      outcome := 'refused';
      suppressed := true;
    end if;
  end if;
  if p_completed_at is null and p_valid and outcome = 'needs_phone' then
    -- An unclaimed command still dies with the HTTP call. Only the original
    -- device claim can later submit an owner-approved terminal receipt.
    update lemma_life.browser_owner_waits w set waiting = true from public.life_device_commands c
      where (w.user_id,w.request_key) = (p_owner,p_request_key) and (c.user_id,c.id) = (p_owner,call.command_id)
        and c.expires_at > t and (c.status = 'claimed' or (c.status = 'done' and exists (
          select 1 from public.life_device_results r where (r.user_id,r.command_id) = (c.user_id,c.id) and r.result_sha256 is not null
            and r.payload->>'kind' = 'steps' and (r.payload ? 'audit' or r.payload->'results'->-1->>'outcome' in ('declined','expired')))));
    keep_claim := found;
    if keep_claim and v2_steps.request_key is not null then outcome := 'waiting_for_owner'; end if;
  elsif device_result.command_id is not null and not progress_receipt then
    update lemma_life.browser_owner_waits set delivered_at = t where (user_id,request_key) = (p_owner,p_request_key);
  end if;
  outcome := coalesce(outcome,device_result.outcome,'expired');
  update lemma_life.browser_calls set released_at = t where (user_id,request_key) = (p_owner,p_request_key);
  if (p_completed_at is null and not keep_claim) or outcome in ('paused','handed_over') then
    update public.life_device_commands set cancelled_at = t
      where (user_id,id) = (p_owner,call.command_id) and status in ('queued','claimed');
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,call.scope,grant_id,call.tool,call.operation,outcome);
  update lemma_life.mcp_call_details set session_id = call.session_id where (user_id,request_key) = (p_owner,p_request_key);
  if call.operation = 'act' then
    insert into lemma_life.mcp_browser_step_receipts(user_id,request_key,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind <> 'secure_fill' and step.outcome in ('applied','refused','paused','stale_ref','unreported');
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.client_id,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind = 'secure_fill' or step.outcome not in ('applied','refused','paused','stale_ref','unreported')
      on conflict do nothing;
    device_result.payload := device_result.payload - array['audit','payment'];
  end if;
  if outcome <> 'done' then
    return jsonb_build_object('code',outcome) || case when device_result.outcome = outcome and not suppressed then
      jsonb_build_object('details',jsonb_build_object('session',call.session_id,'payload',device_result.payload,'untrusted',true))
      else '{}'::jsonb end;
  end if;
  return jsonb_build_object('value',jsonb_build_object('status',outcome,'session',call.session_id,'payload',device_result.payload));
end
$$;

-- Replaces function: public.life_security_audit. Exposes fixed safety events, sites and times.
create or replace function public.life_security_audit(p_expected_owner uuid,p_day date,p_client uuid,p_kind text,
  p_before_at timestamptz default null,p_before_id uuid default null,p_time_zone text default 'UTC')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  day_start timestamptz := '-infinity';
  day_end timestamptz := 'infinity';
  matching_tools text[] := case p_kind
    when 'life_context' then array['life_context','life.context.read']
    when 'life_items' then array['life_search','life_get','life.items.read']
    when 'propose' then array['propose','life.propose']
    when 'browser' then array['browser_read','browser_act','life.browser','life.watch']
    when 'lookup' then array['lookup','life.lookup']
    else array[p_kind]
  end;
  lines jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'Both audit cursor fields are required' using errcode = '22023';
  end if;
  if p_time_zone is distinct from 'UTC' and not exists (
    select 1 from pg_catalog.pg_timezone_names tz where tz.name = p_time_zone
  ) then
    raise exception 'Unknown audit time zone' using errcode = '22023';
  end if;
  if p_day between date '0001-01-01' and date '9999-12-31' then
    -- Bound the index scan in UTC. The local-date check also covers a clock
    -- change that repeats midnight, when converting midnight would pick one occurrence.
    day_start := (p_day - 1)::timestamp at time zone 'UTC';
    day_end := (p_day + 2)::timestamp at time zone 'UTC';
  end if;
  with activity as (
    select g.request_key as id,g.created_at as at,g.client_id as client,
      coalesce(d.tool,g.scope) as tool,d.operation,coalesce(d.outcome,g.decision) as outcome,d.session_id as session
    from public.life_grant_uses g left join lemma_life.mcp_call_details d
      on (d.user_id,d.request_key) = (g.user_id,g.request_key) where g.user_id = owner_id
    union all
    select b.id,b.created_at,s.client_id,'browser_act',b.step_kind,b.decision,b.session_id
    from public.life_browser_steps b join public.life_browser_sessions s
      on (s.user_id,s.id) = (b.user_id,b.session_id) where b.user_id = owner_id
    union all
    select b.id,g.created_at,g.client_id,'browser_act',b.step_kind,b.outcome,b.session_id
    from lemma_life.mcp_browser_step_receipts b join public.life_grant_uses g
      on (g.user_id,g.request_key) = (b.user_id,b.request_key) where b.user_id = owner_id
  ), with_safety as (
    select a.*,null::text as event,null::text as origin from activity a
    union all
    select r.id,coalesce(r.performed_at,r.created_at),r.client_id,'browser_act',r.step_kind,r.outcome,r.session_id,r.event,r.origin
      from lemma_life.mcp_browser_safety_receipts r where r.user_id = owner_id
  ), filtered as (
    select a.* from with_safety a
    where a.at between day_start and day_end
      and (p_day is null or (a.at at time zone p_time_zone)::date = p_day)
      and (p_client is null or p_client = a.client) and (p_kind is null or a.tool = any(matching_tools))
      and (p_before_at is null or a.at < p_before_at or (a.at = p_before_at and a.id > p_before_id))
    order by a.at desc,a.id limit 100
  )
  select coalesce(jsonb_agg(to_jsonb(f) - case when f.event is null then array['event','origin'] else '{}'::text[] end order by f.at desc,f.id),'[]'::jsonb) into lines from filtered f;
  return lines;
end
$$;

-- Replaces function: lemma_life.purge_mcp_step_receipts. Same signature; the safety journal uses the same 180 days.
create or replace function lemma_life.purge_mcp_step_receipts()
returns void language sql set search_path = '' as $$
  delete from lemma_life.mcp_browser_step_receipts where created_at <= statement_timestamp() - interval '180 days';
  delete from lemma_life.mcp_browser_safety_receipts where created_at <= statement_timestamp() - interval '180 days';
  delete from lemma_life.browser_owner_waits where claim_until <= statement_timestamp() - interval '1 day';
$$;
