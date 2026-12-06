-- OS-L28: Browser use v2 in core (secure fill, passkey results and Browser safety settings).
-- Additive only. The v1 ledgers keep their CHECK constraints and rows; v2 decisions, secure-fill
-- batches and safety statuses get their own private ledgers. Replaced functions keep their signatures.
-- No code, password or other filled value is stored: results carry fixed statuses, sites and times.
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
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references browser_calls(user_id,request_key) on delete cascade
);

-- The owner's durable safety journal. A row is a v2 step status (event is null) or one owner event
-- for a step. An approval row keeps the exact per-use proof and the public key it was checked with.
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
  approval_nonce text,
  approval_public_key text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_id,id),
  check ((event is null) = (origin is null) and (event is null) = (performed_at is null)),
  check ((approval_proof is not null) = (event is not distinct from 'approved_with_passkey')),
  check ((approval_proof is null) = (approval_key_id is null) and (approval_proof is null) = (approval_nonce is null)
    and (approval_proof is null) = (approval_public_key is null)),
  check (approval_proof is null or (
    jsonb_typeof(approval_proof) = 'object'
    and approval_proof ?& array['enrollment_id','key_id','frame_json','signature_der_base64']
    and jsonb_typeof(approval_proof->'enrollment_id') = 'string'
    and jsonb_typeof(approval_proof->'signature_der_base64') = 'string'
    and jsonb_typeof(approval_proof->'frame_json') = 'string'
    and approval_key_id is not distinct from approval_proof->>'key_id'
    and approval_nonce ~ '^[0-9a-f]{32}$'
    and approval_nonce is not distinct from ((approval_proof->>'frame_json')::jsonb->>'nonce')
    and approval_public_key ~ '^p256v1:A[g-z0-9_-][A-Za-z0-9_-]{42}$'))
);
create unique index life_browser_safety_receipt_once on mcp_browser_safety_receipts(user_id,request_key,position,coalesce(event,''));
-- A per-use passkey approval is accepted once.
create unique index life_browser_safety_approval_once on mcp_browser_safety_receipts(user_id,approval_key_id,approval_nonce)
  where approval_proof is not null;
create index life_browser_safety_receipts_by_age on mcp_browser_safety_receipts(created_at);
create index life_browser_safety_receipts_owner_time on mcp_browser_safety_receipts(user_id,created_at desc,id);

revoke all on table browser_v2_policy_edits,browser_call_steps,mcp_browser_safety_receipts
  from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on table browser_v2_policy_edits,browser_call_steps,mcp_browser_safety_receipts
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

-- Replaces function: lemma_life.track_rule_group_membership. Same trigger; a group Block on a v2
-- action also guards its member sites, so removing a site from it is loosening.
create or replace function lemma_life.track_rule_group_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  adds_sites boolean := not (old.sites @> new.sites);
  removes_sites boolean := not (new.sites @> old.sites);
begin
  if not (adds_sites or removes_sites) then return new; end if;
  insert into lemma_life.rule_policy_revisions(user_id,revision)
    values (new.user_id,encode(sha256(uuid_send(gen_random_uuid())),'hex'))
    on conflict (user_id) do update set revision = excluded.revision;
  if current_setting('role',true) = 'authenticated' and exists (
    select 1 from (
      select null::uuid as id union all select id from public.life_browser_sessions
        where user_id = old.user_id and ended_at is null and expires_at > statement_timestamp()
    ) session cross join unnest(lemma_life.browser_rule_actions()) a(action)
    cross join lateral (select lemma_life.rule_override(old.user_id,'group','_' || old.id::text,a.action,session.id)->>'decision' as value) d
    where (not lemma_life.browser_v2_action(a.action) and ((adds_sites and d.value <> 'blocked') or (removes_sites and d.value <> 'allow')))
      or (lemma_life.browser_v2_action(a.action) and removes_sites and d.value = 'blocked')
  ) then raise exception 'Loosening Life group membership requires phone approval' using errcode = '42501'; end if;
  return new;
