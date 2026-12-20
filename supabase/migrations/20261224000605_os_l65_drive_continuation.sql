-- A final assessment retires the Security role. Recover a lost reply for
-- that completed case without ever reactivating the assessor or opening a
-- second path to drive_security_review. Require a fresh admitted chat call.
create function public.drive_chat_assessment_receipt(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_task text,p_generation integer,p_answer jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor public.life_clients;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
 if actor.status is distinct from 'active' or p_generation is distinct from t.generation
  or not lemma_life.drive_chat_enabled(p_owner) or p_answer->>'kind' is distinct from 'assess'
  or not exists(select 1 from lemma_life.drive_tool_receipts where (user_id,oauth_client,request_key,tool,operation,outcome)=
   (p_owner,p_oauth_client,p_request_key,'drive_review','assess','allowed') for update)
 then return null; end if;
 return lemma_life.drive_security_receipt(t,p_oauth_client,p_answer,true);
exception when unique_violation then
 return jsonb_build_object('conflict',true);
end
$$;
revoke all on function public.drive_chat_assessment_receipt(uuid,uuid,uuid,bigint,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.drive_chat_assessment_receipt(uuid,uuid,uuid,bigint,uuid,text,integer,jsonb) to service_role;

-- Keep the existing entry point and grants. A replacement site grant or
-- new tab with the old short ref must invalidate an outstanding phone wait.

create or replace function lemma_life.drive_browser_access(p_owner uuid,p_client uuid,p_session uuid,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; capabilities text[];
 tab lemma_life.drive_task_transient; site text; scope_ref text;
 denied constant jsonb:='{"code":"denied"}';
begin
 if not lemma_life.drive_chat_enabled(p_owner) then return denied; end if;
 if p_args ? 'task_ref' then
  t:=lemma_life.drive_task_lock(p_owner,p_args->>'task_ref');
  actor:=lemma_life.drive_task_actor(t.id,p_client);
  if actor.role='security' or t.generation is distinct from (p_args->>'generation')::int or not lemma_life.drive_live_session(t)
    or not exists(select 1 from lemma_life.drive_task_sessions s where s.task_id=t.id and s.ended is null
     and s.generation=t.generation and s.browser_session_ref=p_session::text) then return denied; end if;
 elsif p_args ? 'generation' or not p_args ? 'opening' then return denied; end if;
 select c.capabilities into capabilities from public.life_browser_sessions b join public.life_clients a
  on a.user_id=b.user_id and a.id=b.client_id
  join public.life_device_keys k on (k.user_id,k.app_device_id,k.id)=(b.user_id,b.device_id,b.device_key_id)
  join lemma_life.drive_device_capabilities c on (c.user_id,c.device_id,c.device_key_id)=(k.user_id,k.app_device_id,k.id)
  where (b.user_id,b.id)=(p_owner,p_session) and b.state='active' and b.mode='drive'
    and b.expires_at>clock_timestamp() and b.ended_at is null and k.purpose='device' and k.revoked_at is null
    and a.oauth_client_id=p_client and a.status='active' for share of c;
 if capabilities is null or (p_args ? 'task_ref' and not capabilities @> array['drive_task_v1'])
  or (p_args ? 'opening' and not capabilities @> array['tab_profiles_v1']) then return '{"code":"unsupported_step"}'; end if;
 if p_args ? 'task_ref' then
  select * into tab from lemma_life.drive_task_transient x where x.task_id=t.id and x.generation=t.generation
   and x.category='tab' and x.current_tab and x.expires>clock_timestamp();
  site:=tab.payload->>'site';
  scope_ref:=lemma_life.drive_site_scope_ref(t,actor.id,p_session,site);
  if site is null or scope_ref is null
    or exists(select 1 from jsonb_array_elements(p_args->'steps') step where step->>'kind' in ('go','tab_open')
      and substring(step->>'url' from '^https://[^/?#]+') is distinct from site)
  then return denied; end if;
  -- Bind this tab lifetime, grant and participant epoch across the phone wait.
  -- The unlogged binding is never part of the command or the MCP response.
  return jsonb_build_object('code','allowed','site',site,'binding',encode(sha256(convert_to(
   jsonb_build_array(t.id,t.generation,actor.id,actor.epoch,p_session,scope_ref,tab.instance_id,tab.ref,tab.payload->'tab_version',
      tab.payload->'profile',site)::text,'UTF8')),'hex'));
 elsif exists(select 1 from lemma_life.drive_task_sessions s join lemma_life.drive_tasks dt on dt.id=s.task_id
   where dt.user_id=p_owner and s.browser_session_ref=p_session::text and s.ended is null and s.generation=dt.generation)
 then return denied; end if;
 return '{"code":"allowed"}';
exception when insufficient_privilege then return denied;
end
$$;
