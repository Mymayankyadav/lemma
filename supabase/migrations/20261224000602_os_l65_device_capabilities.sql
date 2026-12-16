-- Capabilities describe the current device key, independently of opt-in.
create table lemma_life.drive_device_capabilities (
 user_id uuid not null references auth.users(id) on delete cascade,
 device_id uuid not null, device_key_id uuid not null,
 reported_at timestamptz not null check(isfinite(reported_at)),
 request_id uuid not null,
 capabilities text[] not null check(capabilities <@ array['tab_profiles_v1','drive_task_v1']
   and cardinality(capabilities)<=2 and array_position(capabilities,null) is null
   and (cardinality(capabilities)<2 or capabilities[1]<>capabilities[2])),
 primary key(user_id,device_id)
);
revoke insert, update, delete, truncate on lemma_life.drive_device_capabilities from anon, authenticated;
alter table lemma_life.drive_device_capabilities enable row level security;
grant select on lemma_life.drive_device_capabilities to authenticated;
create policy drive_device_capabilities_owner on lemma_life.drive_device_capabilities for select to authenticated
 using(user_id=(select lemma_life.first_party_owner()));

create function public.drive_capability_authority(p_owner uuid,p_auth_session uuid,p_device uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 -- Some fresh schemas have no session catalog yet. Defer resolution until
 -- use and never accept a device report without a live first-party session.
 if to_regclass('auth.sessions') is null then return null; end if;
 return (select jsonb_build_object('publicKey',encode(k.public_key,'hex'),'keyId',k.key_id,'enrollment',k.id)
 from public.life_device_keys k join public.app_devices d on (d.user_id,d.id)=(k.user_id,k.app_device_id)
 join auth.sessions s on s.user_id=k.user_id and s.id=p_auth_session
 where (k.user_id,k.app_device_id)=(p_owner,p_device) and d.platform='android'
  and k.purpose='device' and k.revoked_at is null and s.oauth_client_id is null
  and (s.not_after is null or s.not_after>clock_timestamp())
  and not exists(select 1 from public.account_deletion_requests a where a.user_id=p_owner)
 for share of k,s,d);
end
$$;
revoke all on function public.drive_capability_authority(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.drive_capability_authority(uuid,uuid,uuid) to service_role;

create function public.drive_report_capabilities(p_owner uuid,p_auth_session uuid,p_device uuid,p_key uuid,
 p_request uuid,p_reported_at timestamptz,p_capabilities text[])
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_key is null or public.drive_capability_authority(p_owner,p_auth_session,p_device)->>'enrollment' is distinct from p_key::text
  or p_reported_at not between clock_timestamp()-interval '5 minutes' and clock_timestamp()+interval '5 minutes'
 then return null; end if;
 insert into lemma_life.drive_device_capabilities as c(user_id,device_id,device_key_id,request_id,reported_at,capabilities)
  values(p_owner,p_device,p_key,p_request,p_reported_at,p_capabilities)
 on conflict(user_id,device_id) do update set device_key_id=excluded.device_key_id,reported_at=excluded.reported_at,
   request_id=excluded.request_id,capabilities=excluded.capabilities
 where c.device_key_id<>excluded.device_key_id or (c.reported_at<excluded.reported_at and c.request_id<>excluded.request_id);
 if not found then return null; end if;
 return exists(select 1 from public.settings where user_id=p_owner and flags->'driveTasks'='true'::jsonb);
end
$$;
revoke all on function public.drive_report_capabilities(uuid,uuid,uuid,uuid,uuid,timestamptz,text[]) from public,anon,authenticated;
grant execute on function public.drive_report_capabilities(uuid,uuid,uuid,uuid,uuid,timestamptz,text[]) to service_role;

create function lemma_life.drive_task_phone(t lemma_life.drive_tasks) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from lemma_life.drive_device_capabilities c join public.life_device_keys k
  on (k.user_id,k.app_device_id,k.id)=(c.user_id,c.device_id,c.device_key_id)
  where c.user_id=t.user_id and k.purpose='device' and k.revoked_at is null and c.capabilities @> array['drive_task_v1']
   and (t.state='planning' or (lemma_life.drive_live_session(t) and exists(
    select 1 from lemma_life.drive_task_sessions s join public.life_browser_sessions b
     on b.user_id=t.user_id and b.id::text=s.browser_session_ref
    where s.task_id=t.id and s.generation=t.generation and s.ended is null
     and (b.device_id,b.device_key_id)=(c.device_id,c.device_key_id)))))
$$;
revoke all on function lemma_life.drive_task_phone(lemma_life.drive_tasks) from public,anon,authenticated,service_role;
