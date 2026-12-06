-- Per-owner configuration, OAuth handshakes and worker leases are private.
create index life_activity_source_kind_recent on public.life_activity_items(user_id,source_id,kind,occurred_at desc,id);

create view public.life_activity_index_v with (security_invoker=true) as
  select a.id,a.kind,a.title,a.summary,a.occurred_at,a.dismissed,
    s.label as source_label,s.kind as source_kind,am.external_url,am.schedule_precision,am.schedule_date
  from public.life_activity_items a
  left join public.life_sources s on (s.user_id,s.id) = (a.user_id,a.source_id)
  left join lemma_life.sync_activity_metadata am on (am.user_id,am.activity_id) = (a.user_id,a.id);
grant select on public.life_activity_index_v to authenticated;

create view public.life_mail_index_v with (security_invoker=true) as
  select m.id,m.subject,m.snippet,mm.sender,m.received_at,coalesce(mm.important,false) as important,
    s.label as source_label,s.kind as source_kind,
    a.id as activity_id,a.kind as activity_kind,a.title as activity_title,a.summary as activity_summary,a.occurred_at as activity_at,
    am.schedule_precision,am.schedule_date
  from public.life_mail_messages m
  left join public.life_activity_items a on (a.user_id,a.dedupe_key) = (m.user_id,m.dedupe_key)
  left join public.life_sources s on (s.user_id,s.id) = (m.user_id,m.source_id)
  left join lemma_life.sync_mail_metadata mm on (mm.user_id,mm.message_id) = (m.user_id,m.id)
  left join lemma_life.sync_activity_metadata am on (am.user_id,am.activity_id) = (a.user_id,a.id);
grant select on public.life_mail_index_v to authenticated;

create table lemma_life.sync_connections (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail','youtube','arxiv','github')),
  source_id uuid not null,
  config jsonb not null default '{}',
  status text not null default 'disconnected' check (status in ('disconnected','ready','needs_auth','quota','error')),
  vault_id uuid,
  oauth_attempt text,
  page_token text,
  claimed uuid,
  lease_until timestamptz,
  next_sync_at timestamptz not null default statement_timestamp(),
  synced_at timestamptz,
  primary key (user_id,provider),
  foreign key (user_id,source_id) references public.life_sources(user_id,id) on delete cascade
);
create index life_sync_due on lemma_life.sync_connections(next_sync_at) where status in ('ready','quota','error');
create table lemma_life.sync_oauth (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  verifier text not null,
  proof_hash text not null,
  code text,
  native boolean not null,
  expires_at timestamptz not null
);
create table lemma_life.sync_youtube_quota (
  day date primary key,
  calls integer not null check (calls between 1 and 100)
);
alter table lemma_life.sync_connections enable row level security;
alter table lemma_life.sync_oauth enable row level security;
alter table lemma_life.sync_youtube_quota enable row level security;

create function lemma_life.purge_sync_credential()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.vault_id is not null and to_regclass('vault.secrets') is not null then
    execute 'delete from vault.secrets where id = $1' using old.vault_id;
  end if;
  return old;
end
$$;
revoke all on function lemma_life.purge_sync_credential() from public,anon,authenticated,service_role;
create trigger life_sync_delete_credential after delete on lemma_life.sync_connections for each row
  execute function lemma_life.purge_sync_credential();

-- Browsers can see per-owner connection metadata, never credentials or handshake state.
create function public.life_sync_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('provider',provider,'status',status,'config',config,'syncedAt',synced_at)
    order by provider),'[]'::jsonb)
  from lemma_life.sync_connections where user_id = lemma_life.first_party_owner()
$$;
revoke all on function public.life_sync_status() from public,anon,authenticated,service_role;
grant execute on function public.life_sync_status() to authenticated;

create function public.life_sync_owner()
returns uuid language sql stable set search_path = '' as $$
  select lemma_life.first_party_owner()
$$;
revoke all on function public.life_sync_owner() from public,anon,authenticated,service_role;
grant execute on function public.life_sync_owner() to authenticated;

