-- Owner notes have their own cursor: they never consume a started event or
-- advance the phone's snapshot/step cursor. Each explicit reattachment gets
-- its own delivery history until deletion of the parent session.
set search_path = lemma_life, pg_catalog;
create table browser_owner_message_cursors (
  user_id uuid not null,
  session_id uuid not null,
  attachment_version bigint not null check (attachment_version > 0),
  last_seq bigint not null check (last_seq > 0),
  primary key (user_id,session_id,attachment_version),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade
);
revoke insert, update, delete, truncate on table browser_owner_message_cursors from anon, authenticated;
revoke all on table browser_owner_message_cursors from public, anon, authenticated, service_role;
reset search_path;
create index life_browser_events_owner_messages on public.life_browser_events(user_id,session_id,seq)
  where kind = 'owner_message';

-- The existing begin RPC remains the fallback for the ordinary phone path.
create function public.life_browser_next(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_session uuid,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  messages jsonb;
  final_seq bigint;
begin
  perform lemma_life.cobrowse_provenance('mcp','browser_read','Read browser owner messages');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_session is not null and p_request_key is not null and p_wait_ms between 1000 and 25000) is not true then
    raise exception 'Invalid owner message read' using errcode = '22023';
  end if;

  -- This is also the lock used by attach, Stop, signed Send and the ordinary
  -- browser relay. A concurrent reader observes the committed cursor. A new
  -- event either precedes this transaction or remains pending for the next.
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session,true);
  end if;
  if binding.session_id is not null then
    select jsonb_agg(jsonb_build_object('id',e.id,'seq',e.seq,'text',e.payload->'text',
      'capture_ids',e.payload->'capture_ids','created_at',e.created_at) order by e.seq),max(e.seq)
      into messages,final_seq
      from (
        select event.id,event.seq,event.payload,event.created_at from public.life_browser_events event
        where (event.user_id,event.session_id,event.kind) = (p_owner,p_session,'owner_message')
          and event.seq > coalesce((select c.last_seq from lemma_life.browser_owner_message_cursors c
            where (c.user_id,c.session_id,c.attachment_version) = (p_owner,p_session,binding.attachment_version)),0)
        order by event.seq limit 20
      ) e;
    if final_seq is not null then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','done',p_session);
      insert into lemma_life.browser_owner_message_cursors (user_id,session_id,attachment_version,last_seq)
        values (p_owner,p_session,binding.attachment_version,final_seq)
        on conflict (user_id,session_id,attachment_version) do update set last_seq = excluded.last_seq;
      return jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
        'payload',jsonb_build_object('kind','owner_messages','messages',messages)));
    end if;
  end if;
  return public.life_browser_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
    'browser_read','next',p_session,'{}'::jsonb,p_wait_ms);
end
$$;
revoke all on function public.life_browser_next(uuid,uuid,uuid,bigint,uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.life_browser_next(uuid,uuid,uuid,bigint,uuid,uuid,integer) to service_role;
