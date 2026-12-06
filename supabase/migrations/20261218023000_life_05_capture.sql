create table public.life_health_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (isfinite(day)),
  steps integer check (steps between 0 and 1000000),
  sleep_minutes integer check (sleep_minutes between 0 and 1500),
  exercise_minutes integer check (exercise_minutes between 0 and 1500),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id,day)
);

create table public.life_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (isfinite(day)),
  dimension text not null check (dimension in ('category','app')),
  key text not null check (char_length(btrim(key)) between 1 and 200),
  minutes integer not null check (minutes between 0 and 1500),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id,day,dimension,key)
);

create table public.life_capture_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default statement_timestamp() + interval '1 year',
  revoked_at timestamptz,
  last_used_at timestamptz,
  primary key (user_id,id),
  check (isfinite(expires_at) and expires_at > created_at)
);
create index life_capture_tokens_owner_recent on public.life_capture_tokens(user_id, created_at desc, id);

create table lemma_life.capture_files (
  user_id uuid not null,
  proposal_id uuid not null,
  file_bytes bytea not null check (octet_length(file_bytes) between 1 and 1048576),
  primary key (user_id,proposal_id),
  foreign key (user_id,proposal_id) references public.life_proposals(user_id,id) on delete cascade
);
alter table lemma_life.capture_files enable row level security;
alter table public.life_health_daily enable row level security;
alter table public.life_usage_daily enable row level security;
alter table public.life_capture_tokens enable row level security;
revoke all on table public.life_health_daily, public.life_usage_daily, public.life_capture_tokens
  from public, anon, authenticated, service_role;
grant select on table public.life_health_daily, public.life_usage_daily to authenticated;
grant select (user_id,id,label,created_at,expires_at,revoked_at,last_used_at) on public.life_capture_tokens to authenticated;
create policy life_health_daily_owner_read on public.life_health_daily for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_usage_daily_owner_read on public.life_usage_daily for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_capture_tokens_owner_read on public.life_capture_tokens for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

create function lemma_life.upsert_health_day(p_day date,p_steps integer,p_sleep_minutes integer,p_exercise_minutes integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if p_day is null or p_day not between current_date - 30 and current_date + 1 then
    raise exception 'Health day is out of range' using errcode = '22023';
  end if;
  if p_steps not between 0 and 1000000 or p_sleep_minutes not between 0 and 1500
      or p_exercise_minutes not between 0 and 1500 then
    raise exception 'Health metrics are out of range' using errcode = '22023';
  end if;

  insert into public.life_health_daily(user_id,day,steps,sleep_minutes,exercise_minutes)
    values (owner_id,p_day,p_steps,p_sleep_minutes,p_exercise_minutes)
    on conflict (user_id,day) do update set steps = excluded.steps,
      sleep_minutes = excluded.sleep_minutes, exercise_minutes = excluded.exercise_minutes,
      updated_at = excluded.updated_at;
  return pg_catalog.jsonb_build_object('day',p_day);
end
$$;
revoke all on function lemma_life.upsert_health_day(date,integer,integer,integer) from public, anon, authenticated, service_role;
grant execute on function lemma_life.upsert_health_day(date,integer,integer,integer) to authenticated;
create function public.life_upsert_health_day(p_day date,p_steps integer,p_sleep_minutes integer,p_exercise_minutes integer)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.upsert_health_day(p_day,p_steps,p_sleep_minutes,p_exercise_minutes)
$$;
revoke all on function public.life_upsert_health_day(date,integer,integer,integer) from public, anon, authenticated, service_role;
grant execute on function public.life_upsert_health_day(date,integer,integer,integer) to authenticated;

create function lemma_life.upsert_usage_day(p_day date,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  usage_row jsonb;
  row_minutes numeric;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if p_day is null or p_day not between current_date - 30 and current_date + 1 then
    raise exception 'Usage day is out of range' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Usage rows must be an array' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_rows) > 200 then
    raise exception 'A usage day can contain at most 200 rows' using errcode = '22023';
  end if;
  for usage_row in select value from pg_catalog.jsonb_array_elements(p_rows) loop
    if pg_catalog.jsonb_typeof(usage_row) is distinct from 'object'
        or pg_catalog.jsonb_typeof(usage_row->'dimension') is distinct from 'string'
        or usage_row->>'dimension' not in ('category','app')
        or pg_catalog.jsonb_typeof(usage_row->'key') is distinct from 'string'
        or pg_catalog.char_length(pg_catalog.btrim(usage_row->>'key')) not between 1 and 200
        or pg_catalog.jsonb_typeof(usage_row->'minutes') is distinct from 'number' then
      raise exception 'Invalid usage row' using errcode = '22023';
    end if;
    row_minutes := (usage_row->'minutes')::numeric;
    if row_minutes not between 0 and 1500 or row_minutes <> pg_catalog.trunc(row_minutes) then
      raise exception 'Usage minutes must be an integer from 0 to 1500' using errcode = '22023';
    end if;
  end loop;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) as item(value)
      group by value->>'dimension',value->>'key' having count(*) > 1) then
    raise exception 'Duplicate usage dimension and key' using errcode = '22023';
  end if;

  -- Serialize replacements of the same owner/day, including days with no rows to lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    owner_id::text || ':life-usage-day:' || (p_day - date '2000-01-01')::text,0));
  delete from public.life_usage_daily where (user_id,day) = (owner_id,p_day);
  begin
    insert into public.life_usage_daily(user_id,day,dimension,key,minutes)
      select owner_id,p_day,value->>'dimension',value->>'key',(value->'minutes')::numeric::integer
      from pg_catalog.jsonb_array_elements(p_rows) as item(value);
  exception when program_limit_exceeded then
    -- The primary key indexes the supplied value, including its padding.
    raise exception 'Usage key is too large to store' using errcode = '22023';
  end;
  return pg_catalog.jsonb_build_object('day',p_day,'row_count',pg_catalog.jsonb_array_length(p_rows));
