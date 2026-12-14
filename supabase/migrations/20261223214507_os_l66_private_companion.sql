-- OS-L66: ephemeral Companion content is never inserted into a durable content table.
create unlogged table lemma_life.private_companion_items (
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  device_id uuid not null,
  device_key_id uuid not null,
  generation bigint not null check (generation >= 0),
  attachment_version bigint,
  attached_grant_id uuid,
  tab_ref text not null check (tab_ref ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  id uuid not null,
  kind text not null check (kind in ('owner_message','handoff_turn','capture')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
  image bytea check (image is null or (octet_length(image) between 4 and 1000000
    and substring(image from 1 for 2) = decode('ffd8','hex')
    and substring(image from octet_length(image)-1 for 2) = decode('ffd9','hex'))),
  upload_sha256 bytea not null check (octet_length(upload_sha256) = 32),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at = created_at + interval '30 minutes'),
  claimed_client_id uuid,
  claimed_auth_session uuid,
  claimed_grant_id uuid,
  -- Server-classified capture references and cursor base stay in the live turn.
  capture_kinds jsonb,
  page_base timestamptz,
  primary key (owner_id,id)
);
alter table lemma_life.private_companion_items enable row level security;
create index private_companion_items_session_idx on lemma_life.private_companion_items(owner_id,session_id,tab_ref);
create index private_companion_items_expiry_idx on lemma_life.private_companion_items(expires_at);
create unique index private_companion_turn_page_idx on lemma_life.private_companion_items(owner_id,page_base)
  where page_base is not null;
create unique index private_companion_turn_code_idx on lemma_life.private_companion_items(owner_id,(payload->>'code'))
  where kind = 'handoff_turn';

-- A short-lived barrier prevents an already signed send from restoring a closed tab.
create unlogged table lemma_life.private_companion_closures (
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  tab_ref text not null,
  cutoff timestamptz not null,
  primary key(owner_id,session_id,tab_ref)
);
alter table lemma_life.private_companion_closures enable row level security;

-- Only categorical metadata. Do not copy request JSON, IDs, digests, URLs, or images.
create table lemma_life.private_companion_audit (
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('owner_message','handoff_turn','capture','captures','private_close','unknown')),
  operation text not null check (operation in ('put','read','close')),
  outcome text not null check (outcome in ('done','refused','denied','miss','budget_exceeded')),
  at_time timestamptz not null default clock_timestamp(),
  site_domain text not null check (site_domain='omitted' or (length(site_domain) <= 253
    and site_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+
);
alter table lemma_life.private_companion_audit enable row level security;

-- OS-L66 audit-domain module: one deliberately conservative suffix table.
-- Never guess from an unrecognized country suffix or persist an input host.
-- The reserved 'invalid' suffix is used by the project's synthetic fixtures.
create function lemma_life.private_companion_audit_domain(p_domain text)
returns text language sql immutable security definer set search_path = '' as $$
  with suffixes(suffix,labels) as (values
    ('com',1),('org',1),('net',1),('edu',1),('gov',1),('mil',1),
    ('info',1),('biz',1),('name',1),('app',1),('dev',1),('io',1),('invalid',1),
    ('de',1),('fr',1),('ch',1),('nl',1),('se',1),('no',1),('fi',1),('dk',1),('be',1),('at',1),('ie',1),
    ('co.uk',2),('ac.uk',2),('org.uk',2),('gov.uk',2),('net.uk',2),('sch.uk',2),
    ('co.in',2),('ac.in',2),('org.in',2),('gov.in',2),('net.in',2),('edu.in',2),
    ('com.au',2),('net.au',2),('org.au',2),('edu.au',2),('gov.au',2),
    ('co.nz',2),('org.nz',2),('net.nz',2),('ac.nz',2),('govt.nz',2),
    ('co.jp',2),('ne.jp',2),('or.jp',2),('ac.jp',2),('go.jp',2),
    ('com.br',2),('net.br',2),('org.br',2),('com.sg',2),('com.hk',2),
    ('com.cn',2),('com.tw',2),('co.za',2),('com.mx',2)
  ), host as (
    select lower(p_domain) as name,string_to_array(lower(p_domain),'.') as parts
    where length(p_domain)<=253
      and lower(p_domain) ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
  ), matched as (
    select h.parts,s.labels from host h join suffixes s
      on h.name=s.suffix or right(h.name,length(s.suffix)+1)='.'||s.suffix
    order by s.labels desc limit 1
  )
  select coalesce((select array_to_string(parts[(cardinality(parts)-labels):cardinality(parts)],'.')
    from matched where cardinality(parts)>labels),'omitted')
$$;
revoke all on function lemma_life.private_companion_audit_domain(text) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_log(p_owner uuid,p_kind text,p_operation text,p_outcome text,p_domain text)
returns void language sql security definer set search_path = '' as $$
  insert into lemma_life.private_companion_audit(owner_id,kind,operation,outcome,site_domain)
  select p_owner,case when p_kind in ('owner_message','handoff_turn','capture','captures','private_close') then p_kind else 'unknown' end,
    p_operation,p_outcome,lemma_life.private_companion_audit_domain(p_domain)
  where exists(select 1 from auth.users u where u.id=p_owner)
$$;
revoke all on function lemma_life.private_companion_log(uuid,text,text,text,text) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_current(i lemma_life.private_companion_items)
returns boolean language sql security definer set search_path = '' as $$
  select i.expires_at > clock_timestamp()
    and exists(select 1 from public.life_policy p where p.user_id=i.owner_id and p.enabled and p.generation=i.generation)
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=i.owner_id)
    and exists(select 1 from public.life_device_keys k join public.app_devices d
      on (d.user_id,d.id)=(k.user_id,k.app_device_id)
      where (k.user_id,k.app_device_id,k.id,k.purpose,d.platform)=(i.owner_id,i.device_id,i.device_key_id,'device','android')
        and k.revoked_at is null)
    and not exists(select 1 from public.life_browser_sessions s where (s.user_id,s.id)=(i.owner_id,i.session_id)
      and ((s.device_id,s.device_key_id,s.generation) is distinct from (i.device_id,i.device_key_id,i.generation)
        or s.mode <> 'drive' or s.state not in ('active','waiting_for_chat')
        or s.ended_at is not null or s.expires_at <= clock_timestamp()))
    and (i.attached_grant_id is null or exists(select 1 from public.life_grants g
      where (g.user_id,g.id,g.generation,g.scope)=(i.owner_id,i.attached_grant_id,i.generation,'life.browser')
        and g.revoked_at is null and g.expires_at > clock_timestamp()))
$$;
revoke all on function lemma_life.private_companion_current(lemma_life.private_companion_items) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_put(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text,
  p_id uuid,p_kind text,p_payload jsonb,p_image bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  binding lemma_life.browser_bindings;
  content jsonb;
  sent_at timestamptz;
  at_time timestamptz := clock_timestamp();
  inserted boolean;
  site text;
  ref_kinds jsonb := '[]';
  ref text;
begin
  if current_setting('role',true) is distinct from 'service_role' then return false; end if;
  select * into ctx from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device);
  if not found or ctx.generation is distinct from p_generation or ctx.attachment_version is distinct from p_attachment_version
    or ctx.key_id is distinct from p_key or p_key is null or octet_length(p_result_sha256) is distinct from 32
    or exists(select 1 from public.life_browser_sessions s where (s.user_id,s.id)=(p_owner,p_session) and s.mode <> 'drive') then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
  end if;
  content := p_payload->'content';
  sent_at := lemma_life.cobrowse_time(p_payload->>'sent_at');
  site := p_payload->>'site_domain';
  if p_id is null or (p_kind in ('owner_message','handoff_turn','capture')) is not true
    or (p_tab_ref ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') is not true
    or jsonb_typeof(p_payload) is distinct from 'object'
    or p_payload - array['content','sent_at','site_domain','code'] <> '{}'::jsonb
    or octet_length(p_payload::text) > 8192 or jsonb_typeof(content) is distinct from 'object'
    or sent_at is null or sent_at < at_time-interval '5 minutes' or sent_at > at_time+interval '1 minute'
    or exists(select 1 from lemma_life.private_companion_closures c
      where (c.owner_id,c.session_id)=(p_owner,p_session) and c.tab_ref in ('',p_tab_ref) and sent_at<=c.cutoff)
    or exists(select 1 from lemma_life.private_companion_items i where (i.owner_id,i.session_id)=(p_owner,p_session)
      and (i.device_id,i.device_key_id,i.generation) is distinct from (p_device,ctx.device_key_id,p_generation))
    or (p_kind <> 'handoff_turn' and p_payload ? 'code')
    or (p_kind <> 'capture' and p_image is not null) then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
  end if;
  if p_attachment_version is not null then
    select checked.* into binding from lemma_life.browser_bindings b
      join public.life_clients a on (a.user_id,a.id)=(b.user_id,b.client_id)
      join auth.sessions s on (s.user_id,s.oauth_client_id)=(a.user_id,a.oauth_client_id)
      cross join lateral lemma_life.cobrowse_attached_binding(p_owner,a.id,a.oauth_client_id,s.id,p_session) checked
      where (b.user_id,b.session_id,b.attachment_version)=(p_owner,p_session,p_attachment_version)
        and checked.scope='life.browser' and checked.grant_id=b.grant_id
      limit 1;
    if binding.grant_id is null then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
    end if;
  elsif p_kind='owner_message' then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
  end if;
  if p_kind='capture' then
    -- The durable and live capture namespaces cannot overlap at admission.
    if exists(select 1 from public.life_owner_captures c where c.id=p_id) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    if content->'private' is distinct from 'true'::jsonb or content->>'capture_id' is distinct from p_id::text
      or content->>'session_id' is distinct from p_session::text or content->>'tab_ref' is distinct from p_tab_ref
      or (content ? 'image') is distinct from (p_image is not null)
      or (p_image is not null and (content#>>'{image,mime}' is distinct from 'image/jpeg'
        or (content->'image') ? 'blob' or content#>>'{image,bytes}' is distinct from octet_length(p_image)::text
        or octet_length(p_image) not between 4 and 1000000
        or substring(p_image from 1 for 2) <> decode('ffd8','hex')
        or substring(p_image from octet_length(p_image)-1 for 2) <> decode('ffd9','hex'))) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
  else
    if jsonb_typeof(content->'capture_ids') is distinct from 'array'
      or (p_kind='owner_message' and (jsonb_typeof(content->'text') is distinct from 'string'
        or length(content->>'text') not between 1 and 2000 or content-array['text','capture_ids']<>'{}'::jsonb))
      or (p_kind='handoff_turn' and (content->>'turn_id' is distinct from p_id::text
        or content->>'sent_at' is distinct from p_payload->>'sent_at'
        or (p_payload->>'code' ~ '^[IO01][A-HJ-NP-Z2-9]{2}-[A-HJ-NP-Z2-9]{3}$') is not true
        or jsonb_typeof(content->'question') is distinct from 'string'
        or length(content->>'question') not between 1 and 2000
        or content-array['turn_id','sent_at','question','capture_ids','url','title']<>'{}'::jsonb)) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    if jsonb_array_length(content->'capture_ids') > case when p_kind='owner_message' then 4 else 12 end
      or exists(select 1 from jsonb_array_elements_text(content->'capture_ids') x(id)
        where pg_input_is_valid(x.id,'uuid') is not true)
      or (select count(distinct x.id) from jsonb_array_elements_text(content->'capture_ids') x(id))
        <> jsonb_array_length(content->'capture_ids') then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    -- Classify at upload, not at read. A missing Private capture can never
    -- subsequently become Personal, even if a durable ID happens to collide.
    for ref in select x.id from jsonb_array_elements_text(content->'capture_ids') with ordinality x(id,n) order by x.n loop
      if exists(select 1 from lemma_life.private_companion_items c
          where (c.owner_id,c.session_id,c.device_id,c.generation,c.kind)=(p_owner,p_session,p_device,p_generation,'capture')
            and c.id::text=ref and (p_kind='handoff_turn' or c.tab_ref=p_tab_ref)
            and c.attachment_version is not distinct from p_attachment_version
            and lemma_life.private_companion_current(c)) then
        ref_kinds:=ref_kinds||'["private"]'::jsonb;
      elsif p_kind='handoff_turn'
        and not exists(select 1 from lemma_life.private_companion_items c where (c.owner_id,c.id)=(p_owner,ref::uuid))
        and exists(select 1 from public.life_owner_captures c
          where (c.owner_id,c.session_id,c.id)=(p_owner,p_session,ref::uuid)
            and c.attachment_version is not distinct from p_attachment_version
            and (c.pinned or c.expires_at>clock_timestamp())
            and lemma_life.cobrowse_upload_is_current(p_owner,p_session)) then
        ref_kinds:=ref_kinds||'["personal"]'::jsonb;
      else
        perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
      end if;
    end loop;
  end if;
  -- No overwrite or TTL refresh on retries; a conflicting code or ID fails.
  insert into lemma_life.private_companion_items(owner_id,session_id,device_id,device_key_id,generation,attachment_version,
    attached_grant_id,tab_ref,id,kind,payload,image,upload_sha256,created_at,expires_at,capture_kinds)
  values(p_owner,p_session,p_device,ctx.device_key_id,p_generation,p_attachment_version,binding.grant_id,p_tab_ref,
    p_id,p_kind,p_payload,p_image,p_result_sha256,at_time,at_time+interval '30 minutes',ref_kinds)
  on conflict do nothing;
  inserted := found;
  if not inserted then
    select exists(select 1 from lemma_life.private_companion_items i
      where (i.owner_id,i.id,i.session_id,i.device_id,i.generation,i.tab_ref,i.kind,i.upload_sha256)=
        (p_owner,p_id,p_session,p_device,p_generation,p_tab_ref,p_kind,p_result_sha256)
        and i.attachment_version is not distinct from p_attachment_version and lemma_life.private_companion_current(i)
        and i.payload=p_payload and i.image is not distinct from p_image and i.capture_kinds=ref_kinds) into inserted;
  end if;
  perform lemma_life.private_companion_log(p_owner,p_kind,'put',case when inserted then 'done' else 'refused' end,
    case when inserted then site else null end);
  return inserted;
exception when check_violation or invalid_text_representation or data_exception then
  perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
end
$$;
revoke all on function lemma_life.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea)
  from public, anon, authenticated;
grant execute on function lemma_life.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) to service_role;

