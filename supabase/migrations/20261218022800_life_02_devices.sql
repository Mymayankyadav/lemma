create table public.life_device_keys (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  app_device_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  purpose text not null check (purpose in ('device', 'rules')),
  algorithm text not null default 'p256' check (algorithm = 'p256'),
  public_key bytea not null check (octet_length(public_key) = 33 and get_byte(public_key, 0) in (2, 3)),
  key_id text not null check (key_id ~ '^[a-f0-9]{64}$'),
  installed_defaults_revision text,
  created_at timestamptz not null default statement_timestamp(),
  revoked_at timestamptz check (revoked_at is null or isfinite(revoked_at)),
  primary key (user_id, id),
  unique (user_id, app_device_id, id),
  unique (user_id, public_key),
  foreign key (user_id, app_device_id) references public.app_devices(user_id, id) on delete cascade,
  check ((purpose = 'device' and installed_defaults_revision is null)
    or (purpose = 'rules' and installed_defaults_revision is not null
      and installed_defaults_revision ~ '^[a-f0-9]{64}$'))
);
create unique index life_device_keys_live_purpose on public.life_device_keys(user_id, app_device_id, purpose)
  where revoked_at is null;

-- A5 hashes the uncompressed DER SubjectPublicKeyInfo, even though enrollment
-- sends a compressed point. Recover Y over the P-256 field and check the root
-- before assembling the canonical named-curve SPKI.
create function lemma_life.compressed_p256_key_id(p_point bytea)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  field_prime constant numeric := 115792089210356248762697446949407573530086143415290314195533631308867097853951;
  curve_b constant numeric := 41058363725152142129326129780047268409114441015993725554835256314039467401291;
  point_prefix integer;
  point_x numeric := 0;
  point_y numeric := 1;
  curve_value numeric;
  power numeric;
  -- P-256's field prime is 3 mod 4, so this exponent yields a candidate square root.
  exponent numeric := pg_catalog.div(field_prime + 1, 4);
  y_bytes bytea := pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex');
begin
  if pg_catalog.octet_length(p_point) <> 33 then
    raise exception 'Invalid compressed P-256 key' using errcode = '22023';
  end if;
  point_prefix := pg_catalog.get_byte(p_point, 0);
  if point_prefix not in (2, 3) then
    raise exception 'Invalid compressed P-256 key' using errcode = '22023';
  end if;
  for byte_index in 1..32 loop
    point_x := point_x * 256 + pg_catalog.get_byte(p_point, byte_index);
  end loop;
  if point_x >= field_prime then
    raise exception 'Invalid P-256 coordinate' using errcode = '22023';
  end if;

  curve_value := pg_catalog.mod(point_x * point_x * point_x - 3 * point_x + curve_b, field_prime);
  if curve_value < 0 then
    curve_value := curve_value + field_prime;
  end if;
  power := curve_value;
  while exponent > 0 loop
    if pg_catalog.mod(exponent, 2) = 1 then
      point_y := pg_catalog.mod(point_y * power, field_prime);
    end if;
    power := pg_catalog.mod(power * power, field_prime);
    exponent := pg_catalog.div(exponent, 2);
  end loop;
  if pg_catalog.mod(point_y * point_y, field_prime) <> curve_value then
    raise exception 'P-256 point is off the curve' using errcode = '22023';
  end if;
  if pg_catalog.mod(point_y, 2) <> point_prefix - 2 then
    point_y := field_prime - point_y;
  end if;
  if point_y >= field_prime then
    raise exception 'Invalid P-256 coordinate' using errcode = '22023';
  end if;
  for byte_index in reverse 31..0 loop
    y_bytes := pg_catalog.set_byte(y_bytes, byte_index, pg_catalog.mod(point_y, 256)::integer);
    point_y := pg_catalog.div(point_y, 256);
  end loop;

  return pg_catalog.encode(pg_catalog.sha256(
    pg_catalog.decode('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex')
      || pg_catalog.substr(p_point, 2, 32) || y_bytes), 'hex');
