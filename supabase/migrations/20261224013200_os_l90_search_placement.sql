-- OS-L90. The original grant table has a closed three-placement constraint.
-- Keep it intact. The two additional placements each use its row layout so the same
-- package, signature checks, history, session binding and rollback rules apply.
create table public.widget_placement_grants (
  user_id uuid not null,
  widget_id text not null,
  digest text not null,
  placement text not null check(placement in ('search.result','money.widget')),
  slot text not null check(slot ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$'),
  session_id uuid not null,
  expires_ms bigint not null,
  signature text not null check(signature ~ '^[0-9a-f]{64}$'),
  revoked_at timestamptz,
  primary key(user_id,widget_id,digest,placement,slot),
  foreign key(user_id,widget_id,digest) references public.widget_packages(user_id,widget_id,digest) on delete cascade
);
alter table public.widget_placement_grants enable row level security;
revoke all on public.widget_placement_grants from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on public.widget_placement_grants from anon,authenticated;
create trigger lemma_account_delete_write_guard before insert or update or delete on public.widget_placement_grants
  for each row execute function public.lemma_block_account_deletion_writes();
insert into lemma_export_private.additional_tables(table_name,redact_columns)
  values ('widget_placement_grants',array['signature','session_id']);

create function public.widget_placement_decide(p_widget text,p_digest text,p_placement text,p_slot text,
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
  if actor is null or coalesce(p_placement,'') not in ('search.result','money.widget') or (p_action in ('accept','deny','rollback','revoke')) is not true then return false; end if;
  perform lemma_life.drive_owner_writable(actor);
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_widget,80));
  select * into target from public.widget_packages where user_id=actor and widget_id=p_widget and digest=p_digest;
  if not found or not exists(select from jsonb_array_elements(target.source::jsonb#>'{manifest,placements}') i
    where i=jsonb_build_object('placement',p_placement,'slot',p_slot)) then return false; end if;
  pin:=lemma_life.widget_pin(actor,p_widget,p_placement,p_slot);
  if p_action='revoke' then
    update public.widget_placement_grants set revoked_at=clock_timestamp()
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
    select * into current_grant from public.widget_placement_grants where
      (user_id,widget_id,digest,placement,slot)=(actor,p_widget,pin,p_placement,p_slot);
    if pin is not null and (lemma_life.widget_subset(target.source::jsonb,old.source::jsonb) is not true
      or lemma_life.widget_live(current_grant) is not true) then return false; end if;
    if p_action='rollback' then
      select * into g from public.widget_placement_grants where
        (user_id,widget_id,digest,placement,slot)=(actor,p_widget,p_digest,p_placement,p_slot);
      if not found or pin is null or target.revision>=old.revision or lemma_life.widget_live(g) is not true
        or g.expires_ms>current_grant.expires_ms then return false; end if;
    else
      instant:=extract(epoch from clock_timestamp())*1000;
      -- An update cannot introduce an extra placement by pretending that
      -- the new slot is a fresh package. Compare against every live pin.
      if exists(select from (
            select * from public.widget_grants
            union all select * from public.widget_placement_grants
          ) a join public.widget_packages v using(user_id,widget_id,digest)
          where a.user_id=actor and a.widget_id=p_widget and a.revoked_at is null
            and a.expires_ms>instant and a.digest<>p_digest
            and a.digest=lemma_life.widget_pin(actor,p_widget,a.placement,a.slot)
            and (target.revision<=v.revision or lemma_life.widget_subset(target.source::jsonb,v.source::jsonb) is not true))
        or p_expires_ms is null or p_expires_ms<=instant or p_expires_ms>instant+2678400000
        or (pin is not null and (target.revision<=old.revision or p_expires_ms>current_grant.expires_ms))
        or exists(select from public.widget_placement_grants where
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
      insert into public.widget_placement_grants select g.*;
    end if;
  end if;
  insert into public.widget_changes(user_id,widget_id,digest,prior_digest,placement,slot,action)
    values(actor,p_widget,p_digest,pin,p_placement,p_slot,p_action);
  return true;
end $$;
revoke all on function public.widget_placement_decide(text,text,text,text,text,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.widget_placement_decide(text,text,text,text,text,text,bigint) to authenticated;

create function public.widget_placement_current(p_widget text,p_placement text,p_slot text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  g public.widget_grants;
begin
  if actor is null or coalesce(p_placement,'') not in ('search.result','money.widget') or p_digest is null or exists(select from public.account_deletion_requests where user_id=actor)
    or lemma_life.widget_pin(actor,p_widget,p_placement,p_slot) is distinct from p_digest then return null; end if;
  select * into g from public.widget_placement_grants where (user_id,widget_id,digest,placement,slot)=
    (actor,p_widget,p_digest,p_placement,p_slot);
  if not found or lemma_life.widget_live(g) is not true then return null; end if;
  return (select jsonb_build_object('source',p.source,'digest',p.digest,'revision',p.revision,'expires_ms',g.expires_ms,
    'enabled',lemma_life.widget_enabled(actor)) from public.widget_packages p
    where p.user_id=actor and p.widget_id=p_widget and p.digest=p_digest);
end $$;
revoke all on function public.widget_placement_current(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.widget_placement_current(text,text,text,text) to authenticated;

-- widget_versions retains the package and shared decision pin. Only this
-- placement's metadata is filled by this owner-only companion.
create function public.widget_placement_status(p_widget text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=lemma_life.first_party_owner();
begin
  if actor is null or exists(select from public.account_deletion_requests where user_id=actor) then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',widget_id,'digest',digest,'placement',placement,'slot',slot,
    'expires_ms',expires_ms,'revoked',revoked_at is not null)),'[]') from public.widget_placement_grants
    where user_id=actor and (p_widget is null or widget_id=p_widget));
end $$;
revoke all on function public.widget_placement_status(text) from public,anon,authenticated,service_role;
grant execute on function public.widget_placement_status(text) to authenticated;