create function lemma_life.private_companion_close(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  i lemma_life.private_companion_items;
  n integer := 0;
begin
  if current_setting('role',true) is distinct from 'service_role' then return -1; end if;
  select * into ctx from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device);
  if not found or ctx.generation is distinct from p_generation or ctx.attachment_version is distinct from p_attachment_version
    or ctx.key_id is distinct from p_key or p_key is null or octet_length(p_result_sha256) is distinct from 32
    or (p_tab_ref is not null and p_tab_ref !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$')
    or exists(select 1 from lemma_life.private_companion_items c where (c.owner_id,c.session_id)=(p_owner,p_session)
      and (c.device_id,c.device_key_id,c.generation) is distinct from (p_device,ctx.device_key_id,p_generation)) then
    perform lemma_life.private_companion_log(p_owner,'private_close','close','denied',null); return -1;
  end if;
  insert into lemma_life.private_companion_closures(owner_id,session_id,tab_ref,cutoff)
    values(p_owner,p_session,coalesce(p_tab_ref,''),clock_timestamp()+interval '1 minute')
    on conflict(owner_id,session_id,tab_ref) do update set cutoff=greatest(private_companion_closures.cutoff,excluded.cutoff);
  for i in delete from lemma_life.private_companion_items c where (c.owner_id,c.session_id,c.device_id,c.generation)=
    (p_owner,p_session,p_device,p_generation) and (p_tab_ref is null or c.tab_ref=p_tab_ref) returning c.* loop
    n := n+1;
    perform lemma_life.private_companion_log(p_owner,'private_close','close','done',i.payload->>'site_domain');
  end loop;
  if n=0 then perform lemma_life.private_companion_log(p_owner,'private_close','close','done',null); end if;
  return n;
end
$$;
revoke all on function lemma_life.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) from public, anon, authenticated;
grant execute on function lemma_life.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) to service_role;