end
$$;
revoke all on function lemma_life.compressed_p256_key_id(bytea) from public, anon, authenticated, service_role;

create function public.life_register_device_key(p_device_id uuid, p_purpose text, p_public_key text,
  p_installed_defaults_revision text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  device_label text;
  compressed_key bytea;
  enrolled_key public.life_device_keys%rowtype;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if p_purpose is null or p_purpose not in ('device', 'rules') then
    raise exception 'Invalid Life device key purpose' using errcode = '22023';
  end if;
  if (p_purpose = 'rules' and (p_installed_defaults_revision is null
      or p_installed_defaults_revision !~ '^[a-f0-9]{64}$'))
    or (p_purpose = 'device' and p_installed_defaults_revision is not null) then
    raise exception 'Invalid installed defaults revision for this key purpose' using errcode = '22023';
  end if;
  if p_public_key is null or p_public_key !~ '^p256v1:[A-Za-z0-9_-]{44}$' then
    raise exception 'Invalid p256v1 public key encoding' using errcode = '22023';
  end if;
  compressed_key := pg_catalog.decode(pg_catalog.translate(pg_catalog.substr(p_public_key, 8), '-_', '+/'), 'base64');

  -- The same app-device lock orders concurrent enrollments and explicit revocation.
  select d.label into device_label from public.app_devices d
    where (d.user_id, d.id) = (owner_id, p_device_id) for no key update;
  if not found then raise exception 'Life app device is unavailable' using errcode = '42501'; end if;
  select * into enrolled_key from public.life_device_keys
    where (user_id, app_device_id, purpose) = (owner_id, p_device_id, p_purpose) and revoked_at is null;
  if not found then
    insert into public.life_device_keys(user_id, app_device_id, label, purpose, public_key, key_id,
      installed_defaults_revision)
    values (owner_id, p_device_id, device_label, p_purpose, compressed_key,
      lemma_life.compressed_p256_key_id(compressed_key), p_installed_defaults_revision)
    returning * into enrolled_key;
  elsif enrolled_key.public_key <> compressed_key then
    raise exception 'Revoke the Life device before replacing its key' using errcode = '42501';
  elsif enrolled_key.installed_defaults_revision is distinct from p_installed_defaults_revision then
    update public.life_device_keys set installed_defaults_revision = p_installed_defaults_revision
      where (user_id, id) = (owner_id, enrolled_key.id) returning * into enrolled_key;
  end if;

  return pg_catalog.jsonb_build_object('id', enrolled_key.id, 'device_id', enrolled_key.app_device_id,
    'purpose', enrolled_key.purpose, 'algorithm', enrolled_key.algorithm, 'key_id', enrolled_key.key_id,
    'installed_defaults_revision', enrolled_key.installed_defaults_revision);
end
$$;
revoke all on function public.life_register_device_key(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.life_register_device_key(uuid,text,text,text) to authenticated;

create table public.life_device_commands (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  device_id uuid not null,
  device_key_id uuid not null,
  generation bigint not null check (generation >= 0),
  session_id uuid,
  grant_id uuid,
  correlation_id text not null check (correlation_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'),
  protocol_version smallint not null,
  kind text not null,
  -- The v1 wire limit is five fill-text steps of up to 300 Unicode characters each.
  args jsonb not null check (jsonb_typeof(args) = 'object' and pg_column_size(args) <= 8 * 1024),
  issued_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued','claimed','done','failed','cancelled','expired')),
  version bigint not null default 1 check (version > 0),
  claimed_at timestamptz check (claimed_at is null or isfinite(claimed_at)),
  cancelled_at timestamptz check (cancelled_at is null or isfinite(cancelled_at)),
  primary key (user_id, id),
  foreign key (user_id, device_id, device_key_id) references public.life_device_keys(user_id, app_device_id, id) on delete cascade,
  foreign key (user_id, grant_id) references public.life_grants(user_id, id),
  check ((protocol_version = 1 and kind in ('attach','next','snapshot','tabs','history','act'))
    or (protocol_version = 2 and kind in ('tab','lookup'))),
  check ((kind = 'attach') = (session_id is null)),
  check (status not in ('claimed','done') or claimed_at is not null),
  check (status <> 'queued' or claimed_at is null),
  check ((status = 'cancelled') = (cancelled_at is not null)),
  check (isfinite(issued_at) and isfinite(expires_at)
    and expires_at > issued_at and expires_at - issued_at <= interval '5 minutes')
);
create index life_device_commands_device on public.life_device_commands(user_id, device_id, issued_at desc);
create index life_device_commands_expiry on public.life_device_commands(expires_at);
create index life_device_commands_session on public.life_device_commands(user_id, session_id) where session_id is not null;
create index life_device_commands_grant on public.life_device_commands(user_id, grant_id) where grant_id is not null;

-- A5 encodes ECDSA as a short-form DER sequence of two positive, minimally
-- encoded P-256 scalars. This checks the representation, not the signature.
create function lemma_life.is_a5_result_signature(p_signature bytea)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  signature_size integer := pg_catalog.octet_length(p_signature);
  scalar_limit constant bytea := pg_catalog.decode('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551', 'hex');
  scalar_offset integer := 2;
  scalar_length integer;
  scalar_start integer;
  scalar_size integer;
  first_octet integer;
begin
  if signature_size not between 8 and 72 then return false; end if;
  if pg_catalog.get_byte(p_signature, 0) <> 48 or pg_catalog.get_byte(p_signature, 1) <> signature_size - 2 then
    return false;
  end if;
  for scalar_number in 1..2 loop
    if scalar_offset + 2 >= signature_size then return false; end if;
    scalar_length := pg_catalog.get_byte(p_signature, scalar_offset + 1);
    scalar_start := scalar_offset + 2;
    if pg_catalog.get_byte(p_signature, scalar_offset) <> 2
       or scalar_length not between 1 and 33 or scalar_start + scalar_length > signature_size then
      return false;
    end if;
    scalar_offset := scalar_start + scalar_length;
    scalar_size := scalar_length;
    first_octet := pg_catalog.get_byte(p_signature, scalar_start);
    if first_octet = 0 then
      if scalar_size = 1 then return false; end if;
      if pg_catalog.get_byte(p_signature, scalar_start + 1) < 128 then return false; end if;
      scalar_start := scalar_start + 1;
      scalar_size := scalar_size - 1;
    elsif first_octet >= 128 then
      return false;
    end if;
    if scalar_size > 32 or (scalar_size = 32 and
      pg_catalog.substr(p_signature, scalar_start + 1, scalar_size) >= scalar_limit) then
      return false;
    end if;
  end loop;
  return scalar_offset = signature_size;
end
$$;
revoke all on function lemma_life.is_a5_result_signature(bytea) from public, anon, authenticated, service_role;
grant execute on function lemma_life.is_a5_result_signature(bytea) to service_role;

create table public.life_device_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  command_id uuid not null,
  outcome text not null check (outcome in ('done','refused','waiting_for_owner','handed_over','paused','stale_ref')),
  -- A v1 snapshot can contain 20 fields of 20 choices with 160-character labels.
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 384 * 1024),
  -- The relay verifies A5's frame with the digest of the original UTF-8 result.
  -- JSONB does not preserve the original bytes, so retain their digest directly.
  result_sha256 bytea check (octet_length(result_sha256) = 32),
  signature bytea check (lemma_life.is_a5_result_signature(signature)),
  completed_at timestamptz not null default statement_timestamp() check (isfinite(completed_at)),
  expires_at timestamptz not null check (isfinite(expires_at) and expires_at > completed_at),
  primary key (user_id, command_id),
  foreign key (user_id, command_id) references public.life_device_commands(user_id, id) on delete cascade,
  check ((result_sha256 is null) = (signature is null))
);
create index life_device_results_expiry on public.life_device_results(expires_at);

alter table public.life_device_keys enable row level security;
alter table public.life_device_commands enable row level security;
alter table public.life_device_results enable row level security;
revoke all on table public.life_device_keys, public.life_device_commands, public.life_device_results
  from public, anon, authenticated, service_role;
grant select on table public.life_device_keys, public.life_device_commands, public.life_device_results to authenticated;
grant select on table public.life_device_keys to service_role;
grant select, insert on table public.life_device_commands, public.life_device_results to service_role;
grant update (status) on table public.life_device_commands to service_role;
create policy life_device_keys_owner_read on public.life_device_keys for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_device_commands_owner_read on public.life_device_commands for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and expires_at > statement_timestamp());
create policy life_device_results_owner_read on public.life_device_results for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and expires_at > statement_timestamp());

