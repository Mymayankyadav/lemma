-- OS-L40: approval keys belong to an existing app device.
create schema lemma_device_approval_private;
grant usage on schema lemma_device_approval_private to service_role;

create function lemma_device_approval_private.is_p256_key(approval_key text)
returns boolean
language plpgsql immutable strict
set search_path = ''
as $p256$
declare
  -- NIST SP 800-186 §3.2.1.3, P-256 with a = -3.
  field_prime constant numeric := 115792089210356248762697446949407573530086143415290314195533631308867097853951;
  curve_b constant numeric := 41058363725152142129326129780047268409114441015993725554835256314039467401291;
  compressed_key bytea;
  x_coordinate numeric := 0;
  factor numeric;
  exponent numeric := pg_catalog.div(field_prime - 1, 2);
  residue numeric := 1;
begin
  -- 0x02/0x03 followed by 32 coordinate bytes encodes to these 44 symbols.
  if approval_key collate pg_catalog."C" !~ '^p256v1:A[g-z0-9_-][A-Za-z0-9_-]{42}$' then
    return false;
  end if;
  compressed_key := pg_catalog.decode(pg_catalog.translate(pg_catalog.substr(approval_key, 8), '-_', '+/'), 'base64');
  for byte_index in 1..32 loop
    x_coordinate := x_coordinate * 256 + pg_catalog.get_byte(compressed_key, byte_index);
  end loop;
  if x_coordinate >= field_prime then
    return false;
  end if;

  -- SEC 1 §2.3.4 requires y² = x³ - 3x + b to have a solution in the field.
  factor := pg_catalog.mod(x_coordinate * x_coordinate * x_coordinate - 3 * x_coordinate + curve_b, field_prime);
  if factor = 0 then
    return pg_catalog.get_byte(compressed_key, 0) = 2; -- y = 0 has even parity.
  end if;
  -- Euler's criterion using modular exponentiation by squaring.
  while exponent > 0 loop
    if pg_catalog.mod(exponent, 2) = 1 then
      residue := pg_catalog.mod(residue * factor, field_prime);
    end if;
    factor := pg_catalog.mod(factor * factor, field_prime);
    exponent := pg_catalog.div(exponent, 2);
  end loop;
  return residue = 1;
end;
$p256$;
revoke all on function lemma_device_approval_private.is_p256_key(text) from public, anon, authenticated;
grant execute on function lemma_device_approval_private.is_p256_key(text) to service_role;

create table public.app_device_approval_keys (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  approval_key text not null,
  revision bigint not null check (revision > 0),
  created_at timestamptz not null default pg_catalog.now(),
  retired_at timestamptz,
  foreign key (user_id, device_id) references public.app_devices(user_id, id) on delete cascade,
  unique (device_id, revision),
  constraint app_device_approval_keys_approval_key_check check (
    lemma_device_approval_private.is_p256_key(approval_key)
  )
);
create unique index app_device_approval_keys_one_active
  on public.app_device_approval_keys (device_id) where retired_at is null;
create index app_device_approval_keys_user_id_idx on public.app_device_approval_keys (user_id);

alter table public.app_device_approval_keys enable row level security;
create policy app_device_approval_keys_owner_select on public.app_device_approval_keys
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.app_device_approval_keys to authenticated;
revoke insert, update, delete, truncate on public.app_device_approval_keys from anon, authenticated;

create trigger lemma_account_delete_write_guard before insert or update on public.app_device_approval_keys
  for each row execute function public.lemma_block_account_deletion_writes();

create function public.register_app_device_approval(
  p_device_id uuid, p_device_key text, p_approval_key text, p_revision bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $register$
declare
  v_owner uuid := auth.uid();
  v_enrollment public.app_device_approval_keys%rowtype;
  v_changed_at timestamptz;
begin
  if v_owner is null or pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    raise exception 'Authenticated owner required';
  end if;

  -- Take the owner FK lock first so hard Auth deletion can complete its cascades.
  perform 1 from auth.users where id = v_owner for key share;
  if not found then
    raise exception 'Authenticated owner required';
  end if;

  -- Lock the device so first enrollments and rotations serialize for that device.
  perform 1 from public.app_devices as device
    where device.id = p_device_id and device.user_id = v_owner and device.device_key = p_device_key
    for no key update;
  if not found then
    raise exception 'Device not found or device key does not match';
  end if;

  -- Account purge deletes approval rows before devices. Yield if it holds this row.
  begin
    select * into v_enrollment from public.app_device_approval_keys
      where user_id = v_owner and device_id = p_device_id and retired_at is null
      for no key update nowait;
  exception when lock_not_available then
    raise exception 'retry approval enrollment' using errcode = '40001';
  end;

  if (p_revision = v_enrollment.revision and p_approval_key = v_enrollment.approval_key) is not true then
    if p_revision is distinct from coalesce(v_enrollment.revision, 0)::numeric + 1 then
      raise exception 'stale approval enrollment';
    end if;

    v_changed_at := pg_catalog.clock_timestamp();
    update public.app_device_approval_keys set retired_at = v_changed_at where id = v_enrollment.id;
    insert into public.app_device_approval_keys (user_id, device_id, approval_key, revision, created_at)
      values (v_owner, p_device_id, p_approval_key, p_revision, v_changed_at)
      returning * into v_enrollment;
  end if;

  return pg_catalog.jsonb_build_object(
    'enrollment_id', v_enrollment.id,
    'device_id', v_enrollment.device_id,
    'revision', v_enrollment.revision,
    'approval_key', v_enrollment.approval_key,
    'created_at', v_enrollment.created_at
  );
end;
$register$;
revoke all on function public.register_app_device_approval(uuid, text, text, bigint) from public, anon, service_role;
grant execute on function public.register_app_device_approval(uuid, text, text, bigint) to authenticated;
