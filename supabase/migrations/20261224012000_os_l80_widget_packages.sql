-- OS-L80. A proposal carries no input rows or read authority. All mutable
-- state is scoped to the owner. No role can insert or update these directly.
create table public.widget_packages (
  user_id uuid not null references auth.users on delete cascade,
  widget_id text not null check(widget_id ~ '^[A-Za-z][A-Za-z0-9_]{0,47}$'),
  revision integer not null check(revision>0),
  digest text not null check(digest ~ '^[0-9a-f]{64}$'),
  source text not null check(octet_length(source)<=65536),
  passed integer not null check(passed between 1 and 3),
  primary key(user_id,widget_id,revision),
  unique(user_id,widget_id,digest),
  check(digest=encode(sha256(convert_to(source,'UTF8')),'hex'))
);
create table public.widget_grants (
  user_id uuid not null,
  widget_id text not null,
  digest text not null,
  placement text not null check(placement in ('run','goal','tutor')),
  slot text not null check(slot ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$'),
  session_id uuid not null,
  expires_ms bigint not null,
  signature text not null check(signature ~ '^[0-9a-f]{64}$'),
  revoked_at timestamptz,
  primary key(user_id,widget_id,digest,placement,slot),
  foreign key(user_id,widget_id,digest) references public.widget_packages(user_id,widget_id,digest) on delete cascade
);
create table public.widget_changes (
  sequence bigint generated always as identity primary key,
  user_id uuid not null,
  widget_id text not null,
  digest text not null,
  prior_digest text,
  placement text not null,
  slot text not null,
  action text not null check(action in ('accept','deny','rollback','revoke')),
  changed_at timestamptz not null default clock_timestamp(),
  foreign key(user_id,widget_id,digest) references public.widget_packages(user_id,widget_id,digest) on delete cascade
);
create index widget_changes_current on public.widget_changes(user_id,widget_id,placement,slot,sequence desc);
create table public.widget_admissions (
  user_id uuid not null references auth.users on delete cascade,
  request_key uuid not null,
  oauth_client uuid not null,
  outcome text not null check(outcome in ('allowed','invalid_arguments','rate_limited','denied','expired','proposed')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(user_id,request_key)
);
-- This server-only signing key is never returned by an RPC. It is allocated on
-- first approval and destroyed on account deletion. pgcrypto is already used
-- by the existing connector handoff path.
create table lemma_life.widget_keys (
  user_id uuid primary key references auth.users on delete cascade,
  signing_key bytea not null
);
alter table public.widget_packages enable row level security;
alter table public.widget_grants enable row level security;
alter table public.widget_changes enable row level security;
alter table public.widget_admissions enable row level security;
alter table lemma_life.widget_keys enable row level security;
revoke all on public.widget_packages, public.widget_grants, public.widget_changes,
  public.widget_admissions, lemma_life.widget_keys from public,anon,authenticated,service_role;

create function lemma_life.widget_enabled(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.settings where user_id=p_owner and flags->'customViews'='true')
    and not exists(select from public.account_deletion_requests where user_id=p_owner)
$$;
revoke all on function lemma_life.widget_enabled(uuid) from public,anon,authenticated,service_role;

create function public.widget_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_valid boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  outcome text;
  used integer;
begin
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' or not lemma_life.widget_enabled(p_owner)
    or not exists(select from public.life_policy where user_id=p_owner and enabled) then outcome:='denied';
  else
    insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
      values(p_owner,actor.id,date_trunc('minute',clock_timestamp(),'UTC'),1)
      on conflict(user_id,client_id) do update set window_start=greatest(w.window_start,excluded.window_start),
        calls=case when w.window_start<excluded.window_start then 1 else w.calls+1 end
      where w.window_start<excluded.window_start or w.calls<120 returning calls into used;
    outcome:=case when used is null then 'rate_limited' when p_valid is not true then 'invalid_arguments' else 'allowed' end;
  end if;
  insert into public.widget_admissions(user_id,request_key,oauth_client,outcome)
    values(p_owner,p_request_key,p_oauth_client,outcome);
  return outcome;
end $$;
revoke all on function public.widget_admit(uuid,uuid,uuid,bigint,uuid,boolean) from public,anon,authenticated;
grant execute on function public.widget_admit(uuid,uuid,uuid,bigint,uuid,boolean) to service_role;

create function public.widget_denial(p_owner uuid,p_oauth_client uuid,p_request_key uuid,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_outcome not in ('denied','expired') then return false; end if;
  update public.widget_admissions set outcome=p_outcome where user_id=p_owner and request_key=p_request_key
    and oauth_client=p_oauth_client and outcome in ('allowed',p_outcome);
  return found;
end $$;
revoke all on function public.widget_denial(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.widget_denial(uuid,uuid,uuid,text) to service_role;

-- Only the service's checked fixture runner may record a proposal. Activation
-- is a distinct first-party transaction and has no agent-side tool.
create function public.widget_propose(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_source text,p_digest text,p_passed integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  body jsonb;
begin
  perform 1 from public.widget_admissions where user_id=p_owner and request_key=p_request_key
    and oauth_client=p_oauth_client and outcome='allowed' for update;
  if not found or (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status is distinct from 'active'
    or not lemma_life.widget_enabled(p_owner) or not exists(select from public.life_policy where user_id=p_owner and enabled)
    or p_source is null or octet_length(p_source)>65536
    or p_digest is distinct from encode(sha256(convert_to(p_source,'UTF8')),'hex') then return false; end if;
  body:=p_source::jsonb;
  if (body ?& array['id','revision','host_version','manifest','inputs','calculation','layout','fixtures','output']) is not true
    or body - array['id','revision','host_version','manifest','inputs','calculation','layout','fixtures','output'] <> '{}'
    or body->'host_version' is distinct from '1'::jsonb or (p_passed between 1 and 3) is not true
    or p_passed is distinct from jsonb_array_length(body->'fixtures') then return false; end if;
  perform lemma_life.drive_owner_writable(p_owner);
  insert into public.widget_packages(user_id,widget_id,revision,digest,source,passed)
    values(p_owner,body->>'id',(body->>'revision')::integer,p_digest,p_source,p_passed) on conflict do nothing;
  if not found and not exists(select from public.widget_packages where user_id=p_owner and digest=p_digest and source=p_source)
    then return false; end if;
  update public.widget_admissions set outcome='proposed' where user_id=p_owner and request_key=p_request_key;
  return true;
end $$;
revoke all on function public.widget_propose(uuid,uuid,uuid,bigint,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.widget_propose(uuid,uuid,uuid,bigint,uuid,text,text,integer) to service_role;

create function lemma_life.widget_sign(g public.widget_grants)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  secret bytea;
  body jsonb;
begin
  select signing_key into strict secret from lemma_life.widget_keys where user_id=g.user_id;
  select source::jsonb into strict body from public.widget_packages where user_id=g.user_id
    and widget_id=g.widget_id and digest=g.digest;
  return encode(extensions.hmac(convert_to(jsonb_build_array('lemma.widget.grant.v1',g.user_id,g.session_id,
    g.widget_id,g.digest,body->'inputs',body->'manifest',g.placement,g.slot,g.expires_ms)::text,'UTF8'),
    secret,'sha256'),'hex');
end $$;
revoke all on function lemma_life.widget_sign(public.widget_grants) from public,anon,authenticated,service_role;

create function lemma_life.widget_subset(candidate jsonb,prior jsonb)
returns boolean language sql immutable set search_path='' as $$
  select candidate#>'{manifest,purpose}'=prior#>'{manifest,purpose}'
    and (candidate#>>'{manifest,history_days}')::int <= (prior#>>'{manifest,history_days}')::int
    and not exists(select from jsonb_array_elements(candidate->'inputs') i
      where not exists(select from jsonb_array_elements(prior->'inputs') p where p=i))
    and not exists(select from jsonb_array_elements(candidate#>'{manifest,placements}') i
      where not exists(select from jsonb_array_elements(prior#>'{manifest,placements}') p where p=i))
$$;
revoke all on function lemma_life.widget_subset(jsonb,jsonb) from public,anon,authenticated,service_role;

-- A denial records a decision without disturbing the active pin. Revoking an
-- old revision must not silently remove a newer active one.
create function lemma_life.widget_pin(p_owner uuid,p_widget text,p_placement text,p_slot text)
returns text language sql stable security definer set search_path='' as $$
  select case when c.action='revoke' then null else c.digest end
    from public.widget_changes c where (c.user_id,c.widget_id,c.placement,c.slot)=(p_owner,p_widget,p_placement,p_slot)
      and (c.action in ('accept','rollback') or (c.action='revoke' and c.digest=c.prior_digest))
    order by c.sequence desc limit 1
$$;
revoke all on function lemma_life.widget_pin(uuid,text,text,text) from public,anon,authenticated,service_role;

create function lemma_life.widget_live(g public.widget_grants)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  return g.user_id=lemma_life.first_party_owner() and g.revoked_at is null
    and g.session_id::text=current_setting('request.jwt.claims',true)::jsonb->>'session_id'
    and g.expires_ms>extract(epoch from clock_timestamp())*1000
    and g.signature=lemma_life.widget_sign(g);
end $$;
revoke all on function lemma_life.widget_live(public.widget_grants) from public,anon,authenticated,service_role;

create function public.widget_decide(p_widget text,p_digest text,p_placement text,p_slot text,
  p_action text,p_prior text,p_expires_ms bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  target public.widget_packages;
  old public.widget_packages;
  g public.widget_grants;
  current_grant public.widget_grants;
  pin text;
  instant numeric;
begin
  if actor is null or (p_action in ('accept','deny','rollback','revoke')) is not true then return false; end if;
  perform lemma_life.drive_owner_writable(actor);
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_widget,80));
  select * into target from public.widget_packages where user_id=actor and widget_id=p_widget and digest=p_digest;
  if not found or not exists(select from jsonb_array_elements(target.source::jsonb#>'{manifest,placements}') i
    where i=jsonb_build_object('placement',p_placement,'slot',p_slot)) then return false; end if;
  pin:=lemma_life.widget_pin(actor,p_widget,p_placement,p_slot);
  if p_action='revoke' then
    update public.widget_grants set revoked_at=clock_timestamp()
      where (user_id,widget_id,digest,placement,slot)=(actor,p_widget,p_digest,p_placement,p_slot) and revoked_at is null;
    if not found then return false; end if;
  elsif p_action='deny' then
    if exists(select from public.widget_changes where (user_id,widget_id,digest,placement,slot)=
        (actor,p_widget,p_digest,p_placement,p_slot)) then return false; end if;
  else
    if not lemma_life.widget_enabled(actor) or p_prior is distinct from pin or pin=p_digest
      or exists(select from public.widget_changes where (user_id,widget_id,digest,placement,slot)=
        (actor,p_widget,p_digest,p_placement,p_slot) and action in ('deny','revoke')) then return false; end if;
    select * into old from public.widget_packages where user_id=actor and widget_id=p_widget and digest=pin;
    select * into current_grant from public.widget_grants where
      (user_id,widget_id,digest,placement,slot)=(actor,p_widget,pin,p_placement,p_slot);
    if pin is not null and (lemma_life.widget_subset(target.source::jsonb,old.source::jsonb) is not true
      or lemma_life.widget_live(current_grant) is not true) then return false; end if;
    if p_action='rollback' then
      select * into g from public.widget_grants where
        (user_id,widget_id,digest,placement,slot)=(actor,p_widget,p_digest,p_placement,p_slot);
      if not found or pin is null or target.revision>=old.revision or lemma_life.widget_live(g) is not true
        or g.expires_ms>current_grant.expires_ms then return false; end if;
    else
      instant:=extract(epoch from clock_timestamp())*1000;
      -- An update cannot introduce an extra placement by pretending that
      -- the new slot is a fresh package. Compare against every live pin.
      if exists(select from public.widget_grants a join public.widget_packages v using(user_id,widget_id,digest)
          where a.user_id=actor and a.widget_id=p_widget and a.revoked_at is null
            and a.expires_ms>instant and a.digest<>p_digest
            and a.digest=lemma_life.widget_pin(actor,p_widget,a.placement,a.slot)
            and (target.revision<=v.revision or lemma_life.widget_subset(target.source::jsonb,v.source::jsonb) is not true))
        or p_expires_ms is null or p_expires_ms<=instant or p_expires_ms>instant+2678400000
        or (pin is not null and (target.revision<=old.revision or p_expires_ms>current_grant.expires_ms))
        or exists(select from public.widget_grants where
          (user_id,widget_id,digest,placement,slot)=(actor,p_widget,p_digest,p_placement,p_slot)) then return false; end if;
      insert into lemma_life.widget_keys(user_id,signing_key)
        values(actor,extensions.gen_random_bytes(32)) on conflict do nothing;
      g.user_id:=actor;
      g.session_id:=(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid;
      g.widget_id:=p_widget;
      g.digest:=p_digest;
      g.placement:=p_placement;
      g.slot:=p_slot;
      g.expires_ms:=p_expires_ms;
      g.signature:=lemma_life.widget_sign(g);
      insert into public.widget_grants select g.*;
    end if;
  end if;
  insert into public.widget_changes(user_id,widget_id,digest,prior_digest,placement,slot,action)
    values(actor,p_widget,p_digest,pin,p_placement,p_slot,p_action);
  return true;
end $$;
revoke all on function public.widget_decide(text,text,text,text,text,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.widget_decide(text,text,text,text,text,text,bigint) to authenticated;

create function public.widget_current(p_widget text,p_placement text,p_slot text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  g public.widget_grants;
begin
  if actor is null or p_digest is null or exists(select from public.account_deletion_requests where user_id=actor)
    or lemma_life.widget_pin(actor,p_widget,p_placement,p_slot) is distinct from p_digest then return null; end if;
  select * into g from public.widget_grants where (user_id,widget_id,digest,placement,slot)=
    (actor,p_widget,p_digest,p_placement,p_slot);
  if not found or lemma_life.widget_live(g) is not true then return null; end if;
  return (select jsonb_build_object('source',p.source,'digest',p.digest,'revision',p.revision,'expires_ms',g.expires_ms,
    'enabled',lemma_life.widget_enabled(actor)) from public.widget_packages p
    where p.user_id=actor and p.widget_id=p_widget and p.digest=p_digest);
end $$;
revoke all on function public.widget_current(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.widget_current(text,text,text,text) to authenticated;

create function public.widget_versions(p_widget text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=lemma_life.first_party_owner();
begin
  if actor is null or exists(select from public.account_deletion_requests where user_id=actor) then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('source',p.source,'digest',p.digest,'passed',p.passed,
    'slots',(select jsonb_agg(jsonb_build_object('placement',s->>'placement','slot',s->>'slot',
      'current',lemma_life.widget_pin(actor,p.widget_id,s->>'placement',s->>'slot'),
      'expires_ms',g.expires_ms,'revoked',g.revoked_at is not null,
      'denied',exists(select from public.widget_changes c where (c.user_id,c.widget_id,c.digest,c.placement,c.slot)=
        (actor,p.widget_id,p.digest,s->>'placement',s->>'slot') and c.action='deny')))
      from jsonb_array_elements(p.source::jsonb#>'{manifest,placements}') s left join public.widget_grants g
        on (g.user_id,g.widget_id,g.digest,g.placement,g.slot)=(actor,p.widget_id,p.digest,s->>'placement',s->>'slot')))
    order by p.widget_id,p.revision desc),'[]') from public.widget_packages p
    where p.user_id=actor and (p_widget is null or p.widget_id=p_widget));
end $$;
revoke all on function public.widget_versions(text) from public,anon,authenticated,service_role;
grant execute on function public.widget_versions(text) to authenticated;
