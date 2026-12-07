-- Site access state survives the short-lived OS-L18 transport rows.
create function lemma_life.site_access_exact_origin(p_origin text)
returns boolean language sql immutable strict set search_path = '' as $$
  select p_origin collate pg_catalog."C" ~
    '^https://(?=[a-z0-9.-]{1,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
    and p_origin !~ ':443$' and p_origin !~ '[[:space:][:cntrl:]]'
$$;
revoke all on function lemma_life.site_access_exact_origin(text) from public, anon, authenticated, service_role;

create table public.life_site_grants (
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id text not null check (grant_id collate pg_catalog."C" ~ '^[a-z0-9_-]{1,64}$'),
  origin text not null check (lemma_life.site_access_exact_origin(origin)),
  phone_id uuid not null,
  session_id uuid,
  level text not null check (level in ('read-only','everyday')),
  duration text not null check (duration in ('session','until-revoked')),
  granted_at timestamptz not null check (isfinite(granted_at)),
  expires_at timestamptz not null check (isfinite(expires_at) and expires_at > granted_at),
  revoked_at timestamptz check (isfinite(revoked_at) and revoked_at >= granted_at),
  revoked_from text check (revoked_from in ('phone','web','ipad')),
  signed_statement text not null check (octet_length(signed_statement) between 1 and 1024),
  rules_signature text not null check (octet_length(rules_signature) between 12 and 96),
  approval_signature text not null check (octet_length(approval_signature) between 12 and 96),
  rules_key_id text not null check (rules_key_id ~ '^[0-9a-f]{64}$'),
  approval_key_id text not null check (approval_key_id ~ '^[0-9a-f]{64}$'),
  primary key (user_id,grant_id),
  check ((duration = 'session') = (session_id is not null)),
  check ((duration = 'session' and expires_at <= granted_at + interval '24 hours') or
    (duration = 'until-revoked' and expires_at = '9999-12-31 23:59:59+00')),
  check ((revoked_at is null) = (revoked_from is null))
);
create index life_site_grants_owner_origin on public.life_site_grants(user_id,origin,granted_at desc);
alter table public.life_site_grants enable row level security;
revoke insert, update, delete, truncate on table public.life_site_grants from anon, authenticated;
revoke references, trigger on table public.life_site_grants from authenticated;
revoke all on table public.life_site_grants from public, anon, service_role;
grant select on table public.life_site_grants to authenticated;
create policy life_site_grants_owner_read on public.life_site_grants for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

create table lemma_life.site_access_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  request_id uuid not null,
  request_key uuid not null,
  command_id uuid not null,
  session_id uuid not null,
  auth_session_id uuid not null,
  attachment_version bigint not null,
  origin text not null check (lemma_life.site_access_exact_origin(origin)),
  args_digest bytea not null check (octet_length(args_digest) = 32),
  requested_at timestamptz not null,
  deadline_at timestamptz not null,
  answer jsonb,
  answered_at timestamptz,
  delivered_at timestamptz,
  primary key (user_id,client_id,request_id),
  unique (user_id,command_id),
  check ((answer is null) = (answered_at is null)),
  check (delivered_at is null or answered_at is not null)
);
alter table lemma_life.site_access_requests enable row level security;
create index life_site_access_requests_timeout on lemma_life.site_access_requests(deadline_at,user_id) where answer is null;

create table lemma_life.site_access_revocations (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  batch_id uuid not null,
  grant_id text,
  origin text not null check (lemma_life.site_access_exact_origin(origin)),
  phone_id uuid,
  command_id uuid,
  revoked_at timestamptz not null check (isfinite(revoked_at)),
  revoked_from text not null check (revoked_from in ('phone','web','ipad')),
  confirmed_at timestamptz check (isfinite(confirmed_at)),
  result_sha256 bytea check (octet_length(result_sha256) = 32),
  signature bytea check (lemma_life.is_a5_result_signature(signature)),
  primary key (user_id,id),
  unique nulls not distinct (user_id,origin,grant_id),
  unique (user_id,command_id),
  foreign key (user_id,grant_id) references public.life_site_grants(user_id,grant_id) on delete cascade,
  check ((confirmed_at is null) = (result_sha256 is null) and (confirmed_at is null) = (signature is null))
);
alter table lemma_life.site_access_revocations enable row level security;
create index life_site_access_revocations_pending on lemma_life.site_access_revocations(user_id,phone_id)
  where confirmed_at is null;
create index life_site_access_revocations_batch on lemma_life.site_access_revocations(user_id,batch_id);

create table lemma_life.site_access_audit (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  client_id uuid,
  session_id uuid,
  operation text not null check (operation in ('request','grant','refusal','revoke')),
  outcome text not null,
  origin text not null,
  source text not null,
  tool text not null,
  summary text not null,
  level text,
  duration text,
  revoked_from text,
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id,id)
);
alter table lemma_life.site_access_audit enable row level security;
create index life_site_access_audit_owner_time on lemma_life.site_access_audit(user_id,created_at desc,id);

create function lemma_life.site_access_grant_authority(p_owner uuid,p_phone uuid)
returns jsonb language sql set search_path = '' as $$
  select jsonb_build_object('rulesPublicKey',encode(r.public_key,'hex'),'rulesKeyId',r.key_id,
    'approvalPublicKey',encode(approval.point,'hex'),'approvalKeyId',lemma_life.compressed_p256_key_id(approval.point),
    'approvalEnrollmentId',a.id,'defaultsRevision',r.installed_defaults_revision)
  from public.app_devices d
  join public.life_device_keys r on (r.user_id,r.app_device_id) = (d.user_id,d.id)
  join public.app_device_approval_keys a on (a.user_id,a.device_id) = (d.user_id,d.id)
  cross join lateral (select decode(translate(substr(a.approval_key,8),'-_','+/'),'base64') as point) approval
  where (d.user_id,d.id,d.platform) = (p_owner,p_phone,'android') and r.purpose = 'rules' and r.revoked_at is null
    and a.retired_at is null and approval.point <> r.public_key
  for share of r,a
$$;
revoke all on function lemma_life.site_access_grant_authority(uuid,uuid) from public, anon, authenticated, service_role;

-- The rules editor already inventories site rows and their configured group membership.
create function lemma_life.site_access_installed(p_owner uuid)
returns table(origin text,level text,since timestamptz) language sql stable set search_path = '' as $$
  with inventory as (
    select s.origin,null::text as level,s.created_at from public.life_sites s where s.user_id = p_owner
    union all
    select unnest(g.sites),case lower(g.label) when 'reference' then 'read-only'
      when 'general' then 'everyday' when 'transaction' then 'transaction' end,g.created_at
    from public.life_site_groups g where g.user_id = p_owner
  )
  select i.origin,case when bool_or(i.level = 'read-only') then 'read-only'
    when bool_or(i.level = 'transaction') then 'transaction'
    when bool_or(i.level = 'everyday') then 'everyday' else 'read-only' end,min(i.created_at)
  from inventory i group by i.origin
$$;
revoke all on function lemma_life.site_access_installed(uuid) from public, anon, authenticated, service_role;
