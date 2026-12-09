create or replace function public.today_needs_you_open_approval(p_expected_owner uuid,p_approval_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  pending record;
begin
  if p_approval_id is null then return false; end if;
  perform 1 from public.life_policy where user_id = owner_id and enabled for share;
  if not found then return false; end if;
  select * into pending from lemma_life.today_reviewable_site_requests(owner_id,p_approval_id,clock_timestamp());
  if not found or pending.answer is not null then return false; end if;
  -- A claimed request still belongs to the phone. The wake only prompts the
  -- relay to poll; it cannot claim the command again or decide the request.
  perform lemma_life.today_wake_approval(owner_id,p_approval_id,pending.device_key_id,pending.command_version);
  return true;
end
$$;

create function public.today_needs_you_watch_drive(p_expected_owner uuid,p_session_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  current_generation bigint;
  device_key uuid;
begin
  select p.generation into current_generation from public.life_policy p
    where p.user_id = owner_id and p.enabled for share;
  if not found then return false; end if;

  select k.id into device_key from public.life_browser_sessions s
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.id) = (s.user_id,s.device_id,s.device_key_id)
    join public.app_devices d on (d.user_id,d.id,d.platform) = (s.user_id,s.device_id,'android')
    where (s.user_id,s.id,s.generation) = (owner_id,p_session_id,current_generation)
      and s.mode = 'drive' and s.state = 'active' and s.ended_at is null and s.expires_at > clock_timestamp()
      and k.purpose = 'device' and k.revoked_at is null for share of s,k;
  if not found then return false; end if;

  -- Android treats the existing event as a poll signal and obtains commands
  -- from its authorized relay. The session ID identifies the selected task
  -- in the wake without creating a command or requesting a native route.
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(jsonb_build_object('session_id',p_session_id),'command_pending',
      lemma_life.life_command_topic(owner_id,device_key),true);
  end if;
  return true;
end
$$;
revoke all on function public.today_needs_you_watch_drive(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.today_needs_you_watch_drive(uuid,uuid) to authenticated;
