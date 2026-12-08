-- OS-L46: owner-sent browser captures, single-use handoffs and view receipts.
set search_path = lemma_life, pg_catalog;

-- A signed handoff can originate on a phone without a Core browser session.
-- Bind that local session to its enrolled device and current Stop generation.
create table cobrowse_upload_sessions (
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  device_id uuid not null,
  device_key_id uuid not null,
  generation bigint not null,
  last_sent_at timestamptz not null default clock_timestamp(),
  primary key (owner_id,session_id),
  foreign key (owner_id,device_id,device_key_id)
    references public.life_device_keys(user_id,app_device_id,id) on delete cascade
);
create index cobrowse_upload_sessions_device on cobrowse_upload_sessions(owner_id,device_id,device_key_id);

create table cobrowse_owner_secrets (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  secret bytea not null default sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()))
);
create table cobrowse_turn_limits (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  attempts timestamptz[] not null check (cardinality(attempts) between 1 and 5)
);
create table cobrowse_cleanup_secret (
  singleton boolean primary key default true check (singleton),
  secret text not null default encode(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())),'hex')
);
insert into cobrowse_cleanup_secret default values;
create table cobrowse_capture_access (
  user_id uuid not null,
  request_key uuid not null,
  capture_id uuid not null,
  auth_session_id uuid not null,
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references public.life_grant_uses(user_id,request_key) on delete cascade
);
create table cobrowse_access_requests (
  user_id uuid not null,
  request_id uuid not null,
  auth_session_id uuid not null,
  primary key (user_id,request_id),
  foreign key (user_id,request_id) references public.life_access_requests(user_id,id) on delete cascade
);

revoke all on table cobrowse_upload_sessions,cobrowse_owner_secrets,cobrowse_turn_limits,cobrowse_cleanup_secret,
  cobrowse_capture_access,cobrowse_access_requests
  from public,anon,authenticated,service_role;
reset search_path;

create table public.life_owner_captures (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  kind text not null check (kind in ('selection','element','image','video_moment','area','page','file')),
  url text not null check (char_length(url) <= 4096 and (url ~ '^https://[^/?#@[:space:]]+' or (url = '' and kind = 'file'))),
  title text not null check (char_length(title) <= 300),
  text text check (char_length(text) <= 8000),
  outline text check (octet_length(outline) <= 16 * 1024),
  meta jsonb not null check (jsonb_typeof(meta) = 'object' and octet_length(meta::text) <= 8 * 1024),
  image_path text check (image_path = owner_id::text || '/' || id::text),
  pinned boolean not null default false,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  attachment_version bigint check (attachment_version > 0),
  upload_sha256 bytea not null check (octet_length(upload_sha256) = 32),
  foreign key (owner_id,session_id) references lemma_life.cobrowse_upload_sessions(owner_id,session_id) on delete cascade,
  check (isfinite(created_at) and expires_at = created_at + interval '24 hours'),
  check ((image_path is null) = (not (meta ? 'image')))
);
create unique index life_owner_captures_owner_created on public.life_owner_captures(owner_id,created_at);
create index life_owner_captures_owner_session on public.life_owner_captures(owner_id,session_id);
create index life_owner_captures_expiry on public.life_owner_captures(expires_at) where not pinned;
create unique index life_owner_captures_storage on public.life_owner_captures(image_path) where image_path is not null;
alter table public.life_owner_captures enable row level security;
revoke insert, update, delete, truncate on table public.life_owner_captures from anon, authenticated;
revoke all on table public.life_owner_captures from public,anon,authenticated,service_role;
grant select (id,owner_id,session_id,kind,url,title,text,outline,meta,image_path,pinned,created_at,expires_at)
  on table public.life_owner_captures to authenticated;
create policy life_owner_captures_owner_read on public.life_owner_captures for select to authenticated
  using (owner_id = (select lemma_life.first_party_owner()) and (pinned or expires_at > statement_timestamp()));

create table public.browser_handoff_turns (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  code_hash bytea not null check (octet_length(code_hash) = 32),
  question text not null check (char_length(question) between 1 and 2000 and btrim(question) <> ''),
  capture_ids uuid[] not null check (cardinality(capture_ids) <= 12 and array_position(capture_ids,null) is null),
  url text not null check (char_length(url) <= 4096 and (url = '' or url ~ '^https://[^/?#@[:space:]]+')),
  title text not null check (char_length(title) <= 300),
  state text not null default 'open' check (state in ('open','claimed','answered','expired')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  claimed_at timestamptz,
  answered_at timestamptz,
  claimed_client_id uuid,
  claimed_auth_session uuid,
  claimed_grant_id uuid,
  claimed_scope text check (claimed_scope in ('life.browser','life.watch')),
  upload_sha256 bytea not null check (octet_length(upload_sha256) = 32),
  unique (owner_id,code_hash),
  foreign key (owner_id,session_id) references lemma_life.cobrowse_upload_sessions(owner_id,session_id) on delete cascade,
  check (isfinite(created_at) and expires_at = created_at + interval '15 minutes'),
  check ((state in ('claimed','answered')) = (claimed_at is not null)),
  check ((state = 'answered') = (answered_at is not null)),
  check ((claimed_at is null) = (claimed_client_id is null) and (claimed_at is null) = (claimed_auth_session is null)
    and (claimed_at is null) = (claimed_grant_id is null) and (claimed_at is null) = (claimed_scope is null)),
  check (claimed_at is null or claimed_at >= created_at and claimed_at < expires_at),
  check (answered_at is null or isfinite(answered_at) and answered_at >= claimed_at)
);
create index browser_handoff_turns_session on public.browser_handoff_turns(owner_id,session_id);
create index browser_handoff_turns_claim on public.browser_handoff_turns(owner_id,claimed_client_id,claimed_auth_session,expires_at)
  where claimed_at is not null;
create index browser_handoff_turns_expiry on public.browser_handoff_turns(expires_at);
alter table public.browser_handoff_turns enable row level security;
revoke insert, update, delete, truncate on table public.browser_handoff_turns from anon, authenticated;
revoke all on table public.browser_handoff_turns from public,anon,authenticated,service_role;
grant select (id,owner_id,session_id,question,capture_ids,url,title,state,created_at,expires_at,claimed_at,answered_at)
  on table public.browser_handoff_turns to authenticated;
create policy browser_handoff_turns_owner_read on public.browser_handoff_turns for select to authenticated
  using (owner_id = (select lemma_life.first_party_owner()));

-- The existing v1 rule and step CHECK constraints are independent of this ledger.
-- B36 owns the phone's rule enforcement and decision writes.
create table public.life_media_save_rules (
  owner_id uuid not null references auth.users(id) on delete cascade,
  origin text not null check (char_length(origin) <= 300 and origin ~ '^https://[^/?#@[:space:]]+$'),
  action_class text not null default 'media.save' check (action_class = 'media.save'),
  decision text not null default 'blocked' check (decision in ('blocked','ask-every-time','allow')),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id,origin)
);
alter table public.life_media_save_rules enable row level security;
revoke insert, update, delete, truncate on table public.life_media_save_rules from anon, authenticated;
revoke all on table public.life_media_save_rules from public,anon,authenticated,service_role;
grant select on table public.life_media_save_rules to authenticated;
create policy life_media_save_rules_owner_read on public.life_media_save_rules for select to authenticated
  using (owner_id = (select lemma_life.first_party_owner()));