-- Serialize new device work with the owner's policy epoch and device revocation.
create function lemma_life.require_active_device(p_owner uuid, p_device uuid, p_generation bigint)
returns uuid language plpgsql set search_path = '' as $$
declare
  active_key_id uuid;
begin
  perform 1 from public.life_policy
    where user_id = p_owner and enabled and generation = p_generation for share;
  if not found then raise exception 'Life access is stopped' using errcode = '42501'; end if;
  select id into active_key_id from public.life_device_keys
    where (user_id,app_device_id,purpose) = (p_owner,p_device,'device') and revoked_at is null for share;
  if not found then raise exception 'Life device is unavailable' using errcode = '42501'; end if;
  return active_key_id;
end
$$;
revoke all on function lemma_life.require_active_device(uuid,uuid,bigint) from public, anon, authenticated, service_role;

create function lemma_life.device_command_grant_active(p_owner uuid, p_grant uuid, p_generation bigint,
  p_kind text, p_now timestamptz, p_deadline timestamptz)
returns boolean language plpgsql stable set search_path = '' as $$
begin
  if p_grant is null then return p_kind <> 'lookup'; end if;
  -- Resolve the managed Auth catalog only when checking an OAuth grant, as in L1.
  return exists (
    select 1 from public.life_grants g
    join public.life_clients c on (c.user_id,c.id) = (g.user_id,g.client_id)
    join auth.oauth_clients app on app.id = c.oauth_client_id and app.deleted_at is null
    join public.life_access_requests r on (r.user_id,r.client_id,r.scope,r.generation,r.id) =
      (g.user_id,g.client_id,g.scope,g.generation,g.request_id)
    where (g.user_id,g.id,g.generation) = (p_owner,p_grant,p_generation)
      and (case when p_kind = 'lookup' then g.scope = 'life.lookup'
        else g.scope in ('life.browser','life.watch') end)
      and g.revoked_at is null
      and g.issued_at <= p_now and g.expires_at >= p_deadline
      and c.status = 'active' and r.decision = 'approved'
  );
