-- A cold Life Today shares one request with the shell's initial device and
-- change-feed reads. Later Home refreshes and shell polls keep their APIs.
create function public.life_workspace_boot(
  p_key text,p_label text,p_platform text,p_include_money boolean,p_include_exam boolean
)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  device jsonb;
  commands jsonb;
begin
  -- Check before registration or recovery can write anything. An OAuth token
  -- must not gain a device or the first-party Settings projection through this RPC.
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  device := public.register_app_device(p_key,p_label,p_platform);
  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at,c.id),'[]'::jsonb)
    into commands from public.device_commands_recoverable((device->>'id')::uuid) c;

  -- One statement snapshot for Home, Settings and the journal boundary. The
  -- journal allocates cursors under its per-owner transaction lock, so a later
  -- committed change cannot be hidden below this checkpoint. Include pruning
  -- even when no journal rows remain. RLS and explicit owner filters both apply.
  return (select jsonb_build_object(
    'home',public.life_workspace_home(p_include_money,p_include_exam),
    'settings',(select to_jsonb(s) from public.settings s where s.user_id = owner_id),
    'device',device,'commands',commands,
    'checkpoint',greatest(
      coalesce((select max(c.cursor) from public.owner_changes c where c.user_id = owner_id),0),
      coalesce((select r.pruned_through_cursor from public.owner_change_retention r where r.user_id = owner_id),0)
    )
  ));
end
$$;
revoke all on function public.life_workspace_boot(text,text,text,boolean,boolean) from public,anon,service_role;
grant execute on function public.life_workspace_boot(text,text,text,boolean,boolean) to authenticated;

-- Account setup can also require a time-zone update after travel. Keep those
-- existing operations in one request for a cold Today, before its snapshot.
create function public.life_workspace_setup(p_zone text)
returns public.settings language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  result public.settings;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if p_zone is not null and not exists(select 1 from pg_catalog.pg_timezone_names where name = p_zone) then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  result := public.bootstrap();
  if p_zone is not null and p_zone is distinct from result.time_zone then
    update public.settings set time_zone = p_zone where user_id = owner_id returning * into strict result;
  end if;
  return result;
end
$$;
revoke all on function public.life_workspace_setup(text) from public,anon,service_role;
grant execute on function public.life_workspace_setup(text) to authenticated;
