set search_path = lemma_life, pg_catalog;
create table site_access_epochs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  epoch bigint not null default 1 check (epoch >= 1),
  changed_at timestamptz not null default now()
);
alter table site_access_epochs enable row level security;
revoke insert, update, delete, truncate on table site_access_epochs from anon, authenticated;
revoke references, trigger on table site_access_epochs from authenticated;
revoke all on table site_access_epochs from public, anon, service_role;
grant select on table site_access_epochs to authenticated;
create policy site_access_epochs_owner_read on site_access_epochs for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
reset search_path;

create function lemma_life.advance_site_access_epoch(p_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  new_epoch bigint;
begin
  -- Absence represents epoch 1 for phones enrolled before rollout. Their
  -- first invalidation must have a different value. A cascading account
  -- deletion has no surviving owner or lease to invalidate.
  insert into lemma_life.site_access_epochs as e(user_id,epoch)
    select u.id,2 from auth.users u where u.id = p_owner
    on conflict (user_id) do update set epoch = e.epoch + 1, changed_at = now()
    returning epoch into new_epoch;
  if found and to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(jsonb_build_object('epoch',new_epoch),'site_access_epoch',
      lemma_life.life_command_topic(p_owner,k.id),true)
    from public.life_device_keys k
    where k.user_id = p_owner and k.purpose = 'device' and k.revoked_at is null;
  end if;
end
$$;
revoke all on function lemma_life.advance_site_access_epoch(uuid) from public, anon, authenticated, service_role;

create function lemma_life.track_site_access_epoch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform lemma_life.advance_site_access_epoch(case when tg_op = 'DELETE' then old.user_id else new.user_id end);
  return null;
end
$$;
revoke all on function lemma_life.track_site_access_epoch() from public, anon, authenticated, service_role;

create trigger site_access_epoch_rule_revision after insert or update on lemma_life.rule_policy_revisions
  for each row execute function lemma_life.track_site_access_epoch();
create trigger site_access_epoch_group after insert or delete or update of sites on public.life_site_groups
  for each row execute function lemma_life.track_site_access_epoch();
create trigger site_access_epoch_grant_insert after insert on public.life_site_grants
  for each row execute function lemma_life.track_site_access_epoch();
create trigger site_access_epoch_grant_revoke after update of revoked_at on public.life_site_grants
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function lemma_life.track_site_access_epoch();
create trigger site_access_epoch_rules_key_insert after insert on public.life_device_keys
  for each row when (new.purpose = 'rules') execute function lemma_life.track_site_access_epoch();
create trigger site_access_epoch_key_revoke after update of revoked_at on public.life_device_keys
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function lemma_life.track_site_access_epoch();

create function public.life_site_access_lease(p_expected_owner uuid,p_phone uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  lease jsonb;
begin
  -- STABLE pins all reads (including the nested policy snapshot) to the
  -- calling statement. Evaluate the policy once for both policy and revision.
  with eligible as materialized (
    select d.user_id,d.id,public.life_site_rules_snapshot(d.user_id) as policy
    from public.app_devices d
    join public.life_device_keys r on (r.user_id,r.app_device_id) = (d.user_id,d.id)
      and r.purpose = 'rules' and r.revoked_at is null
    join public.life_device_keys k on (k.user_id,k.app_device_id) = (d.user_id,d.id)
      and k.purpose = 'device' and k.revoked_at is null
    where d.user_id = (select lemma_life.first_party_owner()) and d.user_id = p_expected_owner
      and d.id = p_phone and d.platform = 'android'
  )
  select jsonb_build_object(
    'owner',p.user_id,'phone',p.id,'epoch',coalesce(e.epoch,1),'revision',p.policy->'revision',
    'issued_at',to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'policy',p.policy,
    'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'sites',g.sites) order by g.id)
      from public.life_site_groups g where g.user_id = p.user_id),'[]'::jsonb),
    'grants',coalesce((select jsonb_agg(to_jsonb(g) order by g.grant_id) from public.life_site_grants g
      where g.user_id = p.user_id and g.phone_id = p.id and g.revoked_at is null),'[]'::jsonb)
  ) into lease from eligible p left join lemma_life.site_access_epochs e on e.user_id = p.user_id;
  if not found then
    raise exception 'First-party owner and enrolled Android phone required' using errcode = '42501';
  end if;
  return lease;
end
$$;
revoke all on function public.life_site_access_lease(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_lease(uuid,uuid) to authenticated;
