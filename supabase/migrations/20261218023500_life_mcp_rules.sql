set search_path = lemma_life, pg_catalog;
create table rule_policy_revisions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision text not null check (revision ~ '^[0-9a-f]{64}$'),
  invalidated_at timestamptz
);
create table rule_phone_revisions (
  user_id uuid not null,
  rules_key_id uuid not null,
  signed_revision text check (signed_revision ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz,
  reported_revision text check (reported_revision ~ '^[0-9a-f]{64}$'),
  primary key (user_id,rules_key_id),
  foreign key (user_id,rules_key_id) references public.life_device_keys(user_id,id) on delete cascade
);
create table policy_edits (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  target_kind text not null check (target_kind in ('site','group')),
  target text not null,
  action_class text not null,
  decision text not null check (decision in ('blocked','ask-every-time','session-only','allow')),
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
create index life_policy_edits_target on policy_edits(user_id,target_kind,target,action_class,session_id,created_at desc,id)
  where applied;
revoke all on table rule_policy_revisions, rule_phone_revisions, policy_edits
  from public, anon, authenticated, service_role;
reset search_path;

create function lemma_life.initial_rule_revision(p_owner uuid)
returns text language sql immutable strict set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.uuid_send(p_owner)),'hex')
$$;
revoke all on function lemma_life.initial_rule_revision(uuid) from public, anon, authenticated, service_role;

create function lemma_life.rule_decision_rank(p_value text)
returns int language sql immutable strict set search_path = '' as $$
  select pg_catalog.array_position(array['blocked','ask-every-time','session-only','allow'],p_value)
$$;
revoke all on function lemma_life.rule_decision_rank(text) from public, anon, authenticated, service_role;

create function lemma_life.advance_rule_edit_revision(p_owner uuid,p_invalidate_proofs boolean default true)
returns void language sql set search_path = '' as $$
  insert into lemma_life.rule_policy_revisions as r(user_id,revision,invalidated_at)
    values (p_owner,encode(sha256(uuid_send(gen_random_uuid())),'hex'),case when p_invalidate_proofs then clock_timestamp() end)
  on conflict (user_id) do update set revision = excluded.revision,
    invalidated_at = greatest(r.invalidated_at,excluded.invalidated_at)
$$;
revoke all on function lemma_life.advance_rule_edit_revision(uuid,boolean) from public, anon, authenticated, service_role;

-- A proof signed before a Core-only change or a change from another phone
-- cannot be replayed with a freshly loaded editor token. The signing phone's
-- own order is enforced by its native revision, including edits in one second.
create function lemma_life.rule_proof_not_before(p_owner uuid,p_key uuid,p_started_at timestamptz)
returns bigint language sql stable set search_path = '' as $$
  select coalesce(ceil(extract(epoch from greatest(p_started_at,
    (select invalidated_at from lemma_life.rule_policy_revisions where user_id = p_owner),
    (select max(accepted_at) from lemma_life.rule_phone_revisions where user_id = p_owner and rules_key_id <> p_key)
  ))),0)::bigint
$$;
revoke all on function lemma_life.rule_proof_not_before(uuid,uuid,timestamptz) from public, anon, authenticated, service_role;

-- Older first-party clients still write blocks through life_block_site_rule.
-- Order decision edits with policy proofs without moving an existing decision
-- forward when OS-F1 links or unlinks the same origin as a Lookup source.
create function lemma_life.track_legacy_rule_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform lemma_life.advance_rule_edit_revision(new.user_id);
  new.updated_at := clock_timestamp();
  return new;
end
$$;
revoke all on function lemma_life.track_legacy_rule_edit() from public, anon, authenticated, service_role;
create trigger life_policy_tracks_legacy_rule_edit before insert or update of decision,signed_by_key_id,updated_at,origin,
    action_class,group_id,scope,session_id,made_on,signed_statement,device_signature
  on public.life_site_rules
  for each row execute function lemma_life.track_legacy_rule_edit();

-- Opening a new browser context supersedes old approvals, even if that
-- context later closes and an older session becomes current again.
create function lemma_life.track_rule_session_start()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform lemma_life.advance_rule_edit_revision(new.user_id);
  return null;
end
$$;
revoke all on function lemma_life.track_rule_session_start() from public, anon, authenticated, service_role;
create trigger life_policy_tracks_rule_session_start after insert on public.life_browser_sessions
  for each row when (new.mode in ('watch','drive') and new.ended_at is null)
  execute function lemma_life.track_rule_session_start();