end
$$;
revoke all on function lemma_life.upsert_usage_day(date,jsonb) from public, anon, authenticated, service_role;
grant execute on function lemma_life.upsert_usage_day(date,jsonb) to authenticated;
create function public.life_upsert_usage_day(p_day date,p_rows jsonb)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.upsert_usage_day(p_day,p_rows)
$$;
revoke all on function public.life_upsert_usage_day(date,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_upsert_usage_day(date,jsonb) to authenticated;

create function lemma_life.create_capture_token(p_label text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  token_value text;
  token_row public.life_capture_tokens;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if p_label is null or pg_catalog.char_length(pg_catalog.btrim(p_label)) not between 1 and 100 then
    raise exception 'Enter a device name of at most 100 characters' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text || ':capture-issue',0));
  if (select count(*) from public.life_capture_tokens where user_id = owner_id
      and revoked_at is null and expires_at > pg_catalog.statement_timestamp()) >= 30 then
    raise exception 'Revoke a device token before creating another' using errcode = '22023';
  end if;
  if exists (select 1 from public.life_capture_tokens where user_id = owner_id
      and pg_catalog.lower(label) = pg_catalog.lower(pg_catalog.btrim(p_label)) and revoked_at is null
      and expires_at > pg_catalog.statement_timestamp()) then
    raise exception 'This device already has an active token' using errcode = '22023';
  end if;
  token_value := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  insert into public.life_capture_tokens(user_id,label,token_hash)
    values (owner_id,pg_catalog.btrim(p_label),pg_catalog.sha256(pg_catalog.convert_to(token_value,'UTF8')))
    returning * into token_row;
  return pg_catalog.jsonb_build_object('id',token_row.id,'token',token_value);
