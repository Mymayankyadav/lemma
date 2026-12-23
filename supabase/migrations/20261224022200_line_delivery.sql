-- The phone supplies identifiers only. All owner reads use the live first-party
-- session, even for functions that return no rows when a record is unavailable.
create or replace function public.life_browser_assistant(p_session uuid, p_device uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.address ~* '^https://claude[.]ai(:443)?([/?#]|$)' then 'claude'
    when u.address ~* '^https://chatgpt[.]com(:443)?([/?#]|$)' then 'chatgpt'
    else 'other' end
  from public.life_browser_sessions s
  join public.life_device_keys k on (k.user_id,k.app_device_id,k.id)=(s.user_id,s.device_id,s.device_key_id)
    and k.purpose='device' and k.revoked_at is null
  join public.life_policy p on (p.user_id,p.generation)=(s.user_id,s.generation) and p.enabled
  join public.life_clients c on (c.user_id,c.id)=(s.user_id,s.client_id) and c.status='active'
  join auth.oauth_clients a on a.id=c.oauth_client_id and a.deleted_at is null
  -- An approved redirect identifies the relying party. Self-declared client
  -- metadata is used only for a native app's literal loopback callback.
  left join lateral (
    select r.redirect_uri from auth.oauth_authorizations r
    where r.user_id=s.user_id and r.client_id=a.id and r.status='approved'
    order by r.created_at desc,r.id limit 1
  ) approved on true
  cross join lateral (select case when approved.redirect_uri ~*
    '^https?://(localhost|127[.]0[.]0[.]1|[[]::1[]])(:[0-9]{1,5})?([/?#]|$)'
    then to_jsonb(a)->>'client_uri' else approved.redirect_uri end as address) u
  where s.user_id=lemma_life.first_party_owner() and s.device_id=p_device and s.id=p_session
    and s.mode in ('watch','drive') and s.state in ('active','paused')
    and s.ended_at is null and s.expires_at>statement_timestamp()
$$;
revoke all on function public.life_browser_assistant(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_browser_assistant(uuid,uuid) to authenticated;

-- Match the ordinary outbox's at-most-once delivery. A page is never fanned
-- out to a different device or to the owner's general Web Push subscriptions.
create or replace function public.page_notice_claim(p_user uuid,p_send bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare notice jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  update lemma_life.page_send_times r set notified_at=clock_timestamp()
    from public.page_sends s
    join public.app_devices d on (d.user_id,d.id)=(s.user_id,s.device_id)
    join public.device_push_tokens k on (k.user_id,k.device_key)=(d.user_id,d.device_key)
    join public.settings u on u.user_id=s.user_id
    where s.user_id=p_user and s.id=p_send and r.user_id=s.user_id and r.send_id=s.id
      and r.notified_at is null and s.created_at>clock_timestamp()-interval '24 hours'
      and u.notify->'enabled'='true'::jsonb and coalesce(u.notify->>'mode','as-happens') in ('as-happens','daily','weekly')
      and u.notify#>'{kinds,page}' is distinct from 'false'::jsonb
      and not exists(select from public.notify_holds h where h.user_id=p_user and h."until">clock_timestamp()
        and h.scope in ('all','page','page:'||s.id::text))
    returning jsonb_build_object('id',s.id::text,'title',s.title,'created_at',s.created_at,
      'token',k.token,'zone',u.time_zone,'quiet',u.notify->'quiet') into notice;
  return notice;
end $$;
revoke all on function public.page_notice_claim(uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function public.page_notice_claim(uuid,bigint) to service_role;

-- The minute job looks up identifiers only. The claim rechecks the target
-- and switches at delivery time, independent of the reminder queue.
create function public.page_notice_pending()
returns table(owner_id uuid,send_id text) language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  return query select s.user_id,s.id::text from public.page_sends s
    join lemma_life.page_send_times r on r.send_id=s.id and r.user_id=s.user_id
    join public.app_devices d on (d.user_id,d.id)=(s.user_id,s.device_id)
    join public.device_push_tokens k on (k.user_id,k.device_key)=(d.user_id,d.device_key)
    join public.settings u on u.user_id=s.user_id
    where r.notified_at is null and s.created_at>statement_timestamp()-interval '24 hours'
      and u.notify->'enabled'='true'::jsonb and coalesce(u.notify->>'mode','as-happens') in ('as-happens','daily','weekly')
      and u.notify#>'{kinds,page}' is distinct from 'false'::jsonb
      and not exists(select from public.notify_holds h where h.user_id=s.user_id and h."until">statement_timestamp()
        and h.scope in ('all','page','page:'||s.id::text))
    order by s.created_at,s.id limit 40;
end $$;
revoke all on function public.page_notice_pending() from public, anon, authenticated, service_role;
grant execute on function public.page_notice_pending() to service_role;