end
$$;


-- Replaces function: lemma_life.rule_override. Same signature; v2 Passkey and Block edits are read from their own ledger.
create or replace function lemma_life.rule_override(p_owner uuid,p_kind text,p_target text,p_action text,p_session uuid)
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
  select coalesce((
    select s.choice from session_edit s left join saved p on true
    where p.changed_at is null or
      lemma_life.rule_decision_rank(s.decision) <= lemma_life.rule_decision_rank(p.decision)
  ),(select choice from saved))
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

-- Replaces function: public.life_site_rules_snapshot. Same signature; adds the v2 actions and the Browser safety switches.
create or replace function public.life_site_rules_snapshot(p_expected_owner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  state lemma_life.rule_policy_revisions;
  session_ref uuid;
  session_phone uuid;
  base_revision text;
  installed_defaults text;
  listing jsonb;
begin
  select * into state from lemma_life.rule_policy_revisions where user_id = owner_id;
  select id,device_id into session_ref,session_phone from lemma_life.active_rule_session(owner_id);
  base_revision := coalesce(state.revision,lemma_life.initial_rule_revision(owner_id));
  select k.installed_defaults_revision into installed_defaults
    from public.life_device_keys k join public.life_device_keys d
      on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
    join public.app_devices phone on (phone.user_id,phone.id) = (k.user_id,k.app_device_id) and phone.platform = 'android'
    where k.user_id = owner_id and k.purpose = 'rules' and k.algorithm = 'p256' and k.revoked_at is null
      and d.purpose = 'device' and d.revoked_at is null and (session_phone is null or d.app_device_id = session_phone)
    order by k.created_at desc,k.id limit 1;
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
    'permanent',(select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,null) order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)),
    'session',case when session_ref is null then '[]'::jsonb else
      (select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,session_ref) order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)) end)
    order by t.kind,t.label,t.target),'[]'::jsonb) into listing from targets t;
  return jsonb_build_object('revision',base_revision,
    'defaultsRevision',installed_defaults,'sessionId',session_ref,
    'sessionRevision',lemma_life.session_rule_revision(base_revision,session_ref,session_phone),'targets',listing,
    'browserSafety',jsonb_build_object('smsCodes',lemma_life.browser_secure_fill_enabled(owner_id,'code'),
      'passwordFill',lemma_life.browser_secure_fill_enabled(owner_id,'password')),
    'browserSafetyRules',jsonb_build_array(
      lemma_life.rule_choice(owner_id,'group','_browser_safety','secret.fill.code',null),
      lemma_life.rule_choice(owner_id,'group','_browser_safety','secret.fill.password',null)));
end
$$;

