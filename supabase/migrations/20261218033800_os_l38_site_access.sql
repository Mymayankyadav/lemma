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
  session_id text check (session_id collate pg_catalog."C" ~ '^[a-z0-9_-]{1,64}$'),
  level text not null check (level in ('read-only','everyday')),
  duration text not null check (duration in ('session','until-revoked')),
  granted_at timestamptz not null check (isfinite(granted_at)),
  mirrored_at timestamptz not null default clock_timestamp() check (isfinite(mirrored_at)),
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

set search_path = lemma_life, pg_catalog;
create table site_access_requests (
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

create table site_access_revocations (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  batch_id uuid not null,
  grant_id text,
  origin text not null check (lemma_life.site_access_exact_origin(origin)),
  phone_id uuid,
  revoked_at timestamptz not null check (isfinite(revoked_at)),
  revoked_from text not null check (revoked_from in ('phone','web','ipad')),
  confirmed_at timestamptz check (isfinite(confirmed_at)),
  primary key (user_id,id),
  foreign key (user_id,grant_id) references public.life_site_grants(user_id,grant_id) on delete cascade
);
alter table lemma_life.site_access_revocations enable row level security;
create unique index life_site_access_revoke_grant on lemma_life.site_access_revocations(user_id,grant_id) where grant_id is not null;
create unique index life_site_access_revoke_installed_pending on lemma_life.site_access_revocations(user_id,origin)
  where grant_id is null and confirmed_at is null;
create index life_site_access_revocations_batch on lemma_life.site_access_revocations(user_id,batch_id);

-- An installed-origin operation reaches every enrolled phone. Each signature
-- acknowledges only that phone, and the parent completes after all deliveries.
create table site_access_revoke_deliveries (
  user_id uuid not null,
  operation_id uuid not null,
  phone_id uuid not null,
  device_key_id uuid not null,
  retired_at timestamptz check (isfinite(retired_at)),
  command_id uuid,
  confirmed_at timestamptz check (isfinite(confirmed_at)),
  result_sha256 bytea check (octet_length(result_sha256) = 32),
  signature bytea check (lemma_life.is_a5_result_signature(signature)),
  primary key (user_id,operation_id,device_key_id),
  unique (user_id,command_id),
  foreign key (user_id,operation_id) references lemma_life.site_access_revocations(user_id,id) on delete cascade,
  check ((confirmed_at is null) = (result_sha256 is null) and (confirmed_at is null) = (signature is null))
);
alter table lemma_life.site_access_revoke_deliveries enable row level security;

create table site_access_syncs (
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_id uuid not null,
  rules_key_id uuid not null,
  rules_key_ref text not null,
  defaults_revision text not null check (defaults_revision ~ '^[0-9a-f]{64}$'),
  command_id uuid not null,
  requested_at timestamptz not null,
  received_at timestamptz,
  result_sha256 bytea check (octet_length(result_sha256) = 32),
  signature bytea check (lemma_life.is_a5_result_signature(signature)),
  primary key (user_id,phone_id),
  unique (user_id,command_id)
);
alter table lemma_life.site_access_syncs enable row level security;

create table site_access_inventory (
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_id uuid not null,
  origin text not null check (lemma_life.site_access_exact_origin(origin)),
  level text not null check (level in ('read-only','everyday','transaction')),
  since timestamptz not null check (isfinite(since)),
  observed_at timestamptz not null check (isfinite(observed_at)),
  defaults_revision text not null,
  primary key (user_id,phone_id,origin)
);
alter table lemma_life.site_access_inventory enable row level security;


create table site_access_audit (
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

revoke all on table site_access_requests,site_access_revocations,site_access_revoke_deliveries,
  site_access_syncs,site_access_inventory,site_access_audit from public,anon,authenticated,service_role;
reset search_path;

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

-- Only signed phone snapshots establish which origins are actually installed.
create function lemma_life.site_access_installed(p_owner uuid)
returns table(origin text,level text,since timestamptz) language sql stable set search_path = '' as $$
  select distinct on (i.origin) i.origin,i.level,i.since
  from lemma_life.site_access_inventory i
  join public.app_devices d on (d.user_id,d.id) = (i.user_id,i.phone_id) and d.platform = 'android'
  join public.life_device_keys r on (r.user_id,r.app_device_id,r.purpose) = (i.user_id,i.phone_id,'rules')
    and r.revoked_at is null and r.installed_defaults_revision = i.defaults_revision
  where i.user_id = p_owner
  order by i.origin,i.observed_at desc,i.phone_id
$$;
revoke all on function lemma_life.site_access_installed(uuid) from public, anon, authenticated, service_role;

-- A newer phone-approved rule can restore some access after an installed revoke.
create function lemma_life.site_access_restored(p_owner uuid,p_origin text,p_revoked_at timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from lemma_life.policy_edits e where e.user_id = p_owner and e.target_kind = 'site'
    and e.target = p_origin and e.created_at > p_revoked_at and e.applied and not e.unsigned and e.decision <> 'blocked'
    and lemma_life.rule_choice(p_owner,'site',p_origin,e.action_class,null)->>'decision' <> 'blocked')
$$;
revoke all on function lemma_life.site_access_restored(uuid,text,timestamptz) from public, anon, authenticated, service_role;