create function lemma_life.private_companion_grant(i lemma_life.private_companion_items,a public.life_clients,p_auth_session uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  binding lemma_life.browser_bindings;
  result uuid;
begin
  if i.owner_id is distinct from a.user_id or not lemma_life.private_companion_current(i) then return null; end if;
  if i.attachment_version is not null then
    binding := lemma_life.cobrowse_attached_binding(a.user_id,a.id,a.oauth_client_id,p_auth_session,i.session_id);
    if binding.scope='life.browser' and binding.attachment_version=i.attachment_version and binding.grant_id=i.attached_grant_id then
      return binding.grant_id;
    end if;
    return null;
  end if;
  if i.kind <> 'capture' then return null; end if;
  select t.claimed_grant_id into result from lemma_life.private_companion_items t
    where (t.owner_id,t.session_id,t.device_id,t.generation,t.kind)=(i.owner_id,i.session_id,i.device_id,i.generation,'handoff_turn')
      and t.attachment_version is null and (t.claimed_client_id,t.claimed_auth_session)=(a.id,p_auth_session)
      and exists(select 1 from jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where x.id=i.id::text and t.capture_kinds->>((x.n-1)::integer)='private')
      and lemma_life.private_companion_current(t)
      and lemma_life.grant_allows(a.user_id,a.id,t.claimed_grant_id,'life.browser',a.oauth_client_id,p_auth_session)
    limit 1;
  return result;
end
$$;
revoke all on function lemma_life.private_companion_grant(lemma_life.private_companion_items,public.life_clients,uuid)
  from public, anon, authenticated, service_role;

create function lemma_life.private_companion_wire(i lemma_life.private_companion_items,p_image boolean)
returns jsonb language sql security definer set search_path = '' as $$
  select case when i.kind='capture' then
    (case when p_image then i.payload->'content' else (i.payload->'content')-'image' end)
      || jsonb_build_object('created_at',lemma_life.cobrowse_wire_time(i.created_at),'expires_at',lemma_life.cobrowse_wire_time(i.expires_at))
    else (i.payload->'content') || jsonb_build_object('id',i.id,'created_at',lemma_life.cobrowse_wire_time(i.created_at)) end
    || '{"private":true,"live_only":true}'::jsonb
$$;
revoke all on function lemma_life.private_companion_wire(lemma_life.private_companion_items,boolean)
  from public, anon, authenticated, service_role;

create function lemma_life.private_companion_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  i lemma_life.private_companion_items;
  grant_id uuid;
  outcome text := 'refused';
  flags constant jsonb := '{"private":true,"live_only":true}';
  projected jsonb;
  result jsonb;
  captures jsonb := '[]';
  messages jsonb := '[]';
  since_at timestamptz;
  last_at timestamptz;
  n integer := 0;
  more boolean := false;
  audit_kind text;
  handoff lemma_life.private_companion_items;
  personal public.life_owner_captures;
  original_use public.life_grant_uses;
  ordinal integer;
  pos integer := 0;
  total integer;
  ref uuid;
  privacy text;
  cursor_at timestamptz;
  entry jsonb;
  is_personal boolean := false;
  gone boolean := false;
begin
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  audit_kind := case when p_op='turn' then 'handoff_turn' else p_op end;
  perform 1 from public.life_policy p where p.user_id=p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null or actor.status is distinct from 'active' or p_request_key is null
    or exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner) then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','denied',null); return '{"code":"denied"}';
  end if;
  select u.* into original_use from public.life_grant_uses u where (u.user_id,u.request_key)=(p_owner,p_request_key);
  if found and (p_op<>'capture' or original_use.client_id<>actor.id or not exists(
    select 1 from lemma_life.cobrowse_capture_access ca where (ca.user_id,ca.request_key,ca.auth_session_id,ca.capture_id::text)
      =(p_owner,p_request_key,p_auth_session,lower(p_args->>'capture_id')))) then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
  end if;
  if jsonb_typeof(p_args) is distinct from 'object' or (p_op in ('capture','captures','turn')) is not true then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
  end if;
  if p_op='turn' then
    if p_args-'code'<>'{}'::jsonb or (p_args->>'code' ~ '^[A-Z0-9]{3}-[A-Z0-9]{3}$') is not true then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    if p_args->>'code' !~ '^[IO01]' then return '{"miss":true}'; end if;
    grant_id := lemma_life.mcp_grant(actor,'life.browser',p_auth_session);
    if grant_id is null then outcome := 'denied';
    elsif not lemma_life.cobrowse_take_turn_attempt(p_owner,clock_timestamp()) then outcome := 'budget_exceeded';
    else
      select c.* into i from lemma_life.private_companion_items c
        where c.owner_id=p_owner and c.kind='handoff_turn' and c.payload->>'code'=p_args->>'code'
          and c.claimed_client_id is null and lemma_life.private_companion_current(c);
      if found and (i.attachment_version is null or lemma_life.private_companion_grant(i,actor,p_auth_session) is not null) then
        if i.attachment_version is not null then grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session); end if;
        -- Reserve a disjoint timestamp range for opaque turn cursors. The
        -- existing since input remains a date-time, including after close.
        select greatest(clock_timestamp()+interval '7000 years',max(c.page_base)+interval '1 second')
          into cursor_at from lemma_life.private_companion_items c where c.owner_id=p_owner;
        update lemma_life.private_companion_items c set claimed_client_id=actor.id,claimed_auth_session=p_auth_session,claimed_grant_id=grant_id,
          page_base=cursor_at
          where (c.owner_id,c.id)=(i.owner_id,i.id);
        projected := jsonb_build_object('turn',((i.payload->'content')-array['turn_id','sent_at']) || flags ||
          jsonb_build_object('code',i.payload->>'code','state','claimed','expires_at',lemma_life.cobrowse_wire_time(i.expires_at)),
          'since',lemma_life.cobrowse_wire_time(cursor_at));
        outcome := 'done';
      end if;
    end if;
  elsif p_op='capture' then
    if p_args-'capture_id'<>'{}'::jsonb or pg_input_is_valid(p_args->>'capture_id','uuid') is not true then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    select c.* into i from lemma_life.private_companion_items c where (c.owner_id,c.id,c.kind)=(p_owner,(p_args->>'capture_id')::uuid,'capture');
    if found then
      grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session);
      if grant_id is not null then
        projected := jsonb_build_object('capture',lemma_life.private_companion_wire(i,true));
        outcome := 'done';
      elsif i.expires_at<=clock_timestamp() then
        gone:=true;
      end if;
    else
      -- A known Private reference remains gone after deletion; never route
      -- such a reference to the durable capture reader.
      if exists(select 1 from lemma_life.private_companion_items t
        cross join lateral jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where t.owner_id=p_owner and t.kind='handoff_turn' and x.id=lower(p_args->>'capture_id')
          and t.capture_kinds->>((x.n-1)::integer)='private') then
        gone:=true;
      else
      select t.* into handoff from lemma_life.private_companion_items t
        cross join lateral jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where t.owner_id=p_owner and t.kind='handoff_turn' and x.id=lower(p_args->>'capture_id')
          and t.capture_kinds->>((x.n-1)::integer)='personal'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session)
        order by t.page_base desc limit 1;
      if found then
        select c.* into personal from public.life_owner_captures c
          where (c.owner_id,c.session_id,c.id)=(p_owner,handoff.session_id,(p_args->>'capture_id')::uuid)
            and (c.pinned or c.expires_at>clock_timestamp()) and lemma_life.cobrowse_upload_is_current(p_owner,c.session_id);
        if found then
          grant_id:=handoff.claimed_grant_id;
          is_personal:=true;
          projected:=jsonb_build_object('capture',lemma_life.cobrowse_capture_wire(personal,true),'untrusted',true);
          outcome:='done';
        end if;
      elsif exists(select 1 from public.life_owner_captures c where (c.owner_id,c.id)=(p_owner,(p_args->>'capture_id')::uuid)) then
        return '{"miss":true}'; -- positively identified Personal capture only
      else
        -- Unknown and deleted IDs have the same response; never probe the
        -- durable reader for a missing item.
        gone:=true;
      end if;
      end if;
    end if;
  else
    since_at := lemma_life.cobrowse_time(p_args->>'since');
    if p_args-'since'<>'{}'::jsonb or (p_args ? 'since' and since_at is null) then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    -- First page selects the sole/latest claimed live turn; continuation is
    -- bound to that exact turn, even if another turn is claimed meanwhile.
    if since_at>=timestamptz '9000-01-01' then
      select t.* into handoff from lemma_life.private_companion_items t
        where t.owner_id=p_owner and t.kind='handoff_turn' and t.page_base<=since_at
          and since_at<=t.page_base+interval '12 microseconds'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session);
      if not found then
        perform lemma_life.private_companion_log(p_owner,'captures','read','refused',null);
        return '{"code":"refused","details":{"gone":true}}';
      end if;
      pos:=round(extract(epoch from since_at-handoff.page_base)*1000000)::integer;
    elsif since_at is null then
      select t.* into handoff from lemma_life.private_companion_items t
        where t.owner_id=p_owner and t.kind='handoff_turn'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session)
        order by t.page_base desc limit 1;
    end if;
    if handoff.id is not null then
      grant_id:=handoff.claimed_grant_id;
      total:=jsonb_array_length(handoff.payload#>'{content,capture_ids}');
      if pos>total then return '{"code":"refused"}'; end if;
      -- The ordinal, not the number of extant items, advances the page.
      -- Keep the missing item's original slot; no alternate-store lookup.
      for ordinal in pos+1..least(pos+4,total) loop
        ref:=((handoff.payload#>'{content,capture_ids}')->>(ordinal-1))::uuid;
        privacy:=handoff.capture_kinds->>(ordinal-1);
        entry:=null;
        if privacy='private' then
          select c.* into i from lemma_life.private_companion_items c
            where (c.owner_id,c.session_id,c.id,c.kind)=(p_owner,handoff.session_id,ref,'capture')
              and lemma_life.private_companion_grant(c,actor,p_auth_session) is not null;
          if found then
            entry:=lemma_life.private_companion_wire(i,false);
            perform lemma_life.private_companion_log(p_owner,'capture','read','done',i.payload->>'site_domain');
          else
            entry:=jsonb_build_object('capture_id',ref,'private',true,'live_only',true,'gone',true);
            perform lemma_life.private_companion_log(p_owner,'capture','read','refused',null);
          end if;
        elsif privacy='personal' then
          select c.* into personal from public.life_owner_captures c
            where (c.owner_id,c.session_id,c.id)=(p_owner,handoff.session_id,ref)
              and (c.pinned or c.expires_at>clock_timestamp()) and lemma_life.cobrowse_upload_is_current(p_owner,c.session_id);
          if found then entry:=lemma_life.cobrowse_capture_wire(personal,false);
          else entry:=jsonb_build_object('capture_id',ref,'private',false,'gone',true); end if;
        else return '{"code":"refused"}'; end if;
        captures:=captures||jsonb_build_array(entry);
        pos:=ordinal;
      end loop;
      projected:=jsonb_build_object('captures',captures,'messages','[]'::jsonb,
        'since',lemma_life.cobrowse_wire_time(handoff.page_base+pos*interval '1 microsecond'),'has_more',pos<total);
      outcome:='done';
    else
    for i in select c.* from lemma_life.private_companion_items c
      where c.owner_id=p_owner and c.kind in ('capture','owner_message') and c.created_at>coalesce(since_at,'-infinity')
        and lemma_life.private_companion_grant(c,actor,p_auth_session) is not null
      order by c.created_at,c.id limit 51 loop
      if n=50 then more:=true; exit; end if;
      grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session);
      if grant_id is null then continue; end if;
      n:=n+1; last_at:=i.created_at;
      if i.kind='capture' then captures:=captures||jsonb_build_array(lemma_life.private_companion_wire(i,false));
      else messages:=messages||jsonb_build_array(lemma_life.private_companion_wire(i,false)); end if;
      perform lemma_life.private_companion_log(p_owner,i.kind,'read','done',i.payload->>'site_domain');
    end loop;
    if n=0 then return '{"miss":true}'; end if;
    projected := jsonb_build_object('captures',captures,'messages',messages,'since',lemma_life.cobrowse_wire_time(last_at),'has_more',more);
    outcome := 'done';
    end if;
  end if;
  if p_op<>'captures' then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read',outcome,case when outcome='done' then i.payload->>'site_domain' else null end);
  end if;
  if original_use.request_key is not null then
    if not is_personal or grant_id is distinct from original_use.grant_id then return '{"code":"refused"}'; end if;
  else
    perform lemma_life.cobrowse_receipt(actor,p_request_key,'life.browser',case when outcome='done' then grant_id else null end,
      'browser_read',p_op,case when outcome='budget_exceeded' then 'rate_limited' else outcome end,null);
    if is_personal then
      insert into lemma_life.cobrowse_capture_access(user_id,request_key,capture_id,auth_session_id)
        values(p_owner,p_request_key,personal.id,p_auth_session);
    end if;
  end if;
  if outcome <> 'done' then return jsonb_build_object('code',outcome)||case when gone then '{"details":{"gone":true}}'::jsonb else '{}'::jsonb end; end if;
  if is_personal then return jsonb_build_object('personal',projected); end if;
  result := jsonb_build_object('value',projected||flags);
  if p_op='capture' and i.image is not null then result:=result||jsonb_build_object('image_base64',replace(encode(i.image,'base64'),chr(10),'')); end if;
  return result;
end
$$;
revoke all on function lemma_life.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function lemma_life.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

-- PostgREST's existing service client uses the public schema. Narrow wrappers
-- forward exactly the same arguments; the private schema remains unexposed.
create function public.private_companion_put(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text,
  p_id uuid,p_kind text,p_payload jsonb,p_image bytea)
returns boolean language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_put(p_owner,p_auth_session,p_session,p_device,p_generation,p_attachment_version,
    p_key,p_result_sha256,p_tab_ref,p_id,p_kind,p_payload,p_image)
$$;
revoke all on function public.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) from public, anon, authenticated;
grant execute on function public.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) to service_role;
create function public.private_companion_close(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text)
returns integer language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_close(p_owner,p_auth_session,p_session,p_device,p_generation,p_attachment_version,p_key,p_result_sha256,p_tab_ref)
$$;
revoke all on function public.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) from public, anon, authenticated;
grant execute on function public.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) to service_role;
create function public.private_companion_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_args jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_read(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_op,p_args)
$$;
revoke all on function public.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