-- Replaces function: lemma_life.save_rule_edit. Same signature; v2 actions accept only Block and Passkey and use their own ledger.
create or replace function lemma_life.save_rule_edit(owner_id uuid,p_change jsonb,p_proof jsonb,p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  kind text := p_change->>'targetKind';
  target_ref text := p_change->>'target';
  action_wire text := p_change->>'action';
  requested text := p_change->>'decision';
  scope text := p_change->>'scope';
  session_ref uuid := (p_change->>'sessionId')::uuid;
  current_state lemma_life.rule_policy_revisions;
  current_session public.life_browser_sessions;
  trusted_revision text;
  enrolled_defaults text;
  prior text;
  signed boolean := false;
  allowed boolean;
  edit_id uuid;
begin
  if jsonb_typeof(p_change) is distinct from 'object' or kind is null or kind not in ('site','group')
    or target_ref is null or scope is null or scope not in ('session','permanent')
    or (scope = 'session') is distinct from (session_ref is not null)
    or lemma_life.rule_decision_rank(requested) is null or action_wire is null
    or action_wire <> all(lemma_life.browser_rule_actions())
    or (requested = 'passkey') is distinct from (lemma_life.browser_v2_action(action_wire) and requested <> 'blocked')
    or (target_ref = '_browser_safety' and (kind <> 'group' or scope <> 'permanent' or action_wire not like 'secret.fill.%'))
    or (kind = 'group' and target_ref <> '_browser_safety'
      and not exists (select 1 from public.life_site_groups g where (g.user_id,'_' || g.id::text) = (owner_id,target_ref)))
    or (kind = 'site' and not exists (select 1 from lemma_life.rule_site_origins(owner_id) s where s.origin = target_ref)) then
    raise exception 'Invalid Life site rule' using errcode = '22023';
  end if;

  insert into lemma_life.rule_policy_revisions(user_id,revision)
    values (owner_id,lemma_life.initial_rule_revision(owner_id)) on conflict (user_id) do nothing;
  select * into current_state from lemma_life.rule_policy_revisions where user_id = owner_id for update;
  trusted_revision := current_state.revision;
  if session_ref is not null then
    perform 1 from public.life_policy where user_id = owner_id and enabled for update;
    if not found then return '{"applied":false,"stale":true}'::jsonb; end if;
    select * into current_session from lemma_life.active_rule_session(owner_id);
    if current_session.id is distinct from session_ref then return '{"applied":false,"stale":true}'::jsonb; end if;
    trusted_revision := lemma_life.session_rule_revision(current_state.revision,session_ref,current_session.device_id);
  end if;
  if trusted_revision is distinct from p_change->>'revision' then
    return '{"applied":false,"stale":true}'::jsonb;
  end if;
  prior := lemma_life.rule_choice(owner_id,kind,target_ref,action_wire,session_ref)->>'decision';
  if p_key is not null then
    -- Enrollment and revocation lock the inventory row before its keys.
    perform 1 from public.app_devices phone where phone.user_id = owner_id and phone.platform = 'android'
      and phone.id::text = pg_catalog.split_part(p_proof->>'statement',chr(10),4) for share;
    if found then
      select k.installed_defaults_revision into enrolled_defaults
        from public.life_device_keys k join public.life_device_keys d
          on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
        where (k.user_id,k.key_id) = (owner_id,p_key) and k.purpose = 'rules' and k.algorithm = 'p256'
          and k.revoked_at is null and d.purpose = 'device' and d.revoked_at is null
          and k.app_device_id::text = pg_catalog.split_part(p_proof->>'statement',chr(10),4)
          and (scope = 'permanent' or d.id = current_session.device_key_id) for share of k,d;
    end if;
    signed := found and enrolled_defaults = pg_catalog.split_part(p_proof->>'statement',chr(10),6)
      and trusted_revision = pg_catalog.split_part(p_proof->>'statement',chr(10),5)
      and (prior is null or prior = pg_catalog.split_part(p_proof->>'statement',chr(10),11))
      and extract(epoch from pg_catalog.clock_timestamp()) < pg_catalog.split_part(p_proof->>'statement',chr(10),14)::bigint;
  end if;
  -- Only the enrolled phone can attest to an installed default that Core has
  -- no override for. An unsigned edit can still explicitly block the action.
  allowed := coalesce(signed,false) or lemma_life.rule_decision_rank(requested) <= lemma_life.rule_decision_rank(coalesce(prior,'blocked'));
  if lemma_life.browser_v2_action(action_wire) then
    insert into lemma_life.browser_v2_policy_edits(user_id,target_kind,target,action_class,decision,session_id,statement,signature,unsigned,applied)
      values (owner_id,kind,target_ref,action_wire,requested,session_ref,left(p_proof->>'statement',1024),left(p_proof->>'signature',128),
        not coalesce(signed,false),allowed)
      returning id into edit_id;
  else
    insert into lemma_life.policy_edits(user_id,target_kind,target,action_class,decision,session_id,statement,signature,unsigned,applied)
      values (owner_id,kind,target_ref,action_wire,requested,session_ref,left(p_proof->>'statement',1024),left(p_proof->>'signature',128),
        not coalesce(signed,false),allowed)
      returning id into edit_id;
  end if;
  if allowed then
    update lemma_life.rule_policy_revisions set revision = pg_catalog.encode(pg_catalog.sha256(pg_catalog.uuid_send(edit_id)),'hex')
      where user_id = owner_id;
    -- Turning a fill kind off stops queued and claimed fills before the phone can perform them.
    if target_ref = '_browser_safety' and requested = 'blocked' then
      -- life_browser_begin checks the switch under this lock; take it so no fill is queued unseen.
      perform 1 from public.life_policy where user_id = owner_id for update;
      update public.life_device_commands c set cancelled_at = pg_catalog.clock_timestamp()
        where c.user_id = owner_id and c.kind = 'act' and c.status in ('queued','claimed') and exists (
          select 1 from pg_catalog.jsonb_array_elements(c.args->'steps') s(step)
          where s.step->>'kind' = 'secure_fill' and 'secret.fill.' || (s.step->>'fill_kind') = action_wire);
    end if;
  end if;
  return jsonb_build_object('applied',allowed,'unsigned',not coalesce(signed,false));
end
$$;

-- Replaces function: public.life_browser_begin. Same signature; accepts secure_fill in Drive only, when its kind is on.
create or replace function public.life_browser_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  attachment_version bigint;
  args jsonb := p_args;
  launched_at timestamptz;
  grant_expires timestamptz;
  command_expires timestamptz;
  steps integer;
  phone_steps jsonb;
  approval jsonb;
  step_list text[];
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
      attachment_version := binding.attachment_version;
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
      attachment_version := code.attachment_version;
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
    elsif p_op = 'attach' then
      scope_name := case when session.mode = 'watch' then 'life.watch' else 'life.browser' end;
      select * into binding from lemma_life.browser_bindings b
        where (b.user_id,b.session_id) = (p_owner,session.id);
      checked_grant := case when binding.client_id = actor.id and binding.scope = scope_name and
        lemma_life.grant_allows(p_owner,actor.id,binding.grant_id,scope_name,p_oauth_client,p_auth_session)
        then binding.grant_id else lemma_life.mcp_grant(actor,scope_name,p_auth_session) end;
      if checked_grant is null then outcome := 'denied';
      elsif (binding.client_id is not null and binding.client_id <> actor.id) or not exists (
        select 1 from lemma_life.browser_trusted_clients t
        where (t.user_id,t.device_key_id,t.client_id) = (p_owner,session.device_key_id,actor.id)
      ) then outcome := 'waiting_for_owner'; end if;
    elsif session.state = 'waiting_for_chat' or session.client_id is null then outcome := 'denied';
    else
      if p_op = 'history' and not (binding.allow_history and session.allow_history) then outcome := 'denied';
      elsif p_op = 'act' then
        steps := jsonb_array_length(args->'steps');
        if session.mode <> 'drive' then outcome := 'denied';
        elsif binding.snapshot_ref is null then outcome := 'stale_ref';
        elsif steps is null or steps not between 1 and 5 then outcome := 'refused';
        -- OS-L28: a secure fill is queued only while its kind is on in Browser safety.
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
  if outcome is null then
    select expires_at into grant_expires from public.life_grants where (user_id,id) = (p_owner,checked_grant);
    command_expires := least(session.expires_at,grant_expires,launched_at+p_wait_ms*interval '1 ms',
      to_timestamp(p_expires_at),session.attach_expires_at,code.expires_at);
    if command_expires <= pg_catalog.clock_timestamp() then outcome := 'expired'; end if;
  end if;
  if outcome is not null then
    if outcome = 'waiting_for_owner' and p_op = 'attach' then
      approval := public.life_mcp_request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
        jsonb_build_object('op','request','kind',session.mode,'task',session.task));
      -- Keep the approval and the one browser-call receipt in this transaction.
      update lemma_life.mcp_call_details set tool = p_tool,operation = p_op,session_id = chosen_session
        where (user_id,request_key) = (p_owner,p_request_key);
      if approval ? 'code' then return approval; end if;
      return jsonb_build_object('code','waiting_for_owner','requestId',approval#>'{value,requestId}');
    end if;
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,checked_grant,p_tool,p_op,outcome);
    return jsonb_build_object('code',outcome);
  end if;
  if p_op = 'attach' then
    update lemma_life.browser_attach_codes set consumed_at = launched_at,client_id = actor.id,grant_id = checked_grant
      where (user_id,digest) = (p_owner,code.digest);
  elsif p_op = 'act' then
    update public.life_browser_sessions set steps_used = steps_used + steps where (user_id,id) = (p_owner,chosen_session);
    update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb
      where (user_id,session_id) = (p_owner,chosen_session);
  end if;
  if p_op = 'act' then
    step_list := array(select wire->>'kind' from jsonb_array_elements(args->'steps') with ordinality as step(wire,position)
      order by position);
  end if;
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,session.device_id,policy.generation,case when p_op <> 'attach' then chosen_session end,
      checked_grant,p_request_key::text,1,p_op,args,launched_at,command_expires) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
    attachment_version,tool,operation,allow_history,step_kinds)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,scope_name,checked_grant,attachment_version,
      p_tool,p_op,coalesce(code.allow_history,false) and session.allow_history,
      case when 'secure_fill' = any(step_list) then '{}'::text[] else coalesce(step_list,'{}'::text[]) end);
  -- The v1 call ledger cannot name a secure fill. Keep the whole batch in the v2 step ledger.
  if 'secure_fill' = any(step_list) then
    insert into lemma_life.browser_call_steps(user_id,request_key,step_kinds) values (p_owner,p_request_key,step_list);
  end if;
  return jsonb_build_object('command',jsonb_strip_nulls(jsonb_build_object('kind',p_op,'command_id',command.id,
    'device_id',command.device_id,'correlation_id',command.correlation_id,'session_id',command.session_id,
    'issued_at',to_char(command.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(command.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'protocol_version',1,'args',args)));
end
$$;

-- Replaces function: public.life_browser_release. Same signature; checks v2 proofs and settings and journals v2 statuses.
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
  session public.life_browser_sessions;
  kinds text[];
  suppressed boolean := false;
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
    if not found then
      outcome := case when session.state in ('paused','handed_over') then session.state else 'expired' end;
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
      end if;
    elsif device_result.outcome = 'done' and call.operation in ('snapshot','next') and device_result.payload->>'kind' = 'snapshot' then
      if device_result.payload#>>'{document,session_id}' is distinct from call.session_id::text then outcome := 'refused';
      else
        targets := device_result.payload#>'{document,targets}';
        target_count := jsonb_array_length(targets);
        select next_target_ref into strict next_ref from lemma_life.browser_bindings
          where (user_id,session_id) = (p_owner,call.session_id);
        if next_ref + target_count > 100000 then
          outcome := 'budget_exceeded';
          update lemma_life.browser_bindings set snapshot_ref = null,snapshot_targets = '{}'::jsonb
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
            snapshot_targets = aliases,next_target_ref = next_ref + target_count
            where (user_id,session_id) = (p_owner,call.session_id);
          device_result.payload := jsonb_set(device_result.payload,'{document,targets}',targets);
        end if;
      end if;
    end if;
  end if;
  select coalesce((select s.step_kinds from lemma_life.browser_call_steps s where (s.user_id,s.request_key) = (p_owner,p_request_key)),
    call.step_kinds) into kinds;
  -- OS-L28: a released safety result must carry proofs bound to the queued phone, each used once,
  -- and every fill kind in the batch must still be on. Completed fills stay in the owner audit.
  if outcome is null and device_result.command_id is not null and call.operation = 'act' and
    ('secure_fill' = any(kinds) or lemma_life.is_browser_safety_payload(device_result.payload)) then
    if not lemma_life.record_browser_safety(p_owner,p_request_key) or exists (
      select 1 from public.life_device_commands c,jsonb_array_elements(c.args->'steps') as s(step)
      where (c.user_id,c.id) = (p_owner,call.command_id) and step->>'kind' = 'secure_fill'
        and not lemma_life.browser_secure_fill_enabled(p_owner,step->>'fill_kind')
    ) then
      outcome := 'refused';
      suppressed := true;
    end if;
  end if;
  outcome := coalesce(outcome,device_result.outcome,'expired');
  update lemma_life.browser_calls set released_at = t where (user_id,request_key) = (p_owner,p_request_key);
  if p_completed_at is null or outcome in ('paused','handed_over') then
    update public.life_device_commands set cancelled_at = t
      where (user_id,id) = (p_owner,call.command_id) and status in ('queued','claimed');
  end if;
  perform lemma_life.mcp_receipt(actor,p_request_key,call.scope,grant_id,call.tool,call.operation,outcome);
  update lemma_life.mcp_call_details set session_id = call.session_id where (user_id,request_key) = (p_owner,p_request_key);
  if call.operation = 'act' then
    -- v1 steps with v1 outcomes keep their journal. Secure fills and v2 statuses use the safety journal.
    insert into lemma_life.mcp_browser_step_receipts(user_id,request_key,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind <> 'secure_fill' and step.outcome in ('applied','refused','paused','stale_ref','unreported');
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,outcome)
      select p_owner,p_request_key,call.client_id,call.session_id,step.ordinal,step.kind,step.outcome
      from lemma_life.browser_step_outcomes(kinds,device_result.payload) step
      where step.kind = 'secure_fill' or step.outcome not in ('applied','refused','paused','stale_ref','unreported')
      on conflict do nothing;
  end if;
  if outcome <> 'done' then
    return jsonb_build_object('code',outcome) || case when device_result.outcome = outcome and not suppressed then
      jsonb_build_object('details',jsonb_build_object('session',call.session_id,'payload',device_result.payload,'untrusted',true))
      else '{}'::jsonb end;
  end if;
  return jsonb_build_object('value',jsonb_build_object('status',outcome,'session',call.session_id,'payload',device_result.payload));
end
$$;

-- Replaces function: public.life_security_audit. Same signature; adds the safety statuses and events.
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
  listing jsonb;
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
  ), lines as (
    select a.*,null::text as event,null::text as origin from activity a
    union all
    -- OS-L28 safety statuses and owner events: fixed labels, the site and the time; never a value.
    select r.id,coalesce(r.performed_at,r.created_at),r.client_id,'browser_act',r.step_kind,r.outcome,r.session_id,r.event,r.origin
    from lemma_life.mcp_browser_safety_receipts r where r.user_id = owner_id
  ), filtered as (
    select a.* from lines a
    where a.at between day_start and day_end
      and (p_day is null or (a.at at time zone p_time_zone)::date = p_day)
      and (p_client is null or p_client = a.client) and (p_kind is null or a.tool = any(matching_tools))
      and (p_before_at is null or a.at < p_before_at or (a.at = p_before_at and a.id > p_before_id))
    order by a.at desc,a.id limit 100
  )
  select coalesce(jsonb_agg(to_jsonb(f) - case when f.event is null then array['event','origin'] else '{}'::text[] end
    order by f.at desc,f.id),'[]'::jsonb) into listing from filtered f;
  return listing;
end
$$;

create function lemma_life.browser_secure_fill_enabled(p_owner uuid,p_kind text)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_kind in ('code','password'),false) and
    lemma_life.rule_choice(p_owner,'group','_browser_safety','secret.fill.' || p_kind,null)->>'decision' is distinct from 'blocked'