end
$$;
revoke all on function lemma_life.device_command_grant_active(uuid,uuid,bigint,text,timestamptz,timestamptz)
  from public, anon, authenticated, service_role;

create function lemma_life.check_device_command()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz;
begin
  new.device_key_id := lemma_life.require_active_device(new.user_id,new.device_id,new.generation);
  now_at := pg_catalog.clock_timestamp();
  if new.expires_at <= now_at then
    raise exception 'Life command has expired' using errcode = '22023';
  end if;
  if new.status <> 'queued' or new.version <> 1 or new.claimed_at is not null or new.cancelled_at is not null then
    raise exception 'Life commands must start queued' using errcode = '22023';
  end if;
  if not lemma_life.device_command_grant_active(new.user_id,new.grant_id,new.generation,new.kind,now_at,new.expires_at) then
    raise exception 'Life command grant is unavailable' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_device_command() from public, anon, authenticated, service_role;
create trigger life_device_commands_check_active before insert on public.life_device_commands
  for each row execute function lemma_life.check_device_command();

-- A trusted claim uses the prior version in its UPDATE predicate. The database
-- advances the version and synchronizes the existing Stop cancellation timestamp.
create function lemma_life.check_device_command_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz := pg_catalog.clock_timestamp();
begin
  if new.version is distinct from old.version or new.claimed_at is distinct from old.claimed_at then
    raise exception 'Life command version and claim time are managed by the database' using errcode = '22023';
  end if;
  if new.cancelled_at is distinct from old.cancelled_at then
    if old.cancelled_at is not null or new.cancelled_at is null then
      raise exception 'Life command cancellation time cannot change' using errcode = '22023';
    end if;
    new.status := 'cancelled';
  end if;
  if new.status = old.status then return new; end if;
  if old.status not in ('queued','claimed') or new.status = 'queued' or (old.status = 'queued' and new.status = 'done') then
    raise exception 'Invalid Life command transition' using errcode = '22023';
  end if;
  if new.status = 'claimed' then
    -- The command row is already locked. Check policy and grant without taking
    -- their locks in reverse of the Stop path's policy-before-command order.
    if new.expires_at <= now_at or not exists (
      select 1 from public.life_policy p join public.life_device_keys k using (user_id)
      where (p.user_id,p.generation,k.app_device_id,k.id) = (new.user_id,new.generation,new.device_id,new.device_key_id)
        and p.enabled and k.purpose = 'device' and k.revoked_at is null
    ) or not lemma_life.device_command_grant_active(new.user_id,new.grant_id,new.generation,new.kind,now_at,new.expires_at) then
      raise exception 'Life command is no longer claimable' using errcode = '42501';
    end if;
    new.claimed_at := now_at;
  elsif new.status = 'cancelled' then
    new.cancelled_at := coalesce(new.cancelled_at,now_at);
  elsif new.status = 'expired' and new.expires_at > now_at then
    raise exception 'Life command has not expired' using errcode = '22023';
  end if;
  new.version := old.version + 1;
  return new;