create function public.life_sync_provider_key(p_name text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare secret text;
begin
  if p_name not in ('life_sync_google_client_id','life_sync_google_client_secret','life_sync_youtube_key','life_sync_github_token')
     or to_regclass('vault.decrypted_secrets') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 order by created_at desc limit 1'
    into secret using p_name;
  return secret;
end
$$;
revoke all on function public.life_sync_provider_key(text) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_provider_key(text) to service_role;

create function public.life_sync_control(p_owner uuid,p_provider text,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  connection lemma_life.sync_connections;
  new_source uuid;
  token text;
  state_digest text := p_payload->>'stateHash';
  label text := case p_provider when 'gmail' then 'Gmail' when 'youtube' then 'YouTube'
    when 'arxiv' then 'arXiv' when 'github' then 'GitHub' end;
begin
  if p_owner is null or label is null or p_action not in ('connect','start','complete','disconnect')
     or (p_provider <> 'gmail' and p_action in ('start','complete'))
     or (p_provider = 'gmail' and p_action = 'connect') then
    raise exception 'Invalid Life connection' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || ':life-sync:' || p_provider,0));
  select * into connection from lemma_life.sync_connections
    where (user_id,provider) = (p_owner,p_provider) for update;
  if not found then
    if p_action = 'disconnect' then return '{}'::jsonb; end if;
    if p_action = 'complete' then return jsonb_build_object('applied',false); end if;
    insert into public.life_sources(user_id,kind,label)
      values (p_owner,p_provider,label) returning id into new_source;
    insert into lemma_life.sync_connections(user_id,provider,source_id)
      values (p_owner,p_provider,new_source) returning * into connection;
  end if;
  if p_action = 'start' then
    if coalesce(state_digest,'') !~ '^[a-f0-9]{64}$'
       or coalesce(p_payload->>'proofHash','') !~ '^[a-f0-9]{64}$'
       or coalesce(p_payload->>'verifier','') !~ '^[A-Za-z0-9_-]{43}$' then
      raise exception 'Invalid Gmail handshake' using errcode = '22023';
    end if;
    delete from lemma_life.sync_oauth where user_id = p_owner or expires_at <= statement_timestamp();
    insert into lemma_life.sync_oauth(state_hash,user_id,verifier,proof_hash,native,expires_at)
      values (state_digest,p_owner,p_payload->>'verifier',p_payload->>'proofHash',coalesce((p_payload->>'native')::boolean,false),
        statement_timestamp()+interval '10 minutes');
    update lemma_life.sync_connections set oauth_attempt = state_digest
      where (user_id,provider) = (p_owner,p_provider);
    return '{}'::jsonb;
  elsif p_action = 'complete' then
    if state_digest is null or connection.oauth_attempt is distinct from state_digest
       or exists (select from lemma_life.sync_oauth p where p.state_hash = state_digest) then
      return jsonb_build_object('applied',false);
    end if;
    token := nullif(p_payload->>'refresh','');
    if token is null then raise exception 'Gmail refresh token required' using errcode = '22023'; end if;
    if connection.vault_id is null then
      execute 'select vault.create_secret($1,$2,$3)' into connection.vault_id using token,
        'life_sync_gmail_' || p_owner::text, 'Read-only Gmail refresh token for Life';
    else
      execute 'select vault.update_secret($1,$2)' using connection.vault_id,token;
    end if;
    update lemma_life.sync_connections set status = 'ready',vault_id = connection.vault_id,oauth_attempt = null,
      claimed = null,lease_until = null,page_token = null,next_sync_at = statement_timestamp()
      where (user_id,provider) = (p_owner,p_provider);
  elsif p_action = 'connect' then
    update lemma_life.sync_connections set status = 'ready',config = p_payload,
      claimed = null,lease_until = null,page_token = null,next_sync_at = statement_timestamp()
      where (user_id,provider) = (p_owner,p_provider);
  else
    if p_provider = 'gmail' then
      delete from lemma_life.sync_oauth where user_id = p_owner;
      if connection.vault_id is not null then
        execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into token using connection.vault_id;
        execute 'delete from vault.secrets where id = $1' using connection.vault_id;
      end if;
    end if;
    update lemma_life.sync_connections set status = 'disconnected',vault_id = null,oauth_attempt = null,
      claimed = null,lease_until = null,page_token = null where (user_id,provider) = (p_owner,p_provider);
  end if;
  update public.life_sources set enabled = p_action <> 'disconnect' where (user_id,id) = (p_owner,connection.source_id);
  return jsonb_build_object('applied',true,'revoke',case when p_action = 'disconnect' then token end);