create function lemma_life.private_companion_stop()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.enabled or new.generation is distinct from old.generation then
    delete from lemma_life.private_companion_items where owner_id=new.user_id;
    delete from lemma_life.private_companion_closures where owner_id=new.user_id;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.private_companion_stop() from public, anon, authenticated, service_role;
create trigger private_companion_stop after update of enabled,generation on public.life_policy
  for each row execute function lemma_life.private_companion_stop();

create function lemma_life.private_companion_grant_revoke()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' then
    if new.revoked_at is null or new.revoked_at is not distinct from old.revoked_at then return new; end if;
  end if;
  delete from lemma_life.private_companion_items c using lemma_life.private_companion_items i
    where (c.owner_id,c.session_id)=(i.owner_id,i.session_id) and i.owner_id=old.user_id
      and old.id in (i.attached_grant_id,i.claimed_grant_id);
  return old;
end
$$;
revoke all on function lemma_life.private_companion_grant_revoke() from public, anon, authenticated, service_role;
create trigger private_companion_grant_revoke after update of revoked_at or delete on public.life_grants
  for each row execute function lemma_life.private_companion_grant_revoke();

create function lemma_life.sweep_private_companion()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from lemma_life.private_companion_items i where not lemma_life.private_companion_current(i);
  delete from lemma_life.private_companion_closures where cutoff < clock_timestamp()-interval '5 minutes';