end
$$;
revoke all on function lemma_life.check_device_command_transition() from public, anon, authenticated, service_role;
create trigger life_device_commands_check_transition before update of status,version,claimed_at,cancelled_at
  on public.life_device_commands for each row execute function lemma_life.check_device_command_transition();

create function lemma_life.set_device_result_expiry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  command_kind text;
begin
  select c.kind into command_kind from public.life_device_commands c
    where (c.user_id, c.id) = (new.user_id, new.command_id) for key share;
  if not found then raise exception 'Unknown Life device command' using errcode = '23503'; end if;
  -- The current v1/v2 commands are browser operations. Other device results have a seven-day retention window.
  new.expires_at := new.completed_at + case
    when command_kind in ('attach','next','snapshot','tabs','history','act','tab') then interval '24 hours'
    else interval '168 hours'
  end;
  return new;
end
$$;
revoke all on function lemma_life.set_device_result_expiry() from public, anon, authenticated, service_role;
create trigger life_device_results_expire before insert or update of user_id,command_id,completed_at,expires_at
  on public.life_device_results for each row execute function lemma_life.set_device_result_expiry();

create function lemma_life.purge_device_commands()
returns void language plpgsql set search_path = '' as $$
declare
  cutoff timestamptz := statement_timestamp();
  expired_command record;
begin
  delete from public.life_device_results where expires_at <= cutoff;

  -- Keep the command identity until its last result expires. An in-flight result holds a key-share lock.
  for expired_command in
    select c.user_id, c.id, c.args <> '{}'::jsonb as has_args from public.life_device_commands c
      where c.expires_at <= cutoff
        and (c.args <> '{}'::jsonb or not exists (select 1 from public.life_device_results r
          where (r.user_id, r.command_id) = (c.user_id, c.id)))
      for update of c skip locked
  loop
    -- Recheck in a fresh snapshot under the lock in case the result arrived during the scan.
    delete from public.life_device_commands c where (c.user_id, c.id) = (expired_command.user_id, expired_command.id)
      and not exists (select 1 from public.life_device_results r where (r.user_id, r.command_id) = (c.user_id, c.id));
    if not found and expired_command.has_args then
      update public.life_device_commands c set args = '{}'::jsonb
        where (c.user_id, c.id) = (expired_command.user_id, expired_command.id);
    end if;
  end loop;
end
$$;
revoke all on function lemma_life.purge_device_commands() from public, anon, authenticated, service_role;
