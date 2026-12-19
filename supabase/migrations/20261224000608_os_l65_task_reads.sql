-- Task-bound continuation and signed tab inventory have their own read
-- transaction. Neither dispatches a global command or reads owner messages.
create function public.drive_chat_browser_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
 p_request_key uuid,p_session uuid,p_op text,p_task text,p_generation integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.life_clients;
 binding lemma_life.browser_bindings;
 permission jsonb;
 task lemma_life.drive_tasks;
 participant lemma_life.drive_task_participants;
 tabs jsonb;
 context jsonb:=jsonb_build_object('task_ref',p_task,'generation',p_generation);
 result jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
 if (p_request_key is not null and p_session is not null and p_op in ('next','tabs')
   and p_task ~ '^[A-Za-z0-9_-]{8,96}$' and p_generation>0) is not true then
  raise exception 'Invalid task browser read' using errcode='22023';
 end if;
 perform lemma_life.cobrowse_provenance('mcp','browser_read','Read current Drive task browser state');
 -- Keep the same task-before-policy lock order as task browser admission.
 permission:=lemma_life.drive_browser_access(p_owner,p_oauth_client,p_session,context);
 if permission->>'code' is distinct from 'allowed' then return permission; end if;
 perform 1 from public.life_policy where user_id=p_owner for update;
 actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
 if actor.status='active' and not exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner) then
  binding:=lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session);
 end if;
 if binding.session_id is null or binding.scope<>'life.browser'
  or permission is distinct from lemma_life.drive_browser_access(p_owner,p_oauth_client,p_session,context) then
  if actor.id is not null then
   perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read',p_op,'denied',p_session);
  end if;
  return '{"code":"denied"}';
 end if;
 if p_op='tabs' then
  task:=lemma_life.drive_task_lock(p_owner,p_task);
  participant:=lemma_life.drive_task_actor(task.id,p_oauth_client);
  -- Current-tab action authorization above is still required. Each listed
  -- background tab additionally needs its own still-live per-tab site scope;
  -- the action helper intentionally considers only the current tab.
  select coalesce(jsonb_agg(jsonb_build_object('tab_ref',x.tab_ref,'title',x.site)
    order by x.current_tab desc,x.tab_ref),'[]'::jsonb) into tabs from (
   select observed.tab_ref,observed.payload->>'site' site,observed.current_tab
   from lemma_life.drive_task_transient observed
   where observed.task_id=task.id and observed.generation=p_generation and observed.category='tab'
    and observed.expires>clock_timestamp() and exists(
     select 1 from lemma_life.drive_task_grants g join lemma_life.drive_task_transient scope
      on scope.task_id=g.task_id and scope.category='scope' and scope.ref=g.ref
       and scope.generation=g.generation and scope.tab_ref=observed.tab_ref and scope.expires>clock_timestamp()
     where g.task_id=task.id and g.participant_id=participant.id and g.resource='site' and g.access='read_page'
      and g.resource_ref=p_session::text and g.generation=p_generation and g.revoked is null and g.expires>clock_timestamp()
      and scope.payload->>'site'=observed.payload->>'site')
   order by observed.current_tab desc,observed.tab_ref limit 20
  ) x;
  -- Keep the established BrowserTab envelope. Never rename a signed ref or
  -- shorten an origin to fit it: an unrepresentable selected row is refused.
  if exists(select 1 from jsonb_array_elements(tabs) x where
    (x->>'tab_ref' ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' and char_length(x->>'title') between 1 and 120
     and x->>'title' ~ '^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?$') is not true) then
   result:='{"code":"refused"}';
  else
   result:=jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
    'payload',jsonb_build_object('kind','tabs','tabs',tabs)));
  end if;
 -- The following additive migration installs the minimized claim witness.
 -- Refuse during rolling deployment instead of looking at ordinary waits.
 elsif pg_catalog.to_regprocedure('lemma_life.drive_retained_next(uuid,uuid,uuid,uuid,uuid,bigint,text,integer,text)') is null then
  result:='{"code":"refused"}';
 else
  execute 'select lemma_life.drive_retained_next($1,$2,$3,$4,$5,$6,$7,$8,$9)'
   into result using p_owner,actor.id,p_auth_session,p_session,binding.grant_id,binding.attachment_version,
    p_task,p_generation,permission->>'binding';
  result:=coalesce(result,jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,
   'untrusted',true,'payload',jsonb_build_object('kind','ack'))));
 end if;
 perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read',p_op,
  coalesce(result->>'code','done'),p_session);
 return result;
exception when insufficient_privilege then return '{"code":"denied"}';
end
$$;
revoke all on function public.drive_chat_browser_read(uuid,uuid,uuid,bigint,uuid,uuid,text,text,integer)
 from public,anon,authenticated;
grant execute on function public.drive_chat_browser_read(uuid,uuid,uuid,bigint,uuid,uuid,text,text,integer) to service_role;