end
$$;
revoke all on function lemma_life.create_capture_token(text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.create_capture_token(text) to authenticated;
create function public.life_create_capture_token(p_label text)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.create_capture_token(p_label)
$$;
revoke all on function public.life_create_capture_token(text) from public, anon, authenticated, service_role;
grant execute on function public.life_create_capture_token(text) to authenticated;

create function lemma_life.revoke_capture_token(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  update public.life_capture_tokens set revoked_at = coalesce(revoked_at,pg_catalog.clock_timestamp())
    where (user_id,id) = (owner_id,p_id);
  return found;
end
$$;
revoke all on function lemma_life.revoke_capture_token(uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.revoke_capture_token(uuid) to authenticated;
create function public.life_revoke_capture_token(p_id uuid)
returns boolean language sql set search_path = '' as $$
  select lemma_life.revoke_capture_token(p_id)
$$;
revoke all on function public.life_revoke_capture_token(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_revoke_capture_token(uuid) to authenticated;

create function lemma_life.submit_capture(p_hash text,p_id uuid,p_kind text,p_content text,p_filename text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  credential public.life_capture_tokens;
  previous public.life_proposals;
  file_data bytea;
  capture_title text;
  capture_payload jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into credential from public.life_capture_tokens
    where token_hash = pg_catalog.decode(p_hash,'hex') for update;
  if not found or credential.revoked_at is not null or credential.expires_at <= pg_catalog.clock_timestamp() then
    return null;
  end if;
  if p_id is null or p_content is null or p_kind is null or p_kind not in ('text','url','file')
     or (p_filename is not null) <> (p_kind = 'file') then
    raise exception 'Invalid capture' using errcode = '22023';
  end if;
  case p_kind
    when 'text' then
      if pg_catalog.char_length(pg_catalog.btrim(p_content)) not between 1 and 8000 then
        raise exception 'Capture text is empty or too long' using errcode = '22023';
      end if;
      capture_title := pg_catalog.left(pg_catalog.btrim(p_content),120);
      capture_payload := pg_catalog.jsonb_build_object('type','text','text',p_content);
    when 'url' then
      if pg_catalog.char_length(p_content) > 2048
         or p_content !~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' then
        raise exception 'Invalid capture URL' using errcode = '22023';
      end if;
      capture_title := pg_catalog.left(p_content,120);
      capture_payload := pg_catalog.jsonb_build_object('type','url','url',p_content);
    when 'file' then
      if pg_catalog.char_length(pg_catalog.btrim(p_filename)) not between 1 and 200
         or p_filename ~ '[[:cntrl:]/\\]' or octet_length(p_content) > 1398104 then
        raise exception 'Invalid capture file' using errcode = '22023';
      end if;
      file_data := pg_catalog.decode(p_content,'base64');
      if octet_length(file_data) not between 1 and 1048576 then
        raise exception 'Capture file exceeds the size limit' using errcode = '22023';
      end if;
      capture_title := p_filename;
      capture_payload := pg_catalog.jsonb_build_object('type','file','name',p_filename,'bytes',octet_length(file_data));
  end case;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(credential.user_id::text || ':capture-inbox',0));
  select * into previous from public.life_proposals where (user_id,id) = (credential.user_id,p_id);
  if found then
    if previous.kind <> 'capture' or previous.payload <> capture_payload
        or (p_kind = 'file' and not exists (select 1 from lemma_life.capture_files
          where (user_id,proposal_id) = (credential.user_id,p_id) and file_bytes = file_data)) then
      raise exception 'Capture request id was already used' using errcode = '23505';
    end if;
  else
    if (select count(*) from public.life_proposals where user_id = credential.user_id
        and kind = 'capture' and status = 'pending') >= 100 then
      raise exception 'Clear pending captures before sending more' using errcode = '54000';
    end if;
    insert into public.life_proposals(user_id,id,kind,title,payload)
      values (credential.user_id,p_id,'capture',capture_title,capture_payload);
    if file_data is not null then
      insert into lemma_life.capture_files(user_id,proposal_id,file_bytes)
        values (credential.user_id,p_id,file_data);
    end if;
  end if;
  update public.life_capture_tokens set last_used_at = pg_catalog.clock_timestamp()
    where (user_id,id) = (credential.user_id,credential.id);
  return pg_catalog.jsonb_build_object('id',p_id);
end
$$;
revoke all on function lemma_life.submit_capture(text,uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function lemma_life.submit_capture(text,uuid,text,text,text) to service_role;
create function public.life_submit_capture(p_hash text,p_id uuid,p_kind text,p_content text,p_filename text default null)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.submit_capture(p_hash,p_id,p_kind,p_content,p_filename)
$$;
revoke all on function public.life_submit_capture(text,uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.life_submit_capture(text,uuid,text,text,text) to service_role;

create function lemma_life.capture_file(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select pg_catalog.encode(file_bytes,'base64') from lemma_life.capture_files
    where (user_id,proposal_id) = (lemma_life.first_party_owner(),p_id)
$$;
revoke all on function lemma_life.capture_file(uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.capture_file(uuid) to authenticated;
create function public.life_capture_file(p_id uuid)
returns text language sql stable set search_path = '' as $$
  select lemma_life.capture_file(p_id)
$$;
revoke all on function public.life_capture_file(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_capture_file(uuid) to authenticated;

create function lemma_life.discard_capture(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text || ':capture-inbox',0));
  delete from public.life_proposals where (user_id,id,kind) = (owner_id,p_id,'capture');
  return found;
end
$$;
revoke all on function lemma_life.discard_capture(uuid) from public, anon, authenticated, service_role;
grant execute on function lemma_life.discard_capture(uuid) to authenticated;
create function public.life_discard_capture(p_id uuid)
returns boolean language sql set search_path = '' as $$
  select lemma_life.discard_capture(p_id)
$$;
revoke all on function public.life_discard_capture(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_discard_capture(uuid) to authenticated;