end
$$;
revoke all on function public.life_sync_control(uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_control(uuid,text,text,jsonb) to service_role;

-- The public redirect only stages the one-time code. The initiating app
-- presents a separate proof under the same authenticated owner to redeem it.
create function public.life_sync_oauth_stage(p_state_hash text,p_code text)
returns jsonb language sql security definer set search_path = '' as $$
  with staged as (
    update lemma_life.sync_oauth p set code = p_code
      from lemma_life.sync_connections c where p.state_hash = p_state_hash and p.code is null
        and p.expires_at > statement_timestamp() and char_length(p_code) between 1 and 2048
        and (c.user_id,c.provider,c.oauth_attempt) = (p.user_id,'gmail',p.state_hash)
      returning p.native
  )
  select jsonb_build_object('native',native) from staged
$$;
revoke all on function public.life_sync_oauth_stage(text,text) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_oauth_stage(text,text) to service_role;

create function public.life_sync_oauth_take(p_owner uuid,p_proof_hash text)
returns jsonb language sql security definer set search_path = '' as $$
  with consumed as (
    delete from lemma_life.sync_oauth p using lemma_life.sync_connections c
     where (p.user_id,p.proof_hash) = (p_owner,p_proof_hash) and p.expires_at > statement_timestamp()
       and p.code is not null and (c.user_id,c.provider,c.oauth_attempt) = (p.user_id,'gmail',p.state_hash)
     returning p.state_hash,p.verifier,p.code
  )
  select jsonb_build_object('stateHash',state_hash,'verifier',verifier,'code',code) from consumed
$$;
revoke all on function public.life_sync_oauth_take(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_oauth_take(uuid,text) to service_role;

create function public.life_sync_reserve_youtube()
returns boolean language sql security definer set search_path = '' as $$
  with reservation as (
    insert into lemma_life.sync_youtube_quota(day,calls)
      values ((statement_timestamp() at time zone 'America/Los_Angeles')::date,1)
    on conflict (day) do update set calls = sync_youtube_quota.calls + 1
      where sync_youtube_quota.calls < 100
    returning calls
  )
  select exists(select from reservation)
$$;
revoke all on function public.life_sync_reserve_youtube() from public,anon,authenticated,service_role;
grant execute on function public.life_sync_reserve_youtube() to service_role;

create function public.life_sync_claim()
returns setof jsonb language plpgsql security definer set search_path = '' as $$
declare
  job lemma_life.sync_connections;
  token text;
begin
  -- Keep at most one arXiv client in flight globally.
  perform pg_advisory_xact_lock(hashtextextended('life-sync-claim',0));
  for job in
    with arxiv_candidate as (
      select c.user_id from lemma_life.sync_connections c
      where c.provider = 'arxiv' and c.status in ('ready','quota','error')
        and c.next_sync_at <= statement_timestamp()
        and exists (select from public.life_sources s where (s.user_id,s.id) = (c.user_id,c.source_id) and s.enabled)
        and not exists (select from lemma_life.sync_connections
          where provider = 'arxiv' and lease_until > statement_timestamp())
      order by c.next_sync_at,c.user_id limit 1
    ), candidates as (
      select c.user_id,c.provider from lemma_life.sync_connections c
      where status in ('ready','quota','error') and next_sync_at <= statement_timestamp()
        and exists (select from public.life_sources s where (s.user_id,s.id) = (c.user_id,c.source_id) and s.enabled)
        and (lease_until is null or lease_until <= statement_timestamp())
        and (provider <> 'arxiv' or user_id in (select user_id from arxiv_candidate))
      order by next_sync_at,c.user_id,c.provider for update skip locked limit 8
    )
    update lemma_life.sync_connections c set claimed = gen_random_uuid(), lease_until = statement_timestamp()+interval '5 minutes'
      from candidates p where (c.user_id,c.provider) = (p.user_id,p.provider)
      returning c.*
  loop
    token := null;
    if job.vault_id is not null and to_regclass('vault.decrypted_secrets') is not null then
      execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into token using job.vault_id;
    end if;
    return next jsonb_build_object('owner',job.user_id,'provider',job.provider,'config',job.config,
      'job',job.claimed,'refresh',token,'continuation',job.page_token);
  end loop;
end
$$;
revoke all on function public.life_sync_claim() from public,anon,authenticated,service_role;
grant execute on function public.life_sync_claim() to service_role;

-- A retired lease must not authorize a later provider read, even if the
-- provider's token revocation is unavailable or an earlier response is late.
create function public.life_sync_job_active(p_owner uuid,p_provider text,p_job uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from lemma_life.sync_connections c
    join public.life_sources s on (s.user_id,s.id) = (c.user_id,c.source_id)
    where (c.user_id,c.provider,c.claimed) = (p_owner,p_provider,p_job)
      and c.status in ('ready','quota','error') and c.lease_until > statement_timestamp() and s.enabled
  )
$$;
revoke all on function public.life_sync_job_active(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_job_active(uuid,text,uuid) to service_role;

create function public.life_sync_finish(p_owner uuid,p_provider text,p_job uuid,p_result jsonb)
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
    page_token = case when result = 'ready' then nullif(left(p_result->>'continuation',512),'') end,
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
revoke all on function public.life_sync_finish(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_sync_finish(uuid,text,uuid,jsonb) to service_role;

create function lemma_life.request_life_sync()
returns void language plpgsql security definer set search_path = '' as $$
declare credential text;
begin
  delete from lemma_life.sync_oauth where expires_at <= statement_timestamp();
  delete from lemma_life.sync_youtube_quota where day < (statement_timestamp() at time zone 'America/Los_Angeles')::date - 7;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or to_regclass('vault.decrypted_secrets') is null then return; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 order by created_at desc limit 1'
    into credential using 'life_sync_cron_secret';
  if credential is null or char_length(credential) < 32 then return; end if;
  perform net.http_post(url:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/life-sync',
    headers:=jsonb_build_object('Content-Type','application/json','X-Lemma-Life-Sync',credential),
    body:='{"action":"sync"}'::jsonb,timeout_milliseconds:=60000);
end
$$;
revoke all on function lemma_life.request_life_sync() from public,anon,authenticated,service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create schema if not exists vault;
    create extension if not exists supabase_vault with schema vault;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lemma-life-sync','*/5 * * * *','select lemma_life.request_life_sync()');
  end if;
end
$$;
