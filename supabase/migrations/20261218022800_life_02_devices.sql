create table public.life_device_keys (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  public_key bytea not null check (octet_length(public_key) = 32),
  created_at timestamptz not null default statement_timestamp(),
  revoked_at timestamptz check (revoked_at is null or isfinite(revoked_at)),
  primary key (user_id, id),
  unique (user_id, public_key)
);

create table public.life_device_commands (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  device_id uuid not null,
  generation bigint not null check (generation >= 0),
  session_id uuid,
  correlation_id text not null check (correlation_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$'),
  protocol_version smallint not null,
  kind text not null,
  -- The v1 wire limit is five fill-text steps of up to 300 Unicode characters each.
  args jsonb not null check (jsonb_typeof(args) = 'object' and pg_column_size(args) <= 8 * 1024),
  issued_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  cancelled_at timestamptz check (cancelled_at is null or isfinite(cancelled_at)),
  primary key (user_id, id),
  foreign key (user_id, device_id) references public.life_device_keys(user_id, id) on delete cascade,
  check ((protocol_version = 1 and kind in ('attach','next','snapshot','tabs','history','act'))
    or (protocol_version = 2 and kind = 'tab')),
  check ((kind = 'attach') = (session_id is null)),
  check (isfinite(issued_at) and isfinite(expires_at)
    and expires_at > issued_at and expires_at - issued_at <= interval '5 minutes')
);
create index life_device_commands_device on public.life_device_commands(user_id, device_id, issued_at desc);
create index life_device_commands_expiry on public.life_device_commands(expires_at);

create table public.life_device_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  command_id uuid not null,
  outcome text not null check (outcome in ('done','refused','waiting_for_owner','handed_over','paused','stale_ref')),
  -- A v1 snapshot can contain 20 fields of 20 choices with 160-character labels.
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 384 * 1024),
  completed_at timestamptz not null default statement_timestamp() check (isfinite(completed_at)),
  primary key (user_id, command_id),
  foreign key (user_id, command_id) references public.life_device_commands(user_id, id) on delete cascade
);

alter table public.life_device_keys enable row level security;
alter table public.life_device_commands enable row level security;
alter table public.life_device_results enable row level security;
revoke all on table public.life_device_keys, public.life_device_commands, public.life_device_results
  from public, anon, authenticated, service_role;
grant select on table public.life_device_keys, public.life_device_commands, public.life_device_results to authenticated;
grant select, insert on table public.life_device_keys, public.life_device_commands, public.life_device_results to service_role;
grant update (revoked_at) on public.life_device_keys to service_role;
create policy life_device_keys_owner_read on public.life_device_keys for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_device_commands_owner_read on public.life_device_commands for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and expires_at > statement_timestamp());
create policy life_device_results_owner_read on public.life_device_results for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and exists (
    select 1 from public.life_device_commands c where (c.user_id,c.id) = (life_device_results.user_id,life_device_results.command_id)
  ));

-- Serialize new device work with the owner's policy epoch and device revocation.
create function lemma_life.require_active_device(p_owner uuid, p_device uuid, p_generation bigint)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.life_policy
    where user_id = p_owner and enabled and generation = p_generation for share;
  if not found then raise exception 'Life access is stopped' using errcode = '42501'; end if;
  perform 1 from public.life_device_keys
    where (user_id,id) = (p_owner,p_device) and revoked_at is null for share;
  if not found then raise exception 'Life device is unavailable' using errcode = '42501'; end if;
end
$$;
revoke all on function lemma_life.require_active_device(uuid,uuid,bigint) from public, anon, authenticated, service_role;

create function lemma_life.check_device_command()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform lemma_life.require_active_device(new.user_id,new.device_id,new.generation);
  if new.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'Life command has expired' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function lemma_life.check_device_command() from public, anon, authenticated, service_role;
create trigger life_device_commands_check_active before insert on public.life_device_commands
  for each row execute function lemma_life.check_device_command();

create function lemma_life.purge_device_commands()
returns void language sql set search_path = '' as $$
  delete from public.life_device_commands where expires_at <= statement_timestamp();
$$;
revoke all on function lemma_life.purge_device_commands() from public, anon, authenticated, service_role;