do $storage$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
      values ('owner-captures','owner-captures',false,1048576,array['image/jpeg','image/png']);
  end if;
end
$storage$;

create function lemma_life.cobrowse_provenance(p_source text,p_tool text,p_summary text)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool',p_tool,true);
    perform set_config('lemma.summary',p_summary,true);
  end if;
  return jsonb_build_object('source',coalesce(nullif(current_setting('lemma.source',true),''),p_source),
    'tool',coalesce(nullif(current_setting('lemma.tool',true),''),p_tool),
    'summary',coalesce(nullif(current_setting('lemma.summary',true),''),p_summary));
end
$$;
revoke all on function lemma_life.cobrowse_provenance(text,text,text) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_upload_context(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid)
returns table(device_key_id uuid,key_id text,public_key text,generation bigint,attachment_version bigint)
language plpgsql set search_path = '' as $$
declare
  generation_at_send bigint;
  attachment_at_send bigint;
  enrolled public.life_device_keys;
  browser public.life_browser_sessions;
begin
  if p_session is null then return; end if;
  select p.generation into generation_at_send from public.life_policy p
    where p.user_id = p_owner and p.enabled for update;
  if not found or exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then return; end if;
  perform 1 from auth.sessions s where (s.user_id,s.id) = (p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after > clock_timestamp()) for share;
  if not found then return; end if;
  select k.* into enrolled from public.life_device_keys k
    join public.app_devices d on (d.user_id,d.id) = (k.user_id,k.app_device_id)
    where (k.user_id,k.app_device_id,k.purpose,d.platform) = (p_owner,p_device,'device','android')
      and k.revoked_at is null for share of k;
  if not found then return; end if;
  select s.* into browser from public.life_browser_sessions s
    where (s.user_id,s.id) = (p_owner,p_session) for share;
  if found and ((browser.device_id,browser.device_key_id,browser.generation) is distinct from (p_device,enrolled.id,generation_at_send)
    or browser.mode not in ('watch','drive') or browser.state not in ('active','waiting_for_chat')
    or browser.ended_at is not null or browser.expires_at <= clock_timestamp()) then return; end if;
  if exists (select 1 from lemma_life.cobrowse_upload_sessions s where (s.owner_id,s.session_id) = (p_owner,p_session)
    and (s.device_id,s.device_key_id,s.generation) is distinct from (p_device,enrolled.id,generation_at_send)) then return; end if;
  if browser.state = 'active' then
    select b.attachment_version into attachment_at_send from lemma_life.browser_bindings b
      join lemma_life.browser_attachment_versions v on (v.user_id,v.session_id,v.version) = (b.user_id,b.session_id,b.attachment_version)
      where (b.user_id,b.session_id,b.client_id) = (p_owner,p_session,browser.client_id);
  end if;
  return query select enrolled.id,enrolled.key_id,encode(enrolled.public_key,'hex'),generation_at_send,attachment_at_send;