end
$$;
revoke all on function lemma_life.sweep_private_companion() from public, anon, authenticated;
grant execute on function lemma_life.sweep_private_companion() to service_role;
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lemma-life-private-companion','* * * * *','select lemma_life.sweep_private_companion()');
  end if;
end
$$;
))
);
alter table lemma_life.private_companion_audit enable row level security;

-- There is no trusted public-suffix resolver in this migration. A signed
-- asserted domain is NOT sufficient to persist arbitrary subdomain text.
-- Only record the conservative two-label projection for known single-label
-- public suffixes; unknown suffixes and absent sites remain NULL.
create function lemma_life.private_companion_audit_domain(p_domain text)
returns text language sql immutable security definer set search_path = '' as $$
  select case when p_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.](com|org|net|edu|gov|invalid)$'
    then p_domain else null end
$$;
revoke all on function lemma_life.private_companion_audit_domain(text) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_log(p_owner uuid,p_kind text,p_operation text,p_outcome text,p_domain text)
returns void language sql security definer set search_path = '' as $$
  insert into lemma_life.private_companion_audit(owner_id,kind,operation,outcome,site_domain)
  select p_owner,case when p_kind in ('owner_message','handoff_turn','capture','captures','private_close') then p_kind else 'unknown' end,
    p_operation,p_outcome,lemma_life.private_companion_audit_domain(p_domain)
  where exists(select 1 from auth.users u where u.id=p_owner)
$$;
revoke all on function lemma_life.private_companion_log(uuid,text,text,text,text) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_current(i lemma_life.private_companion_items)
returns boolean language sql security definer set search_path = '' as $$
  select i.expires_at > clock_timestamp()
    and exists(select 1 from public.life_policy p where p.user_id=i.owner_id and p.enabled and p.generation=i.generation)
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=i.owner_id)
    and exists(select 1 from public.life_device_keys k join public.app_devices d
      on (d.user_id,d.id)=(k.user_id,k.app_device_id)
      where (k.user_id,k.app_device_id,k.id,k.purpose,d.platform)=(i.owner_id,i.device_id,i.device_key_id,'device','android')
        and k.revoked_at is null)
    and not exists(select 1 from public.life_browser_sessions s where (s.user_id,s.id)=(i.owner_id,i.session_id)
      and ((s.device_id,s.device_key_id,s.generation) is distinct from (i.device_id,i.device_key_id,i.generation)
        or s.mode <> 'drive' or s.state not in ('active','waiting_for_chat')
        or s.ended_at is not null or s.expires_at <= clock_timestamp()))
    and (i.attached_grant_id is null or exists(select 1 from public.life_grants g
      where (g.user_id,g.id,g.generation,g.scope)=(i.owner_id,i.attached_grant_id,i.generation,'life.browser')
        and g.revoked_at is null and g.expires_at > clock_timestamp()))
$$;
revoke all on function lemma_life.private_companion_current(lemma_life.private_companion_items) from public, anon, authenticated, service_role;