$$;
revoke all on function lemma_life.browser_secure_fill_enabled(uuid,text) from public,anon,authenticated,service_role;

create function lemma_life.is_browser_safety_payload(p_payload jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_payload ? 'audit' or exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_payload->'results') = 'array' then p_payload->'results' else '[]' end) r(step)
    where r.step->>'outcome' in ('filled','declined','expired','passkey_required','code_waiting','your_turn_payment')),false)
$$;
revoke all on function lemma_life.is_browser_safety_payload(jsonb) from public,anon,authenticated,service_role;

create function lemma_life.browser_step_outcomes(p_kinds text[],p_payload jsonb)
returns table(ordinal integer,kind text,outcome text) language sql immutable set search_path = '' as $$
  select step.position::integer,step.kind,case when reported.value in ('applied','refused','paused','stale_ref',
      'filled','declined','expired','passkey_required','code_waiting','your_turn_payment') then reported.value else 'unreported' end
  from unnest(p_kinds) with ordinality as step(kind,position)
  cross join lateral (select p_payload->'results'->((step.position-1)::integer)->>'outcome' as value) reported
$$;
revoke all on function lemma_life.browser_step_outcomes(text[],jsonb) from public,anon,authenticated,service_role;

-- Journal the owner events of a stored signed safety result. The edge (A5 result signature and
-- A18/B25 approval signatures) and the relay verify the cryptography first. This checks the parts
-- SQL owns: the proof key belongs to the queued phone and was live when the approval was issued,
-- and each approval is used once. It returns false and records nothing when any check fails.
create function lemma_life.record_browser_safety(p_owner uuid,p_request_key uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  call lemma_life.browser_calls;
  command public.life_device_commands;
  result public.life_device_results;
  kinds text[];
  marker jsonb;
  frame jsonb;
  enrolled public.app_device_approval_keys;
  issued timestamptz;
  step_index integer;
begin
  select * into call from lemma_life.browser_calls where (user_id,request_key) = (p_owner,p_request_key);
  if not found or call.operation <> 'act' then return false; end if;
  select * into command from public.life_device_commands where (user_id,id) = (p_owner,call.command_id);
  if not found then return false; end if;
  select * into result from public.life_device_results r
    where (r.user_id,r.command_id) = (p_owner,call.command_id) and r.result_sha256 is not null;
  if not found then return false; end if;
  kinds := coalesce((select s.step_kinds from lemma_life.browser_call_steps s where (s.user_id,s.request_key) = (p_owner,p_request_key)),
    call.step_kinds);
  if jsonb_typeof(coalesce(result.payload->'audit','[]')) <> 'array' then return false; end if;
  for marker in select value from jsonb_array_elements(coalesce(result.payload->'audit','[]')) loop
    step_index := case when jsonb_typeof(marker->'step_index') = 'number' then (marker->>'step_index')::integer end;
    if step_index is null or step_index not between 0 and coalesce(cardinality(kinds),0)-1
      or marker->>'event' is null or marker->>'origin' is null then return false; end if;
    if marker->>'event' = 'approved_with_passkey' then
      begin
        frame := (marker#>>'{approval,frame_json}')::jsonb;
        issued := pg_catalog.to_timestamp((frame->>'issuedAtMs')::numeric/1000);
      exception when others then return false;
      end;
      select k.* into enrolled from public.app_device_approval_keys k
        where (k.user_id,k.device_id) = (p_owner,command.device_id) and k.id::text = lower(marker#>>'{approval,enrollment_id}');
      if not found or date_trunc('milliseconds',enrolled.created_at) > issued or enrolled.retired_at <= issued
        or marker#>>'{approval,key_id}' is distinct from lemma_life.compressed_p256_key_id(
          decode(translate(substr(enrolled.approval_key,8),'-_','+/'),'base64'))
        or exists (select 1 from lemma_life.mcp_browser_safety_receipts r
          where (r.user_id,r.approval_key_id,r.approval_nonce) = (p_owner,marker#>>'{approval,key_id}',frame->>'nonce')
            and r.request_key <> p_request_key) then
        return false;
      end if;
    end if;
  end loop;
  begin
    insert into lemma_life.mcp_browser_safety_receipts(user_id,request_key,client_id,session_id,position,step_kind,outcome,event,origin,
      performed_at,approval_proof,approval_key_id,approval_nonce,approval_public_key)
    select p_owner,p_request_key,call.client_id,call.session_id,m.position,m.kind,m.outcome,m.marker->>'event',m.marker->>'origin',
      -- The contract admits any four-digit year; PostgreSQL has no year 0. Keep the signed completion time then.
      case when m.marker->>'performed_at' ~ '^[1-9][0-9]{3}-' then (m.marker->>'performed_at')::timestamptz else result.completed_at end,
      case when m.approved then m.marker->'approval' end,
      case when m.approved then m.marker#>>'{approval,key_id}' end,
      case when m.approved then (m.marker#>>'{approval,frame_json}')::jsonb->>'nonce' end,
      case when m.approved then k.approval_key end
    from (select a.marker,a.marker->>'event' = 'approved_with_passkey' as approved,o.ordinal as position,o.kind,o.outcome
      from jsonb_array_elements(coalesce(result.payload->'audit','[]')) a(marker)
      join lemma_life.browser_step_outcomes(kinds,result.payload) o on o.ordinal = (a.marker->>'step_index')::integer+1) m
    left join public.app_device_approval_keys k on m.approved and (k.user_id,k.device_id) = (p_owner,command.device_id)
      and k.id::text = lower(m.marker#>>'{approval,enrollment_id}')
    on conflict do nothing;
    -- A concurrent result may have claimed the same approval first.
    if exists (select 1 from jsonb_array_elements(coalesce(result.payload->'audit','[]')) a(marker)
      where a.marker->>'event' = 'approved_with_passkey' and not exists (
        select 1 from lemma_life.mcp_browser_safety_receipts r
        where (r.user_id,r.request_key,r.approval_key_id,r.approval_nonce) =
          (p_owner,p_request_key,a.marker#>>'{approval,key_id}',(a.marker#>>'{approval,frame_json}')::jsonb->>'nonce'))) then
      raise exception using errcode = 'LS001';
    end if;
  exception when sqlstate 'LS001' then return false;
  end;
  return true;
end
$$;
revoke all on function lemma_life.record_browser_safety(uuid,uuid) from public,anon,authenticated,service_role;

-- The separate A18/B25 approval key for a per-use proof, only through the queued owner and phone.
create function public.life_browser_approval_authority(p_owner uuid,p_request_key uuid,p_enrollment uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('enrollment_id',k.id,'approval_key',k.approval_key,'created_at',k.created_at,'retired_at',k.retired_at)
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.app_device_approval_keys k on (k.user_id,k.device_id) = (c.user_id,c.device_id)
    where (b.user_id,b.request_key,k.id) = (p_owner,p_request_key,p_enrollment)),'{}'::jsonb)
$$;
revoke all on function public.life_browser_approval_authority(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_approval_authority(uuid,uuid,uuid) to service_role;

-- Durable owner audit at signed-result ingestion, whether or not the chat is still waiting.
create function public.life_browser_record_safety(p_owner uuid,p_auth_session uuid,p_command uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request uuid;
begin
  if not lemma_life.rule_session(p_owner,p_auth_session) then return false; end if;
  select b.request_key into request from lemma_life.browser_calls b where (b.user_id,b.command_id) = (p_owner,p_command);
  if not found then return false; end if;
  return lemma_life.record_browser_safety(p_owner,request);
end
$$;
revoke all on function public.life_browser_record_safety(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_record_safety(uuid,uuid,uuid) to service_role;

-- Replaces function: lemma_life.purge_mcp_step_receipts. Same signature; the safety journal uses the same 180 days.
create or replace function lemma_life.purge_mcp_step_receipts()
returns void language sql set search_path = '' as $$
  delete from lemma_life.mcp_browser_step_receipts where created_at <= statement_timestamp() - interval '180 days';
  delete from lemma_life.mcp_browser_safety_receipts where created_at <= statement_timestamp() - interval '180 days';
$$;
