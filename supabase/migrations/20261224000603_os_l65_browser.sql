-- The MCP connection must still control this seat. A Drive read_page grant
-- is scoped to this one session and this generation. A grant from a past
-- participant epoch or a different browser session confers no access.
create function lemma_life.drive_browser_access(p_owner uuid,p_client uuid,p_session uuid,p_args jsonb)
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
revoke all on function lemma_life.drive_browser_access(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create unlogged table lemma_life.drive_browser_bindings (
 user_id uuid not null,request_key uuid not null,binding text not null,
 created_at timestamptz not null default clock_timestamp(),primary key(user_id,request_key),
 foreign key(user_id,request_key) references lemma_life.browser_v3_commands(user_id,request_key) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_browser_bindings from anon, authenticated;
alter table lemma_life.drive_browser_bindings enable row level security;

create function public.drive_chat_browser_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_tool text,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer,p_families text[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare permission jsonb; response jsonb; context jsonb:=p_args->'opening';
begin
 if p_args->'protocol_version' is distinct from '3'::jsonb or p_args ?| array['profile','override_kind'] or
  p_op not in ('act','snapshot','screenshot') or (context is not null and (
    p_op<>'act' or jsonb_typeof(context)<>'object' or context-array['source_kind','opener_ref','opener_version']<>'{}'
    or not context ?& array['source_kind','opener_ref','opener_version'] or
    (context->>'source_kind' in ('standalone','link','popup')) is not true or
    (select count(*) from jsonb_array_elements(p_args->'steps') s where s->>'kind'='tab_open')<>1))
    then return '{"code":"denied"}'::jsonb; end if;
 permission:=lemma_life.drive_browser_access(p_owner,p_oauth_client,p_session,p_args);
 if permission->>'code' is distinct from 'allowed' then return permission; end if;
 if p_op='act' then
  response:=public.life_browser_begin_v3(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_tool,p_op,
    p_session,p_args,p_wait_ms,p_families);
 else
  response:=public.life_browser_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_tool,p_op,
   p_session,p_args,p_wait_ms);
 end if;
 if response ? 'command' and permission ? 'binding' then
   insert into lemma_life.drive_browser_bindings(user_id,request_key,binding)
    values(p_owner,p_request_key,permission->>'binding');
 end if;
 return response;
end
$$;
revoke all on function public.drive_chat_browser_begin(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer,text[]) from public,anon,authenticated;
grant execute on function public.drive_chat_browser_begin(uuid,uuid,uuid,bigint,uuid,text,text,uuid,jsonb,integer,text[]) to service_role;

create function public.drive_chat_browser_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_completed_at timestamptz,p_valid boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare permission jsonb; original text; payload jsonb; page_url text; allowed boolean; result jsonb;
begin
 select lemma_life.drive_browser_access(p_owner,p_oauth_client,b.session_id,coalesce(h.args,v.args)),
    bound.binding,coalesce(h.payload,v.payload)
   into permission,original,payload from lemma_life.browser_calls b
  join lemma_life.browser_v3_commands v using(user_id,request_key)
  join lemma_life.drive_browser_bindings bound using(user_id,request_key)
  left join lemma_life.drive_browser_handoff h on (h.user_id,h.command_id)=(v.user_id,v.command_id)
  where (b.user_id,b.request_key,b.calling_session)=(p_owner,p_request_key,p_auth_session)
   and b.released_at is null and coalesce(h.args,v.args) ? 'task_ref';
 page_url:=coalesce(payload#>>'{page,url}',payload#>>'{document,url}',payload#>>'{screenshot,url}');
 allowed:=permission->>'code'='allowed' and original=permission->>'binding'
   and (page_url is null or substring(page_url from '^https://[^/?#]+')=permission->>'site');
 result:=public.life_browser_release(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
   p_completed_at,p_valid and allowed is true);
 delete from lemma_life.drive_browser_bindings where (user_id,request_key)=(p_owner,p_request_key);
 return result;
end
$$;
revoke all on function public.drive_chat_browser_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.drive_chat_browser_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean) to service_role;
