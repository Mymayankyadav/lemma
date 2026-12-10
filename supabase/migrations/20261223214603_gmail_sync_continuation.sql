-- Failed Gmail reads leave an outstanding page intact. Only a successful
-- page, rejected continuation or lost authorization can retire that cursor.
create or replace function public.life_sync_finish(p_owner uuid,p_provider text,p_job uuid,p_result jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  connection lemma_life.sync_connections;
  row jsonb;
  occurred timestamptz;
  received timestamptz;
  expires timestamptz;
  item_key text;
  saved_activity uuid;
  saved_mail uuid;
  external_url text;
  precision text;
  zone text;
  result text := p_result->>'status';
  current_at timestamptz := statement_timestamp();
begin
  select * into connection from lemma_life.sync_connections c
    where (c.user_id,c.provider,c.claimed) = (p_owner,p_provider,p_job)
      and c.status in ('ready','quota','error') and c.lease_until > current_at
      and exists (select from public.life_sources s where (s.user_id,s.id) = (c.user_id,c.source_id) and s.enabled)
    for update;
  if not found then return false; end if;
  if result is null or result not in ('ready','needs_auth','quota','error') then
    raise exception 'Invalid Life sync outcome' using errcode = '22023';
  end if;
  if p_provider = 'gmail' and connection.vault_id is not null and nullif(p_result->>'refresh','') is not null then
    execute 'select vault.update_secret($1,$2)' using connection.vault_id,p_result->>'refresh';
  end if;

  if result = 'ready' then
    zone := coalesce((select time_zone from public.settings where user_id = p_owner),'UTC');
    for row in select value from jsonb_array_elements(coalesce(p_result->'items','[]'::jsonb)) limit 64
    loop
      if nullif(btrim(row->>'key'),'') is null or nullif(btrim(row->>'title'),'') is null then continue; end if;
      item_key := p_provider || ':' || left(row->>'key',160);
      precision := case when row->>'kind' in ('seminar','deadline') then
        case when (row->>'at') is not null or (row->'event'->>'time') is not null then 'exact'
          when (row->'event'->>'date') is not null then 'date' else 'unknown' end end;
      received := (row->'mail'->>'received')::timestamptz;
      occurred := coalesce((row->>'at')::timestamptz,
        ((row->'event'->>'date')::date + coalesce((row->'event'->>'time')::time,
          case when row->>'kind' = 'deadline' then time '23:59' else time '09:00' end)) at time zone zone,
        received,current_at);
      expires := greatest(occurred,coalesce(received,occurred)) +
        case when p_provider in ('youtube','arxiv') then interval '7 days' else interval '90 days' end;
      if not isfinite(occurred) or expires <= current_at
        or (received is not null and received + interval '90 days' <= current_at) then continue; end if;
      external_url := case
        when p_provider = 'youtube' and row->>'url' ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$' then row->>'url'
        when p_provider = 'arxiv' and row->>'url' ~ '^https://arxiv\.org/abs/[A-Za-z0-9./-]+$' then row->>'url'
        when p_provider = 'github' and row->>'url' ~ '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' then row->>'url'
        end;
      insert into public.life_activity_items(user_id,source_id,dedupe_key,kind,title,summary,occurred_at,expires_at)
        values (p_owner,connection.source_id,item_key,row->>'kind',left(btrim(row->>'title'),240),
          case when p_provider = 'gmail' then left(coalesce(row->>'summary',''),200) else left(coalesce(row->>'summary',''),400) end,
          occurred,expires)
      on conflict (user_id,dedupe_key) do update set
        kind = excluded.kind,title = excluded.title,summary = excluded.summary,occurred_at = excluded.occurred_at,
        expires_at = excluded.expires_at
        where life_activity_items.source_id = excluded.source_id
      returning id into saved_activity;
      if saved_activity is null then continue; end if;
      insert into lemma_life.sync_activity_metadata(user_id,activity_id,external_url,schedule_precision,schedule_date)
        values (p_owner,saved_activity,external_url,precision,
          case when precision = 'date' then (row->'event'->>'date')::date end)
        on conflict (user_id,activity_id) do update set external_url = excluded.external_url,
          schedule_precision = excluded.schedule_precision,schedule_date = excluded.schedule_date;
      if p_provider = 'gmail' and received is not null then
        insert into public.life_mail_messages(user_id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at)
          values (p_owner,connection.source_id,item_key,item_key,left(btrim(row->>'title'),240),
            left(coalesce(row->>'summary',''),200),received,received + interval '90 days')
        on conflict (user_id,message_key) do update set subject = excluded.subject,snippet = excluded.snippet
          where life_mail_messages.source_id = excluded.source_id
        returning id into saved_mail;
        if saved_mail is not null then
          insert into lemma_life.sync_mail_metadata(user_id,message_id,sender,important)
            values (p_owner,saved_mail,left(row->'mail'->>'sender',120),coalesce((row->'mail'->>'important')::boolean,false))
          on conflict (user_id,message_id) do update set sender = excluded.sender,important = excluded.important;
        end if;
      end if;
    end loop;
    if p_provider in ('youtube','arxiv') then
      delete from public.life_activity_items a where (a.user_id,a.source_id) = (p_owner,connection.source_id)
        and not a.dismissed and not exists (select 1 from jsonb_array_elements(coalesce(p_result->'items','[]'::jsonb)) j
          where a.dedupe_key = p_provider || ':' || left(j->>'key',160));
    end if;
  end if;

  update lemma_life.sync_connections set status = result,claimed = null,lease_until = null,
    page_token = case when result = 'ready' then nullif(left(p_result->>'continuation',512),'')
      when p_provider = 'gmail' and (result = 'quota' or (result = 'error'
        and p_result->'invalidContinuation' is distinct from 'true'::jsonb)) then connection.page_token end,
    synced_at = case when result = 'ready' then current_at else synced_at end,
    next_sync_at = case
      when p_provider = 'youtube' and result = 'quota' then
        (((current_at at time zone 'America/Los_Angeles')::date + 1)::timestamp at time zone 'America/Los_Angeles')
      when result <> 'ready' then current_at + interval '1 hour'
      when p_provider = 'gmail' and nullif(p_result->>'continuation','') is not null then current_at
      when p_provider in ('youtube','arxiv') then current_at + interval '6 hours'
      else current_at + interval '1 hour'
    end
    where (user_id,provider) = (p_owner,p_provider);
  return true;
end
$$;