create function lemma_life.rule_override(p_owner uuid,p_kind text,p_target text,p_action text,p_session uuid,
  p_exact_scope boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  with edits as (
    select p.id,p.session_id,p.decision,p.created_at as changed_at,
      jsonb_build_object('action',p.action_class,'decision',p.decision,'unsigned',p.unsigned) ||
      case when p.unsigned then '{}'::jsonb else jsonb_build_object('policyEdit',
        jsonb_build_object('statement',p.statement,'signatureBase64',p.signature),'acceptedAt',p.created_at) end as choice
      from lemma_life.policy_edits p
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
revoke all on function lemma_life.rule_override(uuid,text,text,text,uuid,boolean) from public, anon, authenticated, service_role;

create function lemma_life.rule_choice(p_owner uuid,p_kind text,p_target text,p_action text,p_session uuid)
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
  ),jsonb_build_object('action',p_action,'decision',null::text,'unsigned',false))
$$;
revoke all on function lemma_life.rule_choice(uuid,text,text,text,uuid) from public, anon, authenticated, service_role;

-- OS-F1 guards its own group rule rows. Apply the same tightening boundary to
-- the policy edits made in this editor and invalidate proofs on membership edits.
create function lemma_life.track_rule_group_membership()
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
    ) session cross join unnest(array['read','navigate','download','field.edit','form.submit','upload','account.sign_in']) a(action)
    cross join lateral (select lemma_life.rule_override(old.user_id,'group','_' || old.id::text,a.action,session.id)->>'decision' as value) d
    where (adds_sites and d.value <> 'blocked') or (removes_sites and d.value <> 'allow')
  ) then raise exception 'Loosening Life group membership requires phone approval' using errcode = '42501'; end if;
  return new;
end
$$;
revoke all on function lemma_life.track_rule_group_membership() from public, anon, authenticated, service_role;
create trigger life_policy_tracks_group_membership before update of sites on public.life_site_groups
  for each row execute function lemma_life.track_rule_group_membership();

create function lemma_life.rule_site_origins(p_owner uuid)
returns table(origin text) language sql stable set search_path = '' as $$
  select s.origin from public.life_sites s where s.user_id = p_owner
  union select unnest(g.sites) from public.life_site_groups g where g.user_id = p_owner
  union select r.origin from public.life_site_rules r where r.user_id = p_owner and r.origin is not null
  union select e.target from lemma_life.policy_edits e where e.user_id = p_owner and e.target_kind = 'site' and e.applied
$$;
revoke all on function lemma_life.rule_site_origins(uuid) from public, anon, authenticated, service_role;

create function lemma_life.active_rule_session(p_owner uuid,p_at timestamptz default statement_timestamp())
returns public.life_browser_sessions language sql stable set search_path = '' as $$
  select s from public.life_browser_sessions s join public.life_device_keys d
    on (d.user_id,d.app_device_id,d.id) = (s.user_id,s.device_id,s.device_key_id)
  join public.life_policy p on (p.user_id,p.generation) = (s.user_id,s.generation) and p.enabled
  where s.user_id = p_owner and s.mode in ('watch','drive') and s.ended_at is null
    and s.expires_at > p_at and d.revoked_at is null
  order by s.started_at desc,s.id limit 1
$$;
revoke all on function lemma_life.active_rule_session(uuid,timestamptz) from public, anon, authenticated, service_role;

-- Both editor scopes share an optimistic-lock token. It includes the current
-- session and phone while a browser session is active.
create function lemma_life.active_rule_revision(p_revision text,p_session uuid,p_device uuid)
returns text language sql immutable set search_path = '' as $$
  select case when p_session is null then p_revision
    else encode(sha256(convert_to(p_revision || ':' || p_session || ':' || p_device,'UTF8')),'hex') end
$$;
revoke all on function lemma_life.active_rule_revision(text,uuid,uuid) from public, anon, authenticated, service_role;