create function lemma_life.private_companion_put(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text,
  p_id uuid,p_kind text,p_payload jsonb,p_image bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  binding lemma_life.browser_bindings;
  content jsonb;
  sent_at timestamptz;
  at_time timestamptz := clock_timestamp();
  inserted boolean;
  site text;
  capture_kinds jsonb := '[]';
  ref text;
begin
  if current_setting('role',true) is distinct from 'service_role' then return false; end if;
  select * into ctx from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device);
  if not found or ctx.generation is distinct from p_generation or ctx.attachment_version is distinct from p_attachment_version
    or ctx.key_id is distinct from p_key or p_key is null or octet_length(p_result_sha256) is distinct from 32
    or exists(select 1 from public.life_browser_sessions s where (s.user_id,s.id)=(p_owner,p_session) and s.mode <> 'drive') then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
  end if;
  content := p_payload->'content';
  sent_at := lemma_life.cobrowse_time(p_payload->>'sent_at');
  site := p_payload->>'site_domain';
  if p_id is null or (p_kind in ('owner_message','handoff_turn','capture')) is not true
    or (p_tab_ref ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') is not true
    or jsonb_typeof(p_payload) is distinct from 'object'
    or p_payload - array['content','sent_at','site_domain','code'] <> '{}'::jsonb
    or octet_length(p_payload::text) > 8192 or jsonb_typeof(content) is distinct from 'object'
    or sent_at is null or sent_at < at_time-interval '5 minutes' or sent_at > at_time+interval '1 minute'
    or exists(select 1 from lemma_life.private_companion_closures c
      where (c.owner_id,c.session_id)=(p_owner,p_session) and c.tab_ref in ('',p_tab_ref) and sent_at<=c.cutoff)
    or exists(select 1 from lemma_life.private_companion_items i where (i.owner_id,i.session_id)=(p_owner,p_session)
      and (i.device_id,i.device_key_id,i.generation) is distinct from (p_device,ctx.device_key_id,p_generation))
    or (p_kind <> 'handoff_turn' and p_payload ? 'code')
    or (p_kind <> 'capture' and p_image is not null) then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
  end if;
  if p_attachment_version is not null then
    select checked.* into binding from lemma_life.browser_bindings b
      join public.life_clients a on (a.user_id,a.id)=(b.user_id,b.client_id)
      join auth.sessions s on (s.user_id,s.oauth_client_id)=(a.user_id,a.oauth_client_id)
      cross join lateral lemma_life.cobrowse_attached_binding(p_owner,a.id,a.oauth_client_id,s.id,p_session) checked
      where (b.user_id,b.session_id,b.attachment_version)=(p_owner,p_session,p_attachment_version)
        and checked.scope='life.browser' and checked.grant_id=b.grant_id
      limit 1;
    if binding.grant_id is null then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
    end if;
  elsif p_kind='owner_message' then
    perform lemma_life.private_companion_log(p_owner,p_kind,'put','denied',null); return false;
  end if;
  if p_kind='capture' then
    -- The durable and live capture namespaces cannot overlap at admission.
    if exists(select 1 from public.life_owner_captures c where c.id=p_id) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    if content->'private' is distinct from 'true'::jsonb or content->>'capture_id' is distinct from p_id::text
      or content->>'session_id' is distinct from p_session::text or content->>'tab_ref' is distinct from p_tab_ref
      or (content ? 'image') is distinct from (p_image is not null)
      or (p_image is not null and (content#>>'{image,mime}' is distinct from 'image/jpeg'
        or (content->'image') ? 'blob' or content#>>'{image,bytes}' is distinct from octet_length(p_image)::text
        or octet_length(p_image) not between 4 and 1000000
        or substring(p_image from 1 for 2) <> decode('ffd8','hex')
        or substring(p_image from octet_length(p_image)-1 for 2) <> decode('ffd9','hex'))) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
  else
    if jsonb_typeof(content->'capture_ids') is distinct from 'array'
      or (p_kind='owner_message' and (jsonb_typeof(content->'text') is distinct from 'string'
        or length(content->>'text') not between 1 and 2000 or content-array['text','capture_ids']<>'{}'::jsonb))
      or (p_kind='handoff_turn' and (content->>'turn_id' is distinct from p_id::text
        or content->>'sent_at' is distinct from p_payload->>'sent_at'
        or (p_payload->>'code' ~ '^[IO01][A-HJ-NP-Z2-9]{2}-[A-HJ-NP-Z2-9]{3}$') is not true
        or jsonb_typeof(content->'question') is distinct from 'string'
        or length(content->>'question') not between 1 and 2000
        or content-array['turn_id','sent_at','question','capture_ids','url','title']<>'{}'::jsonb)) then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    if jsonb_array_length(content->'capture_ids') > case when p_kind='owner_message' then 4 else 12 end
      or exists(select 1 from jsonb_array_elements_text(content->'capture_ids') x(id)
        where pg_input_is_valid(x.id,'uuid') is not true)
      or (select count(distinct x.id) from jsonb_array_elements_text(content->'capture_ids') x(id))
        <> jsonb_array_length(content->'capture_ids') then
      perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
    end if;
    -- Classify at upload, not at read. A missing Private capture can never
    -- subsequently become Personal, even if a durable ID happens to collide.
    for ref in select x.id from jsonb_array_elements_text(content->'capture_ids') with ordinality x(id,n) order by x.n loop
      if exists(select 1 from lemma_life.private_companion_items c
          where (c.owner_id,c.session_id,c.device_id,c.generation,c.kind)=(p_owner,p_session,p_device,p_generation,'capture')
            and c.id::text=ref and c.attachment_version is not distinct from p_attachment_version
            and lemma_life.private_companion_current(c)) then
        ref_kinds:=ref_kinds||'["private"]'::jsonb;
      elsif p_kind='handoff_turn'
        and not exists(select 1 from lemma_life.private_companion_items c where (c.owner_id,c.id)=(p_owner,ref::uuid))
        and exists(select 1 from public.life_owner_captures c
          where (c.owner_id,c.session_id,c.id)=(p_owner,p_session,ref::uuid)
            and c.attachment_version is not distinct from p_attachment_version
            and (c.pinned or c.expires_at>clock_timestamp())
            and lemma_life.cobrowse_upload_is_current(p_owner,p_session)) then
        ref_kinds:=ref_kinds||'["personal"]'::jsonb;
      else
        perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
      end if;
    end loop;
  end if;
  -- No overwrite or TTL refresh on retries; a conflicting code or ID fails.
  insert into lemma_life.private_companion_items(owner_id,session_id,device_id,device_key_id,generation,attachment_version,
    attached_grant_id,tab_ref,id,kind,payload,image,upload_sha256,created_at,expires_at,capture_kinds)
  values(p_owner,p_session,p_device,ctx.device_key_id,p_generation,p_attachment_version,binding.grant_id,p_tab_ref,
    p_id,p_kind,p_payload,p_image,p_result_sha256,at_time,at_time+interval '30 minutes',capture_kinds)
  on conflict do nothing;
  inserted := found;
  if not inserted then
    select exists(select 1 from lemma_life.private_companion_items i
      where (i.owner_id,i.id,i.session_id,i.device_id,i.generation,i.tab_ref,i.kind,i.upload_sha256)=
        (p_owner,p_id,p_session,p_device,p_generation,p_tab_ref,p_kind,p_result_sha256)
        and i.attachment_version is not distinct from p_attachment_version and lemma_life.private_companion_current(i)
        and i.payload=p_payload and i.image is not distinct from p_image and i.capture_kinds=capture_kinds) into inserted;
  end if;
  perform lemma_life.private_companion_log(p_owner,p_kind,'put',case when inserted then 'done' else 'refused' end,
    case when inserted then site else null end);
  return inserted;
exception when check_violation or invalid_text_representation or data_exception then
  perform lemma_life.private_companion_log(p_owner,p_kind,'put','refused',null); return false;
end
$$;
revoke all on function lemma_life.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea)
  from public, anon, authenticated;
grant execute on function lemma_life.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) to service_role;

create function lemma_life.private_companion_close(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  i lemma_life.private_companion_items;
  n integer := 0;
begin
  if current_setting('role',true) is distinct from 'service_role' then return -1; end if;
  select * into ctx from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device);
  if not found or ctx.generation is distinct from p_generation or ctx.attachment_version is distinct from p_attachment_version
    or ctx.key_id is distinct from p_key or p_key is null or octet_length(p_result_sha256) is distinct from 32
    or (p_tab_ref is not null and p_tab_ref !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$')
    or exists(select 1 from lemma_life.private_companion_items c where (c.owner_id,c.session_id)=(p_owner,p_session)
      and (c.device_id,c.device_key_id,c.generation) is distinct from (p_device,ctx.device_key_id,p_generation)) then
    perform lemma_life.private_companion_log(p_owner,'private_close','close','denied',null); return -1;
  end if;
  insert into lemma_life.private_companion_closures(owner_id,session_id,tab_ref,cutoff)
    values(p_owner,p_session,coalesce(p_tab_ref,''),clock_timestamp()+interval '1 minute')
    on conflict(owner_id,session_id,tab_ref) do update set cutoff=greatest(private_companion_closures.cutoff,excluded.cutoff);
  for i in delete from lemma_life.private_companion_items c where (c.owner_id,c.session_id,c.device_id,c.generation)=
    (p_owner,p_session,p_device,p_generation) and (p_tab_ref is null or c.tab_ref=p_tab_ref) returning c.* loop
    n := n+1;
    perform lemma_life.private_companion_log(p_owner,'private_close','close','done',i.payload->>'site_domain');
  end loop;
  if n=0 then perform lemma_life.private_companion_log(p_owner,'private_close','close','done',null); end if;
  return n;
end
$$;
revoke all on function lemma_life.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) from public, anon, authenticated;
grant execute on function lemma_life.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) to service_role;

