create function lemma_life.queue_site_access_revoke(p_owner uuid,p_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  policy public.life_policy;
  revocation lemma_life.site_access_revocations;
  delivery lemma_life.site_access_revoke_deliveries;
  target jsonb;
  command uuid;
  now_at timestamptz;
begin
  select * into policy from public.life_policy where user_id = p_owner for update;
  if policy.enabled is not true then return; end if;
  select * into revocation from lemma_life.site_access_revocations r where (r.user_id,r.id) = (p_owner,p_id) for no key update;
  if not found or (revocation.grant_id is not null and revocation.confirmed_at is not null) then return; end if;
  if revocation.grant_id is null and revocation.confirmed_at is not null and
    lemma_life.site_access_restored(p_owner,revocation.origin,revocation.revoked_at) then return; end if;

  insert into lemma_life.site_access_revoke_deliveries(user_id,operation_id,phone_id,device_key_id)
    select p_owner,p_id,d.id,k.id from public.app_devices d join public.life_device_keys k
      on (k.user_id,k.app_device_id) = (d.user_id,d.id)
    where d.user_id = p_owner and d.platform = 'android' and k.purpose = 'device' and k.revoked_at is null
      and (revocation.grant_id is null or d.id = revocation.phone_id)
    on conflict (user_id,operation_id,device_key_id) do nothing;
  -- Retired keys no longer authorize any work. Preserve that fact separately
  -- from signed acknowledgements, and require a new delivery after re-enrollment.
  update lemma_life.site_access_revoke_deliveries retired set retired_at = clock_timestamp()
    where (retired.user_id,retired.operation_id) = (p_owner,p_id) and retired.retired_at is null
      and not exists (select 1 from public.life_device_keys k join public.app_devices d on (d.user_id,d.id) = (k.user_id,k.app_device_id)
        where (k.user_id,k.id,k.app_device_id,k.purpose) = (p_owner,retired.device_key_id,retired.phone_id,'device')
          and k.revoked_at is null and d.platform = 'android');
  if exists (select 1 from lemma_life.site_access_revoke_deliveries d
    where (d.user_id,d.operation_id) = (p_owner,p_id) and d.confirmed_at is null and d.retired_at is null) then
    update lemma_life.site_access_revocations set confirmed_at = null where (user_id,id) = (p_owner,p_id);
  elsif exists (select 1 from lemma_life.site_access_revoke_deliveries d where (d.user_id,d.operation_id) = (p_owner,p_id)) then
    update lemma_life.site_access_revocations r set confirmed_at = (select max(greatest(d.confirmed_at,d.retired_at))
      from lemma_life.site_access_revoke_deliveries d where (d.user_id,d.operation_id) = (p_owner,p_id))
      where (r.user_id,r.id) = (p_owner,p_id);
  elsif revocation.grant_id is not null and not exists (
    select 1 from public.life_device_keys k join public.app_devices d on (d.user_id,d.id) = (k.user_id,k.app_device_id)
    where (k.user_id,k.app_device_id,k.purpose) = (p_owner,revocation.phone_id,'device')
      and k.revoked_at is null and d.platform = 'android') then
    -- The grant's sole phone was retired before any delivery could be created.
    -- The mirror is already tightened and that enrollment cannot claim work.
    update lemma_life.site_access_revocations set confirmed_at = clock_timestamp() where (user_id,id) = (p_owner,p_id);
  end if;
  target := case when revocation.grant_id is not null then jsonb_build_object('kind','grant','grant_id',revocation.grant_id)
    else jsonb_build_object('kind','installed','origin',revocation.origin) end;
  for delivery in select d.* from lemma_life.site_access_revoke_deliveries d
    where (d.user_id,d.operation_id) = (p_owner,p_id) and d.confirmed_at is null and d.retired_at is null for no key update
  loop
    if exists (select 1 from public.life_device_commands c join public.life_device_keys k
      on (k.user_id,k.id) = (c.user_id,c.device_key_id)
      where (c.user_id,c.id,c.generation) = (p_owner,delivery.command_id,policy.generation)
        and c.status in ('queued','claimed') and c.expires_at > clock_timestamp() and k.revoked_at is null) then continue; end if;
    perform 1 from public.life_device_keys k join public.app_devices d on (d.user_id,d.id) = (k.user_id,k.app_device_id)
      where (k.user_id,k.app_device_id,k.purpose,k.id) = (p_owner,delivery.phone_id,'device',delivery.device_key_id) and k.revoked_at is null
        and d.platform = 'android' for share of k;
    if not found then continue; end if;
    now_at := clock_timestamp(); command := gen_random_uuid();
    update lemma_life.site_access_revoke_deliveries set command_id = command
      where (user_id,operation_id,device_key_id) = (p_owner,p_id,delivery.device_key_id);
    -- Sessionless OS-L18 carrier. The sidecar projects the site-access kind.
    insert into public.life_device_commands(user_id,id,device_id,generation,correlation_id,protocol_version,kind,args,issued_at,expires_at)
      values (p_owner,command,delivery.phone_id,policy.generation,p_id::text,1,'attach',
        jsonb_build_object('operation_id',p_id,'target',target,'revoked_from',revocation.revoked_from),now_at,now_at + interval '2 minutes');
  end loop;
end
$$;
revoke all on function lemma_life.queue_site_access_revoke(uuid,uuid) from public, anon, authenticated, service_role;

create function lemma_life.queue_site_access_sync(p_owner uuid,p_phone uuid,p_force boolean default false)
returns uuid language plpgsql set search_path = '' as $$
declare
  policy public.life_policy;
  rules public.life_device_keys;
  sync lemma_life.site_access_syncs;
  command uuid := gen_random_uuid();
  now_at timestamptz;
begin
  select * into policy from public.life_policy where user_id = p_owner for update;
  if policy.enabled is not true then return null; end if;
  select r.* into rules from public.life_device_keys r join public.app_devices d
    on (d.user_id,d.id) = (r.user_id,r.app_device_id)
    where (r.user_id,r.app_device_id,r.purpose) = (p_owner,p_phone,'rules') and r.revoked_at is null
      and d.platform = 'android' and exists (select 1 from public.life_device_keys k where
        (k.user_id,k.app_device_id,k.purpose) = (p_owner,p_phone,'device') and k.revoked_at is null) for share of r;
  if not found then return null; end if;
  select * into sync from lemma_life.site_access_syncs s where (s.user_id,s.phone_id) = (p_owner,p_phone) for no key update;
  now_at := clock_timestamp();
  if found and (sync.rules_key_id,sync.defaults_revision) = (rules.id,rules.installed_defaults_revision) then
    if not p_force and exists (select 1 from public.life_device_commands c where (c.user_id,c.id,c.generation) = (p_owner,sync.command_id,policy.generation)
      and c.status in ('queued','claimed') and c.expires_at > now_at) then return sync.command_id; end if;
    if not p_force and sync.received_at > now_at - interval '1 minute' then return null; end if;
  end if;
  -- A new requested-at watermark and cancellation fence superseded snapshots.
  update public.life_device_commands c set status = 'cancelled'
    where (c.user_id,c.id) = (p_owner,sync.command_id) and c.status in ('queued','claimed');
  insert into lemma_life.site_access_syncs(user_id,phone_id,rules_key_id,rules_key_ref,defaults_revision,command_id,requested_at)
    values (p_owner,p_phone,rules.id,rules.key_id,rules.installed_defaults_revision,command,now_at)
    on conflict (user_id,phone_id) do update set rules_key_id = excluded.rules_key_id,rules_key_ref = excluded.rules_key_ref,
      defaults_revision = excluded.defaults_revision,command_id = excluded.command_id,requested_at = excluded.requested_at;
  insert into public.life_device_commands(user_id,id,device_id,generation,correlation_id,protocol_version,kind,args,issued_at,expires_at)
    values (p_owner,command,p_phone,policy.generation,command::text,1,'attach','{}',now_at,now_at + interval '2 minutes');
  return command;
end
$$;
revoke all on function lemma_life.queue_site_access_sync(uuid,uuid,boolean) from public, anon, authenticated, service_role;

-- A20 calls this after enrollment, a local approval, a restore or session end,
-- then claims and signs the full snapshot through the existing OS-L18 gateway.
create function public.life_site_access_sync(p_expected_owner uuid,p_device uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  command uuid;
begin
  command := lemma_life.queue_site_access_sync(owner_id,p_device,true);
  if command is null then return jsonb_build_object('status','unavailable'); end if;
  return (select jsonb_build_object('command_id',c.id,'version',c.version) from public.life_device_commands c
    where (c.user_id,c.id) = (owner_id,command));
end
$$;
revoke all on function public.life_site_access_sync(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_sync(uuid,uuid) to authenticated;

create function public.life_site_access_list(p_expected_owner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  sites jsonb;
  phone uuid;
  pending uuid;
begin
  for pending in select r.id from lemma_life.site_access_revocations r where r.user_id = owner_id and r.confirmed_at is null
  loop
    perform lemma_life.queue_site_access_revoke(owner_id,pending);
  end loop;
  for phone in select d.id from public.app_devices d where d.user_id = owner_id and d.platform = 'android'
  loop
    perform lemma_life.queue_site_access_sync(owner_id,phone);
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
  return jsonb_build_object('sites',sites,'syncing',exists (select 1 from lemma_life.site_access_syncs s where s.user_id = owner_id
    and (s.received_at is null or s.received_at < s.requested_at)));
end
$$;
revoke all on function public.life_site_access_list(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_list(uuid) to authenticated;

create function public.life_site_access_revoke(p_expected_owner uuid,p_target jsonb,p_from text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  target_kind text := p_target->>'kind';
  target_grant text := p_target->>'grant_id';
  target_origin text := p_target->>'origin';
  grant_row public.life_site_grants;
  revocation lemma_life.site_access_revocations;
  now_at timestamptz;
  operation_id uuid := gen_random_uuid();
  pending record;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    owner_id := lemma_life.require_owner(p_expected_owner);
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','site_access_revoke',true);
    perform set_config('lemma.summary','Revoke site access',true);
  else
    owner_id := p_expected_owner;
  end if;
  if jsonb_typeof(p_target) is distinct from 'object' or (p_from in ('phone','web','ipad')) is not true then
    raise exception 'Invalid site access revoke' using errcode = '22023';
  end if;

  perform 1 from public.life_policy where user_id = owner_id for update;
  if target_kind = 'grant' and p_target - array['kind','grant_id'] = '{}'::jsonb and jsonb_typeof(p_target->'grant_id') = 'string' then
    select * into grant_row from public.life_site_grants g where (g.user_id,g.grant_id) = (owner_id,target_grant) for no key update;
    if not found then raise exception 'Site access is unavailable' using errcode = '22023'; end if;
    target_origin := grant_row.origin;
  elsif target_kind = 'installed' and p_target - array['kind','origin'] = '{}'::jsonb
    and lemma_life.site_access_exact_origin(target_origin) is true
    and (exists (select 1 from lemma_life.site_access_installed(owner_id) s where s.origin = target_origin)
      or (p_from = 'phone' and exists (select 1 from public.app_devices d join public.life_device_keys k
        on (k.user_id,k.app_device_id) = (d.user_id,d.id) where d.user_id = owner_id and d.platform = 'android'
          and k.purpose = 'device' and k.revoked_at is null))
      or exists (select 1 from lemma_life.site_access_revocations r where (r.user_id,r.origin) = (owner_id,target_origin)
        and r.grant_id is null)) then
    target_grant := null;
  else
    raise exception 'Invalid site access revoke' using errcode = '22023';
  end if;

  select * into revocation from lemma_life.site_access_revocations r where
    (r.user_id,r.origin) = (owner_id,target_origin) and r.grant_id is not distinct from target_grant order by r.revoked_at desc,r.id limit 1;
  if not found or (target_kind = 'installed' and revocation.confirmed_at is not null) then
    now_at := clock_timestamp();
    if target_kind = 'grant' then
      -- The list has one row per origin. Revoke every grant that still
      -- authorizes that origin and wait for each affected phone to confirm.
      insert into lemma_life.site_access_revocations(user_id,id,batch_id,grant_id,origin,phone_id,revoked_at,revoked_from)
        select g.user_id,case when g.grant_id = target_grant then operation_id else gen_random_uuid() end,
          operation_id,g.grant_id,g.origin,g.phone_id,now_at,p_from
        from public.life_site_grants g where (g.user_id,g.origin) = (owner_id,target_origin)
          and (g.grant_id = target_grant or (g.revoked_at is null and g.expires_at > now_at))
        on conflict (user_id,grant_id) where grant_id is not null do nothing;
      update public.life_site_grants g set revoked_at = now_at,revoked_from = p_from
        from lemma_life.site_access_revocations r where (r.user_id,r.batch_id) = (owner_id,operation_id)
          and (g.user_id,g.grant_id) = (r.user_id,r.grant_id) and g.revoked_at is null;
    else
      insert into lemma_life.site_access_revocations(user_id,id,batch_id,origin,revoked_at,revoked_from)
        values (owner_id,operation_id,operation_id,target_origin,now_at,p_from);
      insert into lemma_life.policy_edits(user_id,target_kind,target,action_class,decision,unsigned,applied,created_at)
        select owner_id,'site',target_origin,action,'blocked',true,true,now_at
        from unnest(array['read','navigate','download','field.edit','form.submit','upload','account.sign_in',
          'sensitive.input','send','account.create','order','payment']) as actions(action);
      perform lemma_life.advance_rule_edit_revision(owner_id);
    end if;
    insert into lemma_life.site_access_audit(user_id,operation,outcome,origin,source,tool,summary,revoked_from)
      values (owner_id,'revoke','applied',target_origin,
        coalesce(nullif(current_setting('lemma.source',true),''),'app'),
        coalesce(nullif(current_setting('lemma.tool',true),''),'site_access_revoke'),
        coalesce(nullif(current_setting('lemma.summary',true),''),'Revoke site access'),p_from);
    select * into strict revocation from lemma_life.site_access_revocations r where
      (r.user_id,r.origin) = (owner_id,target_origin) and r.grant_id is not distinct from target_grant order by r.revoked_at desc,r.id limit 1;
  end if;
  for pending in select r.id from lemma_life.site_access_revocations r where
    (r.user_id,r.batch_id) = (owner_id,revocation.batch_id) and r.confirmed_at is null
  loop
    perform lemma_life.queue_site_access_revoke(owner_id,pending.id);
  end loop;
  return jsonb_build_object('operation_id',revocation.id,
    'status',case when exists (select 1 from lemma_life.site_access_revocations r
      where (r.user_id,r.batch_id) = (owner_id,revocation.batch_id) and r.confirmed_at is null) then 'revoking' else 'revoked' end);
end
$$;
revoke all on function public.life_site_access_revoke(uuid,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.life_site_access_revoke(uuid,jsonb,text) to authenticated, service_role;

-- Renew expired deliveries and finish response deadlines even when Settings and
-- the requesting chat are closed. Stop defers delivery without forgetting it.
create function lemma_life.sweep_site_access()
returns void language plpgsql set search_path = '' as $$
declare
  next_owner uuid;
  pending record;
  phone uuid;
begin
  for next_owner in select p.user_id from public.life_policy p where p.enabled or
    exists (select 1 from lemma_life.site_access_requests r where r.user_id = p.user_id
      and r.answer is null and r.deadline_at <= clock_timestamp()) for update of p skip locked
  loop
    perform lemma_life.expire_site_access_requests(next_owner);
    for pending in select r.id from lemma_life.site_access_revocations r where r.user_id = next_owner and
      (r.confirmed_at is null or (r.grant_id is null and not lemma_life.site_access_restored(next_owner,r.origin,r.revoked_at)
        and not exists (select 1 from lemma_life.site_access_revocations newer where
          (newer.user_id,newer.origin) = (r.user_id,r.origin) and newer.grant_id is null and newer.revoked_at > r.revoked_at)))
    loop
      perform lemma_life.queue_site_access_revoke(next_owner,pending.id);
    end loop;
    for phone in select d.id from public.app_devices d where d.user_id = next_owner and d.platform = 'android'
    loop
      perform lemma_life.queue_site_access_sync(next_owner,phone);
    end loop;
  end loop;
end
$$;
revoke all on function lemma_life.sweep_site_access() from public, anon, authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lemma-life-site-access','* * * * *','select lemma_life.sweep_site_access()');
  end if;
end
$$;