end
$$;
revoke all on function lemma_life.cobrowse_upload_context(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The phone freezes this scope when preparing an explicit Send. Each retry
-- uses the same signed generation and attachment version as the original Send.
create function public.life_cobrowse_send_context(p_session uuid,p_device uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  auth_session uuid;
begin
  if owner_id is null then return null; end if;
  auth_session := (current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid;
  return (select jsonb_build_object('generation',d.generation,'attachment_version',d.attachment_version)
    from lemma_life.cobrowse_upload_context(owner_id,auth_session,p_session,p_device) d);
end
$$;
revoke all on function public.life_cobrowse_send_context(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_send_context(uuid,uuid) to authenticated;

create function public.life_cobrowse_upload_authority(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('publicKey',d.public_key,'keyId',d.key_id)
  from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
  where current_setting('role',true) = 'service_role' and d.generation = p_generation
    and d.attachment_version is not distinct from p_attachment_version
$$;
revoke all on function public.life_cobrowse_upload_authority(uuid,uuid,uuid,uuid,bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_upload_authority(uuid,uuid,uuid,uuid,bigint,bigint) to service_role;

create function lemma_life.cobrowse_bind_upload(p_owner uuid,p_session uuid,p_device uuid,p_device_key uuid)
returns void language sql set search_path = '' as $$
  insert into lemma_life.cobrowse_upload_sessions(owner_id,session_id,device_id,device_key_id,generation)
    select p_owner,p_session,p_device,p_device_key,p.generation from public.life_policy p where p.user_id = p_owner
    on conflict (owner_id,session_id) do update set last_sent_at = clock_timestamp()
$$;
revoke all on function lemma_life.cobrowse_bind_upload(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_wire_time(p_at timestamptz)
returns text language sql stable strict set search_path = '' as $$
  select to_char(p_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;
revoke all on function lemma_life.cobrowse_wire_time(timestamptz) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_time(p_value text)
returns timestamptz language sql stable strict set search_path = '' as $$
  select case when p_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6}0*)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    and pg_input_is_valid(p_value,'timestamp with time zone') then p_value::timestamptz end
$$;
revoke all on function lemma_life.cobrowse_time(text) from public,anon,authenticated,service_role;

-- The Edge verifier authenticates the exact Android-signed bytes. Recheck the
-- device and auth session under the Stop lock before recording their projection.
create function public.life_cobrowse_record_capture(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_payload jsonb,p_result_sha256 bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  device record;
  capture public.life_owner_captures;
  capture_id uuid;
  image_path text;
  meta jsonb;
  upload_at timestamptz;
  accepted_at timestamptz;
begin
  perform lemma_life.cobrowse_provenance('phone','capture','Send browser capture');
  if current_setting('role',true) is distinct from 'service_role' then return false; end if;
  select d.* into device from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where d.generation = p_generation and d.attachment_version is not distinct from p_attachment_version;
  if not found or p_key is distinct from device.key_id or octet_length(p_result_sha256) is distinct from 32
    or jsonb_typeof(p_payload) is distinct from 'object' or p_payload->'private' is distinct from 'false'::jsonb
    or p_payload->>'session_id' is distinct from p_session::text
    or pg_input_is_valid(p_payload->>'capture_id','uuid') is not true then return false; end if;
  capture_id := (p_payload->>'capture_id')::uuid;
  select c.* into capture from public.life_owner_captures c where c.id = capture_id;
  if found then return (capture.owner_id,capture.session_id,capture.upload_sha256) is not distinct from (p_owner,p_session,p_result_sha256)
    and (capture.pinned or capture.expires_at > clock_timestamp()); end if;

  upload_at := clock_timestamp();
  if (lemma_life.cobrowse_time(p_payload->>'created_at') between upload_at - interval '5 minutes' and upload_at + interval '1 minute') is not true
    or (p_payload->>'kind' in ('selection','element','image','video_moment','area','page','file')) is not true
    or (char_length(p_payload->>'tab_ref') between 1 and 256) is not true
    or jsonb_typeof(p_payload->'url') is distinct from 'string' or jsonb_typeof(p_payload->'title') is distinct from 'string'
    or p_payload - array['capture_id','session_id','tab_ref','kind','url','title','created_at','expires_at',
      'text','outline','element_ids','image','video','strokes','private'] <> '{}'::jsonb then return false; end if;
  meta := p_payload - array['capture_id','session_id','kind','url','title','created_at','expires_at','text','outline','private'];
  if p_payload ? 'image' then
    image_path := p_owner::text || '/' || capture_id::text;
    if p_payload#>>'{image,blob}' is distinct from image_path or to_regclass('storage.objects') is null then return false; end if;
    -- Expiry cleanup joins only this exact prefix. Older uncommitted objects
    -- may already have been selected for orphan cleanup.
    perform pg_advisory_xact_lock(hashtextextended('lemma:owner-capture:' || image_path,0));
    if not exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('owner-captures',image_path)
      and o.created_at > clock_timestamp() - interval '1 hour'
      and o.metadata->>'size' = p_payload#>>'{image,bytes}' and o.metadata->>'mimetype' = p_payload#>>'{image,mime}') then return false; end if;
    meta := jsonb_set(meta,'{image}',(meta->'image') - 'blob');
  end if;
  perform lemma_life.cobrowse_bind_upload(p_owner,p_session,p_device,device.device_key_id);
  select greatest(clock_timestamp(),max(c.created_at) + interval '1 microsecond') into accepted_at
    from public.life_owner_captures c where c.owner_id = p_owner;
  insert into public.life_owner_captures(id,owner_id,session_id,kind,url,title,text,outline,meta,image_path,
    created_at,expires_at,attachment_version,upload_sha256)
    values (capture_id,p_owner,p_session,p_payload->>'kind',p_payload->>'url',p_payload->>'title',p_payload->>'text',
      p_payload->>'outline',meta,image_path,accepted_at,accepted_at+interval '24 hours',p_attachment_version,p_result_sha256)
    on conflict (id) do nothing;
  return found;
exception when check_violation then return false;
end
$$;
revoke all on function public.life_cobrowse_record_capture(uuid,uuid,uuid,uuid,bigint,bigint,text,jsonb,bytea) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_record_capture(uuid,uuid,uuid,uuid,bigint,bigint,text,jsonb,bytea) to service_role;

create function lemma_life.cobrowse_turn_wire(t public.browser_handoff_turns,p_code text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code',p_code,'question',t.question,'capture_ids',t.capture_ids,
    'url',t.url,'title',t.title,'state',t.state,'expires_at',lemma_life.cobrowse_wire_time(t.expires_at))
$$;
revoke all on function lemma_life.cobrowse_turn_wire(public.browser_handoff_turns,text) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_turn_code(p_secret bytea,p_turn uuid)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  -- HMAC binds a retry to the same code without retaining plaintext in the turn table.
  digest bytea := extensions.hmac(uuid_send(p_turn),p_secret,'sha256');
  code text := '';
begin
  for n in 0..5 loop
    if n = 3 then code := code || '-'; end if;
    code := code || substr(alphabet,(get_byte(digest,n) & 31)+1,1);
  end loop;
  return code;
end
$$;
revoke all on function lemma_life.cobrowse_turn_code(bytea,uuid) from public,anon,authenticated,service_role;

create function public.life_cobrowse_create_turn(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_payload jsonb,p_result_sha256 bytea)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  device record;
  handoff public.browser_handoff_turns;
  turn_id uuid;
  capture_ids uuid[];
  turn_code text;
  opened_at timestamptz;
begin
  perform lemma_life.cobrowse_provenance('phone','handoff_turn','Send browser question');
  if current_setting('role',true) is distinct from 'service_role' then return null; end if;
  select d.* into device from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where d.generation = p_generation and d.attachment_version is not distinct from p_attachment_version;
  if not found or p_key is distinct from device.key_id or octet_length(p_result_sha256) is distinct from 32
    or jsonb_typeof(p_payload) is distinct from 'object' or pg_input_is_valid(p_payload->>'turn_id','uuid') is not true
    or p_payload - array['turn_id','sent_at','question','capture_ids','url','title'] <> '{}'::jsonb then return null; end if;
  turn_id := (p_payload->>'turn_id')::uuid;
  select t.* into handoff from public.browser_handoff_turns t where t.id = turn_id;
  if found then
    if (handoff.owner_id,handoff.session_id,handoff.upload_sha256) is distinct from (p_owner,p_session,p_result_sha256)
      or handoff.state <> 'open' or handoff.expires_at <= clock_timestamp() then return null; end if;
    select lemma_life.cobrowse_turn_code(s.secret,turn_id) into turn_code from lemma_life.cobrowse_owner_secrets s where s.owner_id = p_owner;
    return lemma_life.cobrowse_turn_wire(handoff,turn_code);
  end if;
  opened_at := clock_timestamp();
  if (lemma_life.cobrowse_time(p_payload->>'sent_at') between opened_at - interval '5 minutes' and opened_at + interval '1 minute') is not true
    or jsonb_typeof(p_payload->'capture_ids') is distinct from 'array'
    or jsonb_typeof(p_payload->'question') is distinct from 'string'
    or jsonb_typeof(p_payload->'title') is distinct from 'string' or jsonb_typeof(p_payload->'url') is distinct from 'string'
    then return null; end if;
  if jsonb_array_length(p_payload->'capture_ids') > 12 or exists (select 1 from jsonb_array_elements_text(p_payload->'capture_ids') x(id)
    where pg_input_is_valid(x.id,'uuid') is not true) then return null; end if;
  capture_ids := array(select x.id::uuid from jsonb_array_elements_text(p_payload->'capture_ids') with ordinality x(id,n) order by x.n);
  if (select count(*) from public.life_owner_captures c where (c.owner_id,c.session_id) = (p_owner,p_session)
    and c.id = any(capture_ids) and (c.pinned or c.expires_at > opened_at)) <> cardinality(capture_ids) then return null; end if;
  perform lemma_life.cobrowse_bind_upload(p_owner,p_session,p_device,device.device_key_id);
  insert into lemma_life.cobrowse_owner_secrets(owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select lemma_life.cobrowse_turn_code(s.secret,turn_id) into strict turn_code
    from lemma_life.cobrowse_owner_secrets s where s.owner_id = p_owner;
  insert into public.browser_handoff_turns(id,owner_id,session_id,code_hash,question,capture_ids,url,title,created_at,expires_at,upload_sha256)
    values (turn_id,p_owner,p_session,sha256(convert_to(turn_code,'UTF8')),p_payload->>'question',capture_ids,p_payload->>'url',
      p_payload->>'title',opened_at,opened_at+interval '15 minutes',p_result_sha256)
    on conflict do nothing returning * into handoff;
  if not found then return null; end if;
  return lemma_life.cobrowse_turn_wire(handoff,turn_code);
exception when check_violation then return null;
end
$$;
revoke all on function public.life_cobrowse_create_turn(uuid,uuid,uuid,uuid,bigint,bigint,text,jsonb,bytea) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_create_turn(uuid,uuid,uuid,uuid,bigint,bigint,text,jsonb,bytea) to service_role;

create function public.life_cobrowse_request_access(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  known_pending uuid[];
  reply jsonb;
  request_id uuid;
begin
  perform lemma_life.cobrowse_provenance('mcp','access','Request a browser attachment');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if p_args->>'kind' in ('watch','drive') then
    -- The existing dedupe is client-wide. Only its creating call may record
    -- the OAuth session, including when another session repeats the request.
    perform 1 from public.life_policy p where p.user_id = p_owner for update;
    known_pending := array(select r.id from public.life_access_requests r where r.user_id = p_owner and r.decision = 'pending');
  end if;
  reply := public.life_mcp_request_access(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_args);
  if known_pending is not null and reply#>>'{value,status}' = 'pending' then
    request_id := (reply#>>'{value,requestId}')::uuid;
    if request_id <> all(known_pending) then
      insert into lemma_life.cobrowse_access_requests(user_id,request_id,auth_session_id) values (p_owner,request_id,p_auth_session);
    end if;
  end if;
  return reply;
end
$$;
revoke all on function public.life_cobrowse_request_access(uuid,uuid,uuid,bigint,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_request_access(uuid,uuid,uuid,bigint,uuid,jsonb) to service_role;

create index cobrowse_browser_attach_provenance on lemma_life.browser_calls(user_id,session_id,client_id,attachment_version)
  where operation = 'attach' and released_at is not null;

create function lemma_life.cobrowse_attached_binding(p_owner uuid,p_client uuid,p_oauth_client uuid,p_auth_session uuid,
  p_session uuid,p_allow_paused boolean default false)
returns lemma_life.browser_bindings language plpgsql set search_path = '' as $$
declare
  binding lemma_life.browser_bindings;
  attaching_session uuid;
begin
  binding := lemma_life.site_access_binding(p_owner,p_client,p_oauth_client,p_auth_session,p_session,p_allow_paused);
  if binding.session_id is null then return null; end if;
  select b.calling_session into attaching_session from lemma_life.browser_calls b
    join lemma_life.mcp_call_details a using (user_id,request_key)
    where (b.user_id,b.session_id,b.client_id,b.scope,b.grant_id,b.attachment_version) =
      (p_owner,p_session,p_client,binding.scope,binding.grant_id,binding.attachment_version)
      and b.operation = 'attach' and b.released_at is not null and (a.tool,a.operation,a.outcome) = ('browser_read','attach','done')
    order by b.released_at desc,b.request_key limit 1;
  if found then
    if attaching_session = p_auth_session then return binding; end if;
    return null;
  end if;
  -- A phone-approved chat start creates its binding from a unique request
  -- grant. A later successful code attach takes precedence at its new version.
  if exists (
    select 1 from public.life_grants g
    join lemma_life.cobrowse_access_requests r on (r.user_id,r.request_id) = (g.user_id,g.request_id)
    join lemma_life.mcp_approval_devices a on (a.user_id,a.request_id) = (g.user_id,g.request_id)
    join public.life_browser_sessions s on (s.user_id,s.device_id,s.device_key_id,s.generation) =
      (a.user_id,a.device_id,a.device_key_id,g.generation)
    where (g.user_id,g.id,g.client_id,g.scope) = (p_owner,binding.grant_id,p_client,binding.scope)
      and s.id = p_session and r.auth_session_id = p_auth_session
  ) then return binding; end if;
  return null;
end
$$;
revoke all on function lemma_life.cobrowse_attached_binding(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_upload_is_current(p_owner uuid,p_session uuid)
returns boolean language sql set search_path = '' as $$
  select exists (
    select 1 from lemma_life.cobrowse_upload_sessions s
    join public.life_policy p on (p.user_id,p.generation) = (s.owner_id,s.generation) and p.enabled
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.id) = (s.owner_id,s.device_id,s.device_key_id)
    where (s.owner_id,s.session_id) = (p_owner,p_session) and k.revoked_at is null for share of k
  )
$$;
revoke all on function lemma_life.cobrowse_upload_is_current(uuid,uuid) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_capture_grant(c public.life_owner_captures,a public.life_clients,p_auth_session uuid)
returns table(scope text,grant_id uuid) language plpgsql set search_path = '' as $$
declare
  binding lemma_life.browser_bindings;
begin
  if c.owner_id is distinct from a.user_id or not lemma_life.cobrowse_upload_is_current(c.owner_id,c.session_id) then return; end if;
  if c.attachment_version is not null then
    binding := lemma_life.cobrowse_attached_binding(a.user_id,a.id,a.oauth_client_id,p_auth_session,c.session_id);
    if binding.attachment_version = c.attachment_version then
      return query select binding.scope,binding.grant_id;
      return;
    end if;
  end if;
  return query select t.claimed_scope,t.claimed_grant_id from public.browser_handoff_turns t
    where (t.owner_id,t.claimed_client_id,t.claimed_auth_session) = (a.user_id,a.id,p_auth_session)
      and t.expires_at > clock_timestamp() and t.session_id = c.session_id and t.capture_ids @> array[c.id]
      and lemma_life.grant_allows(a.user_id,a.id,t.claimed_grant_id,t.claimed_scope,a.oauth_client_id,p_auth_session)
    order by t.claimed_at desc,t.id limit 1;
end
$$;
revoke all on function lemma_life.cobrowse_capture_grant(public.life_owner_captures,public.life_clients,uuid)
  from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_capture_wire(c public.life_owner_captures,p_include_image boolean)
returns jsonb language sql stable set search_path = '' as $$
  select (c.meta - 'image') || jsonb_strip_nulls(jsonb_build_object('capture_id',c.id,'session_id',c.session_id,
    'kind',c.kind,'url',c.url,'title',c.title,'text',c.text,'outline',c.outline,'private',false,
    'created_at',lemma_life.cobrowse_wire_time(c.created_at),'expires_at',lemma_life.cobrowse_wire_time(c.expires_at)))
    || case when p_include_image and c.image_path is not null then
      jsonb_build_object('image',(c.meta->'image') || jsonb_build_object('blob',c.image_path)) else '{}'::jsonb end
$$;
revoke all on function lemma_life.cobrowse_capture_wire(public.life_owner_captures,boolean) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_list_grant(a public.life_clients,p_auth_session uuid)
returns table(scope text,grant_id uuid) language sql set search_path = '' as $$
  select context.scope,context.grant_id from (
    select active.scope,active.grant_id
    from lemma_life.browser_bindings b cross join lateral
      lemma_life.cobrowse_attached_binding(a.user_id,a.id,a.oauth_client_id,p_auth_session,b.session_id) active
    where (b.user_id,b.client_id) = (a.user_id,a.id) and active.grant_id is not null
    union all
    select t.claimed_scope,t.claimed_grant_id from public.browser_handoff_turns t
    where (t.owner_id,t.claimed_client_id,t.claimed_auth_session) = (a.user_id,a.id,p_auth_session)
      and t.expires_at > clock_timestamp() and lemma_life.cobrowse_upload_is_current(a.user_id,t.session_id)
      and lemma_life.grant_allows(a.user_id,a.id,t.claimed_grant_id,t.claimed_scope,a.oauth_client_id,p_auth_session)
  ) context order by context.scope,context.grant_id limit 1
$$;
revoke all on function lemma_life.cobrowse_list_grant(public.life_clients,uuid) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_take_turn_attempt(p_owner uuid,p_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare
  recent timestamptz[];
begin
  -- Calls already hold the owner policy lock. Keep a rolling, owner-wide window
  -- even when multiple connector clients or OAuth sessions can use the grant.
  select array(select attempt from unnest(l.attempts) attempt where attempt > p_at - interval '15 minutes')
    into recent from lemma_life.cobrowse_turn_limits l where l.owner_id = p_owner;
  if cardinality(recent) >= 5 then return false; end if;
  insert into lemma_life.cobrowse_turn_limits(owner_id,attempts) values (p_owner,array_append(recent,p_at))
    on conflict (owner_id) do update set attempts = excluded.attempts;
  return true;
end
$$;
revoke all on function lemma_life.cobrowse_take_turn_attempt(uuid,timestamptz) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_receipt(a public.life_clients,p_request uuid,p_scope text,p_grant uuid,
  p_tool text,p_op text,p_outcome text,p_session uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform lemma_life.mcp_receipt(a,p_request,coalesce(p_scope,'life.browser'),p_grant,p_tool,p_op,p_outcome);
  if p_session is not null then
    update lemma_life.mcp_call_details d set session_id = p_session where (d.user_id,d.request_key) = (a.user_id,p_request);
  end if;
end
$$;
revoke all on function lemma_life.cobrowse_receipt(public.life_clients,uuid,text,uuid,text,text,text,uuid)
  from public,anon,authenticated,service_role;

create function public.life_cobrowse_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  capture public.life_owner_captures;
  handoff public.browser_handoff_turns;
  original_use public.life_grant_uses;
  session_id uuid;
  scope_name text := 'life.browser';
  checked_grant uuid;
  code_digest bytea;
  at_time timestamptz;
  since_at timestamptz;
  last_at timestamptz;
  has_more boolean;
  projected jsonb;
  outcome text;
begin
  perform lemma_life.cobrowse_provenance('mcp','browser_read','Read owner-sent browser data');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_op in ('capture','captures','turn')) is not true or p_request_key is null then
    raise exception 'Invalid co-browsing operation' using errcode = '22023';
  end if;
  perform 1 from public.life_policy p where p.user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'; end if;
  select u.* into original_use from public.life_grant_uses u where (u.user_id,u.request_key) = (p_owner,p_request_key);
  if found and (p_op <> 'capture' or original_use.client_id <> actor.id or not exists (
    select 1 from lemma_life.cobrowse_capture_access ca where (ca.user_id,ca.request_key,ca.auth_session_id,ca.capture_id::text)
      = (p_owner,p_request_key,p_auth_session,lower(p_args->>'capture_id'))
  )) then return '{"code":"refused"}'; end if;
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    if checked_grant is null then
      scope_name := 'life.watch';
      checked_grant := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
    end if;
  end if;
  at_time := clock_timestamp();

  if checked_grant is null then outcome := 'denied';
  elsif jsonb_typeof(p_args) is distinct from 'object' then outcome := 'refused';
  elsif p_op = 'turn' then
    if not lemma_life.cobrowse_take_turn_attempt(p_owner,at_time) then outcome := 'rate_limited';
    elsif p_args - 'code' <> '{}'::jsonb or (p_args->>'code' ~ '^[A-Z0-9]{3}-[A-Z0-9]{3}$') is not true then outcome := 'refused';
    else
      code_digest := sha256(convert_to(p_args->>'code','UTF8'));
      update public.browser_handoff_turns t
        set state = 'claimed',claimed_at = at_time,claimed_client_id = actor.id,claimed_auth_session = p_auth_session,
          claimed_grant_id = checked_grant,claimed_scope = scope_name
        where (t.owner_id,t.code_hash,t.state) = (p_owner,code_digest,'open') and t.expires_at > at_time
          and lemma_life.cobrowse_upload_is_current(p_owner,t.session_id)
        returning * into handoff;
      if found then
        session_id := handoff.session_id;
        projected := jsonb_build_object('turn',lemma_life.cobrowse_turn_wire(handoff,p_args->>'code'));
      elsif exists (select 1 from public.browser_handoff_turns t where (t.owner_id,t.code_hash) = (p_owner,code_digest)
        and t.expires_at <= at_time and t.claimed_at is null) then outcome := 'expired';
      else outcome := 'refused'; end if;
    end if;
  elsif p_op = 'capture' then
    if p_args - 'capture_id' <> '{}'::jsonb or pg_input_is_valid(p_args->>'capture_id','uuid') is not true then outcome := 'refused';
    else
      select c.* into capture from public.life_owner_captures c where (c.owner_id,c.id) = (p_owner,(p_args->>'capture_id')::uuid)
        and (c.pinned or c.expires_at > at_time);
      if found then
        select g.scope,g.grant_id into scope_name,checked_grant from lemma_life.cobrowse_capture_grant(capture,actor,p_auth_session) g;
      else checked_grant := null; end if;
      if checked_grant is null then outcome := 'refused';
      else
        session_id := capture.session_id;
        projected := jsonb_build_object('capture',lemma_life.cobrowse_capture_wire(capture,true));
      end if;
    end if;
  else
    since_at := lemma_life.cobrowse_time(p_args->>'since');
    if p_args - 'since' <> '{}'::jsonb or (p_args ? 'since' and since_at is null) then outcome := 'refused';
    else
      select g.scope,g.grant_id into scope_name,checked_grant from lemma_life.cobrowse_list_grant(actor,p_auth_session) g;
      if checked_grant is null then outcome := 'denied'; end if;
    end if;
    if outcome is null then
      select coalesce(jsonb_agg(s.wire order by s.created_at) filter (where i <= 50),'[]'::jsonb),
        max(s.created_at) filter (where i <= 50),count(*) > 50 into projected,last_at,has_more
      from (
        select c.created_at,lemma_life.cobrowse_capture_wire(c,false) as wire,row_number() over (order by c.created_at) as i
        from public.life_owner_captures c cross join lateral lemma_life.cobrowse_capture_grant(c,actor,p_auth_session) g
        where c.owner_id = p_owner and (c.pinned or c.expires_at > at_time) and c.created_at > coalesce(since_at,'-infinity')
        order by c.created_at limit 51
      ) s;
      projected := jsonb_strip_nulls(jsonb_build_object('captures',projected,
        'since',lemma_life.cobrowse_wire_time(coalesce(last_at,since_at)),'has_more',has_more));
    end if;
  end if;
  -- Edge can recheck while releasing a downloaded image. The original receipt
  -- binds the recheck to the same capture, OAuth session, client and live grant.
  if original_use.request_key is not null then
    if checked_grant is distinct from original_use.grant_id then return '{"code":"denied"}'; end if;
  else
    perform lemma_life.cobrowse_receipt(actor,p_request_key,scope_name,checked_grant,'browser_read',p_op,coalesce(outcome,'done'),session_id);
    if p_op = 'capture' and outcome is null then
      insert into lemma_life.cobrowse_capture_access(user_id,request_key,capture_id,auth_session_id)
        values (p_owner,p_request_key,capture.id,p_auth_session);
    end if;
  end if;
  if outcome is not null then
    return jsonb_build_object('code',case when outcome = 'rate_limited' then 'budget_exceeded' else outcome end);
  end if;
  return jsonb_build_object('value',projected || '{"untrusted":true}'::jsonb);
end
$$;
revoke all on function public.life_cobrowse_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

create function lemma_life.purge_cobrowse_rows(p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  -- An image-bearing row is purged after the Storage API has removed its blob.
  if to_regclass('storage.objects') is not null then
    delete from public.life_owner_captures c where not c.pinned and c.expires_at <= p_now
      and (c.image_path is null or not exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('owner-captures',c.image_path)));
  else
    delete from public.life_owner_captures c where not c.pinned and c.expires_at <= p_now and c.image_path is null;
  end if;
  update public.browser_handoff_turns t set state = 'expired' where t.state = 'open' and t.expires_at <= p_now;
  delete from public.browser_handoff_turns t where t.expires_at <= p_now - interval '30 days';
  delete from lemma_life.cobrowse_turn_limits l where l.attempts[cardinality(l.attempts)] <= p_now - interval '15 minutes';
  delete from lemma_life.cobrowse_upload_sessions s where s.last_sent_at <= p_now - interval '30 days'
    and not exists (select 1 from public.life_owner_captures c where (c.owner_id,c.session_id) = (s.owner_id,s.session_id))
    and not exists (select 1 from public.browser_handoff_turns t where (t.owner_id,t.session_id) = (s.owner_id,s.session_id));
  update lemma_life.cobrowse_call_steps v set args = null where v.args is not null and not exists (
    select 1 from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    where (b.user_id,b.request_key) = (v.user_id,v.request_key) and c.status in ('queued','claimed') and c.expires_at > p_now);
end
$$;
revoke all on function lemma_life.purge_cobrowse_rows(timestamptz) from public,anon,authenticated,service_role;

create function public.life_cobrowse_cleanup(p_secret text,p_finish boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
  paths jsonb := '[]'::jsonb;
  candidate text;
begin
  if current_setting('role',true) is distinct from 'service_role' or not exists (
    select 1 from lemma_life.cobrowse_cleanup_secret k where k.secret = p_secret
  ) then return null; end if;
  perform lemma_life.purge_cobrowse_rows(now_at);
  if p_finish is true or to_regclass('storage.objects') is null then return jsonb_build_object('paths',paths); end if;
  for candidate in select o.name from storage.objects o left join public.life_owner_captures c on c.image_path = o.name
    where o.bucket_id = 'owner-captures'
      and o.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and ((not c.pinned and c.expires_at <= now_at) or (c.id is null and o.created_at <= now_at - interval '1 hour'))
    order by o.created_at,o.name limit 100
  loop
    -- Pair this with the writer's path lock and recheck after acquiring it.
    -- A known old orphan cannot be attached to new metadata by a late retry.
    if pg_try_advisory_xact_lock(hashtextextended('lemma:owner-capture:' || candidate,0))
      and not exists (select 1 from public.life_owner_captures c where c.image_path = candidate
        and (c.pinned or c.expires_at > now_at)) then
      paths := paths || to_jsonb(candidate);
    end if;
  end loop;
  return jsonb_build_object('paths',paths);
end
$$;
revoke all on function public.life_cobrowse_cleanup(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_cleanup(text,boolean) to service_role;

create function lemma_life.kick_cobrowse_cleanup()
returns void language plpgsql set search_path = '' as $$
declare
  worker_secret text;
begin
  perform lemma_life.purge_cobrowse_rows(clock_timestamp());
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null or to_regclass('storage.objects') is null then return; end if;
  select k.secret into strict worker_secret from lemma_life.cobrowse_cleanup_secret k;
  perform net.http_post(url := 'https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/life',
    headers := jsonb_build_object('Content-Type','application/json','X-Lemma-Capture-Cleanup',worker_secret),
    body := '{}'::jsonb,timeout_milliseconds := 30000);
end
$$;
revoke all on function lemma_life.kick_cobrowse_cleanup() from public,anon,authenticated,service_role;

do $jobs$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('lemma-life-cobrowse-cleanup','9 * * * *','select lemma_life.kick_cobrowse_cleanup()');
  end if;
end
$jobs$;

set search_path = lemma_life, pg_catalog;
create table cobrowse_call_steps (
  user_id uuid not null,
  request_key uuid not null,
  kinds text[] not null check (cardinality(kinds) between 1 and 5
    and kinds <@ array['say','annotate','clear_marks','highlight','dim','hide','scroll_to']),
  -- A five-step v2 batch can exceed the v1 carrier's 8 KiB argument cap.
  args jsonb check (jsonb_typeof(args) = 'object' and octet_length(args::text) <= 128 * 1024),
  primary key (user_id,request_key),
  foreign key (user_id,request_key) references browser_calls(user_id,request_key) on delete cascade
);
create table cobrowse_view_receipts (
  user_id uuid not null,
  request_key uuid not null,
  position smallint not null check (position between 1 and 5),
  session_id uuid not null,
  action_class text not null default 'view' check (action_class = 'view'),
  step_kind text not null check (step_kind in ('say','annotate','clear_marks','highlight','dim','hide','scroll_to')),
  outcome text not null check (outcome in ('applied','refused','paused','stale_ref','unreported')),
  code text check (code is null or (code = 'secure_field' and outcome = 'refused')),
  provenance jsonb not null check (jsonb_typeof(provenance) = 'object'),
  primary key (user_id,request_key,position),
  foreign key (user_id,request_key) references public.life_grant_uses(user_id,request_key) on delete cascade
);
revoke all on table cobrowse_call_steps,cobrowse_view_receipts from public,anon,authenticated,service_role;
create index cobrowse_browser_calls_command on browser_calls(user_id,command_id)
  where operation in ('cobrowse_act','media_info');
reset search_path;

-- Replaces function: lemma_life.mcp_tool_scope. Preserve old admission and add the four v2 read operations.
create or replace function lemma_life.mcp_tool_scope(p_tool text,p_operation text,p_lookup_status boolean)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_lookup_status is null or (p_lookup_status and (p_tool,p_operation) is distinct from ('access','status')) then null
    when p_operation is not null and not case p_tool
      when 'access' then p_operation in ('status','stop','watch','drive','lookup')
      when 'browser_act' then p_operation = 'act'
      when 'browser_read' then p_operation in ('attach','next','snapshot','tabs','history','capture','captures','turn','media_info')
      when 'lookup' then p_operation in ('task_get','task_update','task_cancel')
      else false end then null
    when p_lookup_status or (p_tool,p_operation) = ('access','lookup') then 'life.lookup'
    when (p_tool,p_operation) = ('access','watch') then 'life.watch'
    else case p_tool
    when 'access' then 'life.browser' when 'browser_act' then 'life.browser' when 'browser_read' then 'life.browser'
    when 'browser_request_site' then 'life.browser'
    when 'life_context' then 'life.context.read' when 'life_get' then 'life.items.read' when 'life_search' then 'life.items.read'
    when 'lookup' then 'life.lookup' when 'propose' then 'life.propose'
    end end
$$;

-- Replaces function: lemma_life.phone_command_json. The existing v2 tab carrier
-- remains unchanged. A co-browse call identifies the separate media wire op.
create or replace function lemma_life.phone_command_json(c public.life_device_commands)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('kind',wire.kind,
    'protocol_version',c.protocol_version,
    'command_id',c.id,'device_id',c.device_id,'session_id',c.session_id,'correlation_id',c.correlation_id,
    'args',case when c.kind <> 'act' then c.args else coalesce((
      select v.args from lemma_life.browser_calls b join lemma_life.cobrowse_call_steps v using (user_id,request_key)
      where (b.user_id,b.command_id,b.operation) = (c.user_id,c.id,'cobrowse_act')
    ),c.args) end,
    'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')))
  from (select case
    when c.kind = 'tab' and exists (select 1 from lemma_life.browser_calls r
      where (r.user_id,r.command_id) = (c.user_id,c.id) and r.operation = 'media_info') then 'media_info'
    when c.kind = 'tab' and exists (select 1 from lemma_life.site_access_requests r
      where (r.user_id,r.command_id) = (c.user_id,c.id)) then 'site-access-request'
    when c.kind = 'attach' and exists (select 1 from lemma_life.site_access_revoke_deliveries r
      where (r.user_id,r.command_id) = (c.user_id,c.id)) then 'site-access-revoke'
    when c.kind = 'attach' and exists (select 1 from lemma_life.site_access_syncs s
      where (s.user_id,s.command_id) = (c.user_id,c.id)) then 'site-access-list'
    else c.kind end as kind) wire
$$;

create function lemma_life.cobrowse_owner_wait(p_owner uuid,p_session uuid,p_version bigint)
returns text language sql set search_path = '' as $$
  select case when exists (
    select 1 from lemma_life.browser_payment_handovers h join lemma_life.browser_calls b using (user_id,request_key)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,p_session,p_version) and h.completed_at is null
  ) then 'handed_over' when exists (
    select 1 from lemma_life.browser_owner_waits w join lemma_life.browser_calls b using (user_id,request_key)
    join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,p_session,p_version)
      and w.waiting and c.status = 'claimed' and c.expires_at > clock_timestamp()
  ) then 'waiting_for_owner' end
$$;
revoke all on function lemma_life.cobrowse_owner_wait(uuid,uuid,bigint) from public,anon,authenticated,service_role;

create function lemma_life.cobrowse_gate_phone_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from lemma_life.browser_calls b where (b.user_id,b.command_id) = (old.user_id,old.id)
    and b.operation in ('cobrowse_act','media_info')
    and lemma_life.cobrowse_owner_wait(b.user_id,b.session_id,b.attachment_version) is not null) then return null; end if;
  return new;
end
$$;
revoke all on function lemma_life.cobrowse_gate_phone_claim() from public,anon,authenticated,service_role;
create trigger life_cobrowse_phone_claim before update of status on public.life_device_commands
  for each row when (old.status = 'queued' and new.status = 'claimed' and old.kind in ('act','tab'))
  execute function lemma_life.cobrowse_gate_phone_claim();

create function public.life_cobrowse_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  browser public.life_browser_sessions;
  command public.life_device_commands;
  chosen_session uuid := p_session;
  media_sessions uuid[];
  tool text := case when p_op = 'act' then 'browser_act' else 'browser_read' end;
  blocked text;
  step_kinds text[];
  now_at timestamptz;
  deadline timestamptz;
begin
  perform lemma_life.cobrowse_provenance('mcp',tool,'Queue co-browsing command');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_op in ('act','media_info') and p_wait_ms between 1000 and 25000) is not true
    or p_request_key is null or (p_op = 'act' and p_session is null) then
    raise exception 'Invalid co-browsing command' using errcode = '22023';
  end if;
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null then return '{"code":"denied"}'; end if;
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    if chosen_session is null then
      media_sessions := array(
        select eligible.session_id from lemma_life.browser_bindings b
          cross join lateral lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,b.session_id) eligible
        where (b.user_id,b.client_id) = (p_owner,actor.id) and eligible.session_id is not null
          and lemma_life.cobrowse_owner_wait(p_owner,b.session_id,eligible.attachment_version) is null
        limit 2
      );
      if cardinality(media_sessions) = 1 then chosen_session := media_sessions[1];
      elsif cardinality(media_sessions) > 1 then blocked := 'refused'; end if;
    end if;
    if chosen_session is not null then
      binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,chosen_session,true);
    end if;
  end if;
  if binding.session_id is null then blocked := coalesce(blocked,'denied');
  elsif jsonb_typeof(p_args) is distinct from 'object' or octet_length(p_args::text) > 128 * 1024 then blocked := 'refused';
  else
    -- Watch and Drive are the two persisted modes for the attached Live chat.
    -- This route never enters a Drive approval flow or clears a Drive snapshot.
    select s.* into strict browser from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,chosen_session);
    blocked := case when browser.state <> 'active' then browser.state
      else lemma_life.cobrowse_owner_wait(p_owner,chosen_session,binding.attachment_version) end;
  end if;
  if blocked is null and p_op = 'act' then
    if p_args - 'steps' <> '{}'::jsonb or jsonb_typeof(p_args->'steps') is distinct from 'array' then blocked := 'refused';
    else
      select array_agg(e.step->>'kind' order by e.position) into step_kinds
        from jsonb_array_elements(p_args->'steps') with ordinality e(step,position);
      if (cardinality(step_kinds) between 1 and 5 and step_kinds <@ array['say','annotate','clear_marks','highlight','dim','hide','scroll_to'])
        is not true then blocked := 'refused';
      elsif browser.steps_used + cardinality(step_kinds) > least(60,browser.step_budget) then blocked := 'budget_exceeded'; end if;
    end if;
  elsif blocked is null and (p_args - 'tab_ref' <> '{}'::jsonb or (p_args ? 'tab_ref' and (
    jsonb_typeof(p_args->'tab_ref') is distinct from 'string' or char_length(p_args->>'tab_ref') not between 1 and 256
  ))) then blocked := 'refused'; end if;

  now_at := clock_timestamp();
  if blocked is null then
    select least(browser.expires_at,g.expires_at,to_timestamp(p_expires_at),now_at+p_wait_ms*interval '1 ms') into deadline
      from public.life_grants g where (g.user_id,g.id) = (p_owner,binding.grant_id);
    if deadline <= clock_timestamp() then blocked := 'expired'; end if;
  end if;
  if blocked is not null then
    perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,tool,p_op,blocked,binding.session_id);
    return jsonb_build_object('code',blocked);
  end if;

  insert into public.life_device_commands(user_id,device_id,session_id,generation,grant_id,correlation_id,protocol_version,
    kind,args,issued_at,expires_at)
    values (p_owner,browser.device_id,chosen_session,browser.generation,binding.grant_id,p_request_key::text,
      case when p_op = 'act' then 1 else 2 end,case when p_op = 'act' then 'act' else 'tab' end,
      case when p_op = 'act' then '{}'::jsonb else p_args end,now_at,deadline) returning * into command;
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,
      attachment_version,tool,operation)
    values (p_owner,p_request_key,command.id,chosen_session,actor.id,p_auth_session,binding.scope,binding.grant_id,
      binding.attachment_version,tool,case when p_op = 'act' then 'cobrowse_act' else 'media_info' end);
  if p_op = 'act' then
    insert into lemma_life.cobrowse_call_steps(user_id,request_key,kinds,args) values (p_owner,p_request_key,step_kinds,p_args);
    update public.life_browser_sessions s set steps_used = s.steps_used + cardinality(step_kinds)
      where (s.user_id,s.id) = (p_owner,chosen_session);
  end if;
  return jsonb_build_object('command',lemma_life.phone_command_json(command));
end
$$;
revoke all on function public.life_cobrowse_begin(uuid,uuid,uuid,bigint,uuid,text,uuid,jsonb,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_begin(uuid,uuid,uuid,bigint,uuid,text,uuid,jsonb,integer) to service_role;

create function public.life_cobrowse_poll(p_owner uuid,p_request_key uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.command_id is null then '{"state":"pending"}'::jsonb else jsonb_build_object('state','result',
      'result',jsonb_build_object('outcome',r.outcome,'protocol_version',c.protocol_version,'command_id',r.command_id,
        'completed_at',to_char(r.completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'payload',r.payload)) end
    from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
    join public.life_browser_sessions s on (s.user_id,s.id) = (b.user_id,b.session_id)
    join public.life_policy p on (p.user_id,p.generation) = (c.user_id,c.generation) and p.enabled
    left join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
      and c.status = 'done' and r.result_sha256 is not null
    where current_setting('role',true) = 'service_role' and (b.user_id,b.request_key) = (p_owner,p_request_key)
      and b.operation in ('cobrowse_act','media_info') and b.released_at is null and c.status in ('queued','claimed','done')
      and (s.state = 'active' or (b.operation = 'cobrowse_act' and s.state in ('paused','handed_over') and c.status in ('claimed','done')))
      and s.ended_at is null and (r.command_id is not null or c.expires_at > statement_timestamp())
  ),'{"state":"closed"}'::jsonb)
$$;
revoke all on function public.life_cobrowse_poll(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_poll(uuid,uuid) to service_role;

create function lemma_life.cobrowse_view_result(p_payload jsonb,p_outcome text,p_steps integer)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  results jsonb := p_payload->'results';
begin
  if p_payload->>'kind' is distinct from 'steps' or p_payload - array['kind','results'] <> '{}'::jsonb
    or jsonb_typeof(results) is distinct from 'array' then return false; end if;
  return (jsonb_array_length(results) <= p_steps
    and (p_outcome <> 'done' or jsonb_array_length(results) = p_steps)
    and not exists (select 1 from jsonb_array_elements(results) with ordinality e(step,position)
      where step->'step_index' is distinct from to_jsonb(position-1)
        or (step->>'outcome' in ('applied','refused','paused','stale_ref')) is not true
        or (p_outcome = 'done' and step->>'outcome' <> 'applied')
        or step - array['step_index','outcome','code'] <> '{}'::jsonb
        or (step ? 'code' and (step->>'outcome',step->>'code') is distinct from ('refused','secure_field')))) is true;
end
$$;
revoke all on function lemma_life.cobrowse_view_result(jsonb,text,integer) from public,anon,authenticated,service_role;

create function public.life_cobrowse_release(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_completed_at timestamptz,p_valid boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  call lemma_life.browser_calls;
  binding lemma_life.browser_bindings;
  signed_result public.life_device_results;
  now_at timestamptz;
  step_kinds text[];
  audit_provenance jsonb;
  checked_grant uuid;
  session_state text;
  owner_wait text;
  outcome text;
  projected jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  perform 1 from public.life_policy where user_id = p_owner for update;
  select b.* into call from lemma_life.browser_calls b where (b.user_id,b.request_key,b.calling_session) = (p_owner,p_request_key,p_auth_session)
    and b.operation in ('cobrowse_act','media_info') and b.released_at is null for update;
  if not found then return '{"code":"expired"}'; end if;
  select c.* into actor from public.life_clients c where (c.user_id,c.id,c.oauth_client_id) = (p_owner,call.client_id,p_oauth_client);
  if not found then return '{"code":"denied"}'; end if;
  audit_provenance := lemma_life.cobrowse_provenance('mcp',call.tool,'Release co-browsing command');
  if (lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at)).status = 'active'
    and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,call.session_id,call.operation = 'cobrowse_act');
  end if;
  if (binding.attachment_version,binding.grant_id) is distinct from (call.attachment_version,call.grant_id) then outcome := 'expired';
  else
    checked_grant := call.grant_id;
    select s.state into session_state from public.life_browser_sessions s where (s.user_id,s.id) = (p_owner,call.session_id);
    owner_wait := lemma_life.cobrowse_owner_wait(p_owner,call.session_id,call.attachment_version);
    if call.operation <> 'cobrowse_act' then outcome := owner_wait; end if;
  end if;
  if outcome is null then
    if p_valid is distinct from true then outcome := 'refused';
    elsif p_completed_at is null then outcome := coalesce(owner_wait,nullif(session_state,'active'),'needs_phone');
    else
      -- An owner interruption can follow an applied prefix. Only the committed
      -- signed, indexed result can establish what ran before the pause.
      select r.* into signed_result from public.life_device_results r
        join public.life_device_commands c on (c.user_id,c.id) = (r.user_id,r.command_id)
        where (c.user_id,c.id,c.grant_id,c.status) = (p_owner,call.command_id,call.grant_id,'done')
          and r.result_sha256 is not null and r.completed_at between c.issued_at and c.expires_at
          and date_trunc('second',r.completed_at) = p_completed_at;
      if not found then outcome := 'expired';
      elsif signed_result.outcome not in ('done','refused','paused','stale_ref') then outcome := 'refused'; signed_result := null;
      elsif call.operation = 'media_info' and (signed_result.payload->>'kind' is distinct from 'media_info'
        or jsonb_typeof(signed_result.payload->'media') is distinct from 'array'
        or signed_result.payload - array['kind','media'] <> '{}'::jsonb
        or (signed_result.outcome <> 'done' and signed_result.payload->'media' <> '[]'::jsonb)) then
        outcome := 'refused'; signed_result := null;
      else outcome := signed_result.outcome; end if;
    end if;
  end if;
  if call.operation = 'cobrowse_act' then
    select v.kinds into strict step_kinds from lemma_life.cobrowse_call_steps v where (v.user_id,v.request_key) = (p_owner,p_request_key);
    if signed_result.command_id is not null and not lemma_life.cobrowse_view_result(signed_result.payload,signed_result.outcome,cardinality(step_kinds))
      then outcome := 'refused'; signed_result := null; end if;
  end if;
  now_at := clock_timestamp();
  update lemma_life.browser_calls b set released_at = now_at where (b.user_id,b.request_key) = (p_owner,p_request_key);
  update public.life_device_commands c set cancelled_at = now_at where (c.user_id,c.id) = (p_owner,call.command_id)
    and c.status in ('queued','claimed');
  perform lemma_life.cobrowse_receipt(actor,p_request_key,call.scope,checked_grant,call.tool,
    case when call.operation = 'cobrowse_act' then 'act' else call.operation end,outcome,call.session_id);
  if step_kinds is not null then
    update lemma_life.cobrowse_call_steps v set args = null where (v.user_id,v.request_key) = (p_owner,p_request_key);
    insert into lemma_life.cobrowse_view_receipts(user_id,request_key,position,session_id,step_kind,outcome,code,provenance)
      select p_owner,p_request_key,step.position,call.session_id,step.kind,coalesce(item.value->>'outcome','unreported'),
        item.value->>'code',audit_provenance
      from unnest(step_kinds) with ordinality step(kind,position)
      cross join lateral (select signed_result.payload->'results'->((step.position-1)::integer) as value) item;
  end if;
  if signed_result.command_id is not null and signed_result.outcome = outcome then
    projected := jsonb_build_object('session',call.session_id,'payload',signed_result.payload,'untrusted',true);
    if outcome = 'done' then return jsonb_build_object('value',projected || '{"status":"done"}'::jsonb); end if;
    return jsonb_build_object('code',outcome,'details',projected);
  end if;
  return jsonb_build_object('code',outcome);
end
$$;
revoke all on function public.life_cobrowse_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_release(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean) to service_role;