create function lemma_life.private_companion_grant(i lemma_life.private_companion_items,a public.life_clients,p_auth_session uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  binding lemma_life.browser_bindings;
  result uuid;
begin
  if i.owner_id is distinct from a.user_id or not lemma_life.private_companion_current(i) then return null; end if;
  if i.attachment_version is not null then
    binding := lemma_life.cobrowse_attached_binding(a.user_id,a.id,a.oauth_client_id,p_auth_session,i.session_id);
    if binding.scope='life.browser' and binding.attachment_version=i.attachment_version and binding.grant_id=i.attached_grant_id then
      return binding.grant_id;
    end if;
    return null;
  end if;
  if i.kind <> 'capture' then return null; end if;
  select t.claimed_grant_id into result from lemma_life.private_companion_items t
    where (t.owner_id,t.session_id,t.device_id,t.generation,t.kind)=(i.owner_id,i.session_id,i.device_id,i.generation,'handoff_turn')
      and t.attachment_version is null and (t.claimed_client_id,t.claimed_auth_session)=(a.id,p_auth_session)
      and exists(select 1 from jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where x.id=i.id::text and t.capture_kinds->>((x.n-1)::integer)='private')
      and lemma_life.private_companion_current(t)
      and lemma_life.grant_allows(a.user_id,a.id,t.claimed_grant_id,'life.browser',a.oauth_client_id,p_auth_session)
    limit 1;
  return result;
end
$$;
revoke all on function lemma_life.private_companion_grant(lemma_life.private_companion_items,public.life_clients,uuid)
  from public, anon, authenticated, service_role;

create function lemma_life.private_companion_wire(i lemma_life.private_companion_items,p_image boolean)
returns jsonb language sql security definer set search_path = '' as $$
  select case when i.kind='capture' then
    (case when p_image then i.payload->'content' else (i.payload->'content')-'image' end)
      || jsonb_build_object('created_at',lemma_life.cobrowse_wire_time(i.created_at),'expires_at',lemma_life.cobrowse_wire_time(i.expires_at))
    else (i.payload->'content') || jsonb_build_object('id',i.id,'created_at',lemma_life.cobrowse_wire_time(i.created_at)) end
    || '{"private":true,"live_only":true}'::jsonb
$$;
revoke all on function lemma_life.private_companion_wire(lemma_life.private_companion_items,boolean)
  from public, anon, authenticated, service_role;

create function lemma_life.private_companion_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  i lemma_life.private_companion_items;
  grant_id uuid;
  outcome text := 'refused';
  flags constant jsonb := '{"private":true,"live_only":true}';
  projected jsonb;
  result jsonb;
  captures jsonb := '[]';
  messages jsonb := '[]';
  since_at timestamptz;
  last_at timestamptz;
  n integer := 0;
  more boolean := false;
  audit_kind text;
  handoff lemma_life.private_companion_items;
  personal public.life_owner_captures;
  original_use public.life_grant_uses;
  ordinal integer;
  pos integer := 0;
  total integer;
  ref uuid;
  privacy text;
  cursor_at timestamptz;
  entry jsonb;
  is_personal boolean := false;
begin
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  audit_kind := case when p_op='turn' then 'handoff_turn' else p_op end;
  perform 1 from public.life_policy p where p.user_id=p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null or actor.status is distinct from 'active' or p_request_key is null
    or exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner) then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','denied',null); return '{"code":"denied"}';
  end if;
  select u.* into original_use from public.life_grant_uses u where (u.user_id,u.request_key)=(p_owner,p_request_key);
  if found and (p_op<>'capture' or original_use.client_id<>actor.id or not exists(
    select 1 from lemma_life.cobrowse_capture_access ca where (ca.user_id,ca.request_key,ca.auth_session_id,ca.capture_id::text)
      =(p_owner,p_request_key,p_auth_session,lower(p_args->>'capture_id')))) then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
  end if;
  if jsonb_typeof(p_args) is distinct from 'object' or (p_op in ('capture','captures','turn')) is not true then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
  end if;
  if p_op='turn' then
    if p_args-'code'<>'{}'::jsonb or (p_args->>'code' ~ '^[A-Z0-9]{3}-[A-Z0-9]{3}$') is not true then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    if p_args->>'code' !~ '^[IO01]' then return '{"miss":true}'; end if;
    grant_id := lemma_life.mcp_grant(actor,'life.browser',p_auth_session);
    if grant_id is null then outcome := 'denied';
    elsif not lemma_life.cobrowse_take_turn_attempt(p_owner,clock_timestamp()) then outcome := 'budget_exceeded';
    else
      select c.* into i from lemma_life.private_companion_items c
        where c.owner_id=p_owner and c.kind='handoff_turn' and c.payload->>'code'=p_args->>'code'
          and c.claimed_client_id is null and lemma_life.private_companion_current(c);
      if found and (i.attachment_version is null or lemma_life.private_companion_grant(i,actor,p_auth_session) is not null) then
        if i.attachment_version is not null then grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session); end if;
        -- Reserve a disjoint timestamp range for opaque turn cursors. The
        -- existing since input remains a date-time, including after close.
        select greatest(clock_timestamp()+interval '7000 years',max(c.page_base)+interval '1 second')
          into cursor_at from lemma_life.private_companion_items c where c.owner_id=p_owner;
        update lemma_life.private_companion_items c set claimed_client_id=actor.id,claimed_auth_session=p_auth_session,claimed_grant_id=grant_id,
          page_base=cursor_at
          where (c.owner_id,c.id)=(i.owner_id,i.id);
        projected := jsonb_build_object('turn',((i.payload->'content')-array['turn_id','sent_at']) || flags ||
          jsonb_build_object('code',i.payload->>'code','state','claimed','expires_at',lemma_life.cobrowse_wire_time(i.expires_at)));
        outcome := 'done';
      end if;
    end if;
  elsif p_op='capture' then
    if p_args-'capture_id'<>'{}'::jsonb or pg_input_is_valid(p_args->>'capture_id','uuid') is not true then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    select c.* into i from lemma_life.private_companion_items c where (c.owner_id,c.id,c.kind)=(p_owner,(p_args->>'capture_id')::uuid,'capture');
    if found then
      grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session);
      if grant_id is not null then
        projected := jsonb_build_object('capture',lemma_life.private_companion_wire(i,true));
        outcome := 'done';
      end if;
    else
      -- A known Private reference remains gone after deletion; never route
      -- such a reference to the durable capture reader.
      if exists(select 1 from lemma_life.private_companion_items t
        cross join lateral jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where t.owner_id=p_owner and t.kind='handoff_turn' and x.id=lower(p_args->>'capture_id')
          and t.capture_kinds->>((x.n-1)::integer)='private') then
        perform lemma_life.private_companion_log(p_owner,'capture','read','refused',null);
        return '{"code":"refused"}';
      end if;
      select t.* into handoff from lemma_life.private_companion_items t
        cross join lateral jsonb_array_elements_text(t.payload#>'{content,capture_ids}') with ordinality x(id,n)
        where t.owner_id=p_owner and t.kind='handoff_turn' and x.id=lower(p_args->>'capture_id')
          and t.capture_kinds->>((x.n-1)::integer)='personal'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session)
        order by t.page_base desc limit 1;
      if found then
        select c.* into personal from public.life_owner_captures c
          where (c.owner_id,c.session_id,c.id)=(p_owner,handoff.session_id,(p_args->>'capture_id')::uuid)
            and (c.pinned or c.expires_at>clock_timestamp()) and lemma_life.cobrowse_upload_is_current(p_owner,c.session_id);
        if found then
          grant_id:=handoff.claimed_grant_id;
          is_personal:=true;
          projected:=jsonb_build_object('capture',lemma_life.cobrowse_capture_wire(personal,true),'untrusted',true);
          outcome:='done';
        end if;
      elsif exists(select 1 from public.life_owner_captures c where (c.owner_id,c.id)=(p_owner,(p_args->>'capture_id')::uuid)) then
        return '{"miss":true}'; -- positively identified Personal capture only
      end if;
    end if;
  else
    since_at := lemma_life.cobrowse_time(p_args->>'since');
    if p_args-'since'<>'{}'::jsonb or (p_args ? 'since' and since_at is null) then
      perform lemma_life.private_companion_log(p_owner,audit_kind,'read','refused',null); return '{"code":"refused"}';
    end if;
    -- First page selects the sole/latest claimed live turn; continuation is
    -- bound to that exact turn, even if another turn is claimed meanwhile.
    if since_at>=timestamptz '9000-01-01' then
      select t.* into handoff from lemma_life.private_companion_items t
        where t.owner_id=p_owner and t.kind='handoff_turn' and t.page_base<=since_at
          and since_at<=t.page_base+interval '12 microseconds'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session);
      if not found then
        perform lemma_life.private_companion_log(p_owner,'captures','read','refused',null);
        return '{"code":"refused"}';
      end if;
      pos:=round(extract(epoch from since_at-handoff.page_base)*1000000)::integer;
    elsif since_at is null then
      select t.* into handoff from lemma_life.private_companion_items t
        where t.owner_id=p_owner and t.kind='handoff_turn'
          and (t.claimed_client_id,t.claimed_auth_session)=(actor.id,p_auth_session)
          and lemma_life.private_companion_current(t)
          and lemma_life.grant_allows(p_owner,actor.id,t.claimed_grant_id,'life.browser',actor.oauth_client_id,p_auth_session)
        order by t.page_base desc limit 1;
    end if;
    if handoff.id is not null then
      grant_id:=handoff.claimed_grant_id;
      total:=jsonb_array_length(handoff.payload#>'{content,capture_ids}');
      if pos>total then return '{"code":"refused"}'; end if;
      -- The ordinal, not the number of extant items, advances the page.
      -- Keep the missing item's original slot; no alternate-store lookup.
      for ordinal in pos+1..least(pos+4,total) loop
        ref:=(handoff.payload#>'{content,capture_ids}'->>(ordinal-1))::uuid;
        privacy:=handoff.capture_kinds->>(ordinal-1);
        entry:=null;
        if privacy='private' then
          select c.* into i from lemma_life.private_companion_items c
            where (c.owner_id,c.session_id,c.id,c.kind)=(p_owner,handoff.session_id,ref,'capture')
              and lemma_life.private_companion_grant(c,actor,p_auth_session) is not null;
          if found then
            entry:=lemma_life.private_companion_wire(i,false);
            perform lemma_life.private_companion_log(p_owner,'capture','read','done',i.payload->>'site_domain');
          else
            entry:=jsonb_build_object('capture_id',ref,'private',true,'live_only',true,'gone',true);
            perform lemma_life.private_companion_log(p_owner,'capture','read','refused',null);
          end if;
        elsif privacy='personal' then
          select c.* into personal from public.life_owner_captures c
            where (c.owner_id,c.session_id,c.id)=(p_owner,handoff.session_id,ref)
              and (c.pinned or c.expires_at>clock_timestamp()) and lemma_life.cobrowse_upload_is_current(p_owner,c.session_id);
          if found then entry:=lemma_life.cobrowse_capture_wire(personal,false);
          else entry:=jsonb_build_object('capture_id',ref,'private',false,'gone',true); end if;
        else return '{"code":"refused"}'; end if;
        captures:=captures||jsonb_build_array(entry);
        pos:=ordinal;
      end loop;
      projected:=jsonb_build_object('captures',captures,'messages','[]'::jsonb,
        'since',lemma_life.cobrowse_wire_time(handoff.page_base+pos*interval '1 microsecond'),'has_more',pos<total);
      outcome:='done';
    else
    for i in select c.* from lemma_life.private_companion_items c
      where c.owner_id=p_owner and c.kind in ('capture','owner_message') and c.created_at>coalesce(since_at,'-infinity')
        and lemma_life.private_companion_grant(c,actor,p_auth_session) is not null
      order by c.created_at,c.id limit 51 loop
      if n=50 then more:=true; exit; end if;
      grant_id := lemma_life.private_companion_grant(i,actor,p_auth_session);
      if grant_id is null then continue; end if;
      n:=n+1; last_at:=i.created_at;
      if i.kind='capture' then captures:=captures||jsonb_build_array(lemma_life.private_companion_wire(i,false));
      else messages:=messages||jsonb_build_array(lemma_life.private_companion_wire(i,false)); end if;
      perform lemma_life.private_companion_log(p_owner,i.kind,'read','done',i.payload->>'site_domain');
    end loop;
    if n=0 then return '{"miss":true}'; end if;
    projected := jsonb_build_object('captures',captures,'messages',messages,'since',lemma_life.cobrowse_wire_time(last_at),'has_more',more);
    outcome := 'done';
    end if;
  end if;
  if p_op<>'captures' then
    perform lemma_life.private_companion_log(p_owner,audit_kind,'read',outcome,case when outcome='done' then i.payload->>'site_domain' else null end);
  end if;
  if original_use.request_key is not null then
    if not is_personal or grant_id is distinct from original_use.grant_id then return '{"code":"refused"}'; end if;
  else
    perform lemma_life.cobrowse_receipt(actor,p_request_key,'life.browser',case when outcome='done' then grant_id else null end,
      'browser_read',p_op,case when outcome='budget_exceeded' then 'rate_limited' else outcome end,null);
    if is_personal then
      insert into lemma_life.cobrowse_capture_access(user_id,request_key,capture_id,auth_session_id)
        values(p_owner,p_request_key,personal.id,p_auth_session);
    end if;
  end if;
  if outcome <> 'done' then return jsonb_build_object('code',outcome); end if;
  if is_personal then return jsonb_build_object('personal',projected); end if;
  result := jsonb_build_object('value',projected||flags);
  if p_op='capture' and i.image is not null then result:=result||jsonb_build_object('image_base64',replace(encode(i.image,'base64'),chr(10),'')); end if;
  return result;
end
$$;
revoke all on function lemma_life.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function lemma_life.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

-- PostgREST's existing service client uses the public schema. Narrow wrappers
-- forward exactly the same arguments; the private schema remains unexposed.
create function public.private_companion_put(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text,
  p_id uuid,p_kind text,p_payload jsonb,p_image bytea)
returns boolean language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_put(p_owner,p_auth_session,p_session,p_device,p_generation,p_attachment_version,
    p_key,p_result_sha256,p_tab_ref,p_id,p_kind,p_payload,p_image)
$$;
revoke all on function public.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) from public, anon, authenticated;
grant execute on function public.private_companion_put(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text,jsonb,bytea) to service_role;
create function public.private_companion_close(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text)
returns integer language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_close(p_owner,p_auth_session,p_session,p_device,p_generation,p_attachment_version,p_key,p_result_sha256,p_tab_ref)
$$;
revoke all on function public.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) from public, anon, authenticated;
grant execute on function public.private_companion_close(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text) to service_role;
create function public.private_companion_read(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_args jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select lemma_life.private_companion_read(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_op,p_args)
$$;
revoke all on function public.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.private_companion_read(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

create function lemma_life.private_companion_stop()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.enabled or new.generation is distinct from old.generation then
    delete from lemma_life.private_companion_items where owner_id=new.user_id;
    delete from lemma_life.private_companion_closures where owner_id=new.user_id;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.private_companion_stop() from public, anon, authenticated, service_role;
create trigger private_companion_stop after update of enabled,generation on public.life_policy
  for each row execute function lemma_life.private_companion_stop();

create function lemma_life.private_companion_grant_revoke()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' then
    if new.revoked_at is null or new.revoked_at is not distinct from old.revoked_at then return new; end if;
  end if;
  delete from lemma_life.private_companion_items c using lemma_life.private_companion_items i
    where (c.owner_id,c.session_id)=(i.owner_id,i.session_id) and i.owner_id=old.user_id
      and old.id in (i.attached_grant_id,i.claimed_grant_id);
  return old;
end
$$;
revoke all on function lemma_life.private_companion_grant_revoke() from public, anon, authenticated, service_role;
create trigger private_companion_grant_revoke after update of revoked_at or delete on public.life_grants
  for each row execute function lemma_life.private_companion_grant_revoke();

create function lemma_life.sweep_private_companion()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from lemma_life.private_companion_items i where not lemma_life.private_companion_current(i);
  delete from lemma_life.private_companion_closures where cutoff < clock_timestamp()-interval '5 minutes';
end
$$;
revoke all on function lemma_life.sweep_private_companion() from public, anon, authenticated;
grant execute on function lemma_life.sweep_private_companion() to service_role;
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lemma-life-private-companion','* * * * *','select lemma_life.sweep_private_companion()');
  end if;
end
$$;