create function public.life_site_rules_snapshot(p_expected_owner uuid)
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
      jsonb_build_object('scopedDecision',lemma_life.rule_override(owner_id,t.kind,t.target,a.action,null,p_exact_scope => true)->'decision')
      order by a.action)
      from unnest(array['read','navigate','download','field.edit','form.submit','upload','account.sign_in']) a(action)),
    'session',case when session_ref is null then '[]'::jsonb else
      (select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,session_ref) ||
        jsonb_build_object('scopedDecision',lemma_life.rule_override(owner_id,t.kind,t.target,a.action,session_ref,p_exact_scope => true)->'decision')
        order by a.action)
      from unnest(array['read','navigate','download','field.edit','form.submit','upload','account.sign_in']) a(action)) end)
    order by t.kind,t.label,t.target),'[]'::jsonb) into listing from targets t;
  return jsonb_build_object('revision',active_revision,
    'defaultsRevision',installed_defaults,'sessionId',session_ref,
    'sessionRevision',case when session_ref is not null then active_revision end,'targets',listing);
end
$$;
revoke all on function public.life_site_rules_snapshot(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_site_rules_snapshot(uuid) to authenticated;

-- Confirm the exact signed write independently of the effective group/site choice.
create function public.life_site_rule_accepted(p_expected_owner uuid,p_change jsonb,p_proof jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  session_ref uuid := (p_change->>'sessionId')::uuid;
begin
  return exists (select 1 from lemma_life.policy_edits e
    where (e.user_id,e.target_kind,e.target,e.action_class,e.decision) =
      (owner_id,p_change->>'targetKind',p_change->>'target',p_change->>'action',p_change->>'decision')
      and e.applied and not e.unsigned and e.session_id is not distinct from session_ref
      and ((p_change->>'scope' = 'permanent' and session_ref is null) or
        (p_change->>'scope' = 'session' and session_ref = (select s.id from lemma_life.active_rule_session(owner_id) s)))
      and e.statement = p_proof->>'statement' and e.signature = p_proof->>'signature'
      and e.request_revision = p_change->>'revision');
end
$$;
revoke all on function public.life_site_rule_accepted(uuid,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_site_rule_accepted(uuid,jsonb,jsonb) to authenticated;

create function lemma_life.save_rule_edit(owner_id uuid,p_change jsonb,p_proof jsonb,p_key text)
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
  phone_revision text;
  phone_state lemma_life.rule_phone_revisions;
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
    or action_wire not in ('read','navigate','download','field.edit','form.submit','upload','account.sign_in')
    or (kind = 'group' and not exists (select 1 from public.life_site_groups g where (g.user_id,'_' || g.id::text) = (owner_id,target_ref)))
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
    select * into phone_state from lemma_life.rule_phone_revisions r
      where (r.user_id,r.rules_key_id) = (owner_id,enrolled_rules_key) for update;
    if phone_revision ~ '^[0-9a-f]{64}$' and (
      phone_revision collate "C" <= phone_state.signed_revision or phone_revision collate "C" < phone_state.reported_revision
    ) then return '{"applied":false,"stale":true}'::jsonb; end if;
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
  -- A failed phone proof cannot be retried as an unsigned tightening.
  allowed := case when p_proof is not null then coalesce(signed,false)
    else lemma_life.rule_decision_rank(requested) <= lemma_life.rule_decision_rank(coalesce(effective_prior,'blocked')) end;
  insert into lemma_life.policy_edits(user_id,target_kind,target,action_class,decision,session_id,statement,signature,request_revision,unsigned,applied)
    values (owner_id,kind,target_ref,action_wire,requested,session_ref,left(p_proof->>'statement',1024),left(p_proof->>'signature',128),
      trusted_revision,not coalesce(signed,false),allowed);
  if signed then
    insert into lemma_life.rule_phone_revisions(user_id,rules_key_id,signed_revision,accepted_at)
      values (owner_id,enrolled_rules_key,phone_revision,clock_timestamp())
    on conflict (user_id,rules_key_id) do update set signed_revision = excluded.signed_revision, accepted_at = excluded.accepted_at;
  end if;
  -- Advance the editor's optimistic-lock token independently of the phone's
  -- authorization revision, which comes from the verified statement.
  if allowed then perform lemma_life.advance_rule_edit_revision(owner_id,not signed); end if;
  return jsonb_build_object('applied',allowed,'unsigned',not coalesce(signed,false));
end
$$;
revoke all on function lemma_life.save_rule_edit(uuid,jsonb,jsonb,text) from public, anon, authenticated, service_role;

create function public.life_site_rule_tighten(p_expected_owner uuid,p_change jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select lemma_life.save_rule_edit(lemma_life.require_owner(p_expected_owner),p_change,null,null)
$$;
revoke all on function public.life_site_rule_tighten(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_site_rule_tighten(uuid,jsonb) to authenticated;

create function public.life_site_rule_phone_revision(p_expected_owner uuid,p_device uuid,p_session uuid,p_revision text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  current_session public.life_browser_sessions;
  enrolled_rules_key uuid;
begin
  if p_revision is null or p_revision !~ '^[0-9a-f]{64}$' then return false; end if;
  perform 1 from public.life_policy where user_id = owner_id and enabled for update;
  if not found then return false; end if;
  perform 1 from public.app_devices phone where (phone.user_id,phone.id) = (owner_id,p_device)
    and phone.platform = 'android' for share;
  if not found then return false; end if;
  select * into current_session from lemma_life.active_rule_session(owner_id,clock_timestamp());
  select k.id into enrolled_rules_key from public.life_device_keys k
    join public.life_device_keys d on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
    where (k.user_id,k.app_device_id,k.purpose) = (owner_id,p_device,'rules')
      and k.revoked_at is null and d.purpose = 'device' and d.revoked_at is null
      and (p_session is null or (current_session.id,current_session.device_key_id) = (p_session,d.id)) for share of k,d;
  if not found then return false; end if;
  -- A phone-only tightening reports its current revision. It grants no rule
  -- and never consumes the next statement signed at that revision.
  insert into lemma_life.rule_phone_revisions as r(user_id,rules_key_id,reported_revision)
    values (owner_id,enrolled_rules_key,p_revision)
  on conflict (user_id,rules_key_id) do update
    set reported_revision = greatest(r.reported_revision collate "C",excluded.reported_revision);
  return true;
end
$$;
revoke all on function public.life_site_rule_phone_revision(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_site_rule_phone_revision(uuid,uuid,uuid,text) to authenticated;

create function lemma_life.rule_session(owner_id uuid,p_auth_session uuid)
returns boolean language plpgsql stable set search_path = '' as $$
begin
  return exists (select 1 from auth.sessions s where (s.user_id,s.id) = (owner_id,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > statement_timestamp()));
end
$$;
revoke all on function lemma_life.rule_session(uuid,uuid) from public, anon, authenticated, service_role;

create function public.life_rule_authority(p_owner uuid,p_auth_session uuid,p_key text,p_change jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return (select jsonb_build_object('ownerId',p_owner,'phoneId',k.app_device_id,'keyId',k.key_id,
    'publicKey',encode(k.public_key,'hex'),
    'editRevision',lemma_life.active_rule_revision(coalesce(p.revision,lemma_life.initial_rule_revision(p_owner)),s.id,s.device_id),
    'lastSignedPhoneRevision',r.signed_revision,'reportedPhoneRevision',r.reported_revision,
    'proofNotBefore',lemma_life.rule_proof_not_before(p_owner,k.id,s.started_at),
    'defaultsRevision',k.installed_defaults_revision,'priorDecision',
    lemma_life.rule_override(p_owner,p_change->>'targetKind',p_change->>'target',p_change->>'action',
      (p_change->>'sessionId')::uuid,p_exact_scope => true)->>'decision')
  from public.life_device_keys k join public.life_device_keys d on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
  join public.app_devices phone on (phone.user_id,phone.id) = (k.user_id,k.app_device_id) and phone.platform = 'android'
  left join lemma_life.rule_policy_revisions p on p.user_id = k.user_id
  left join lemma_life.rule_phone_revisions r on (r.user_id,r.rules_key_id) = (k.user_id,k.id)
  left join lemma_life.active_rule_session(p_owner) s on true
  where ((p_change->>'scope' = 'permanent' and p_change->>'sessionId' is null) or
    (p_change->>'scope' = 'session' and s.id = (p_change->>'sessionId')::uuid and s.device_key_id = d.id))
    and (k.user_id,k.key_id) = (p_owner,p_key)
    and k.purpose = 'rules' and k.algorithm = 'p256' and k.installed_defaults_revision is not null
    and k.revoked_at is null and d.purpose = 'device' and d.revoked_at is null and lemma_life.rule_session(p_owner,p_auth_session));
end
$$;
revoke all on function public.life_rule_authority(uuid,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_rule_authority(uuid,uuid,text,jsonb) to service_role;

create function public.life_rule_record(p_owner uuid,p_auth_session uuid,p_key text,p_change jsonb,p_proof jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp()) for share;
  if not found then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  return lemma_life.save_rule_edit(p_owner,p_change,p_proof,p_key);
end
$$;
revoke all on function public.life_rule_record(uuid,uuid,text,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_rule_record(uuid,uuid,text,jsonb,jsonb) to service_role;
