-- Only a started turn advances the owner. A deadline leaves the rest of the
-- page at the front of the next tick, including owners with no reminders due.
create table public.notify_owner_tick_starts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null
);
alter table public.notify_owner_tick_starts enable row level security;
revoke all on table public.notify_owner_tick_starts from public, anon, authenticated;
create trigger lemma_account_delete_write_guard
  before insert or update or delete on public.notify_owner_tick_starts
  for each row execute function public.lemma_block_account_deletion_writes();

create function public.notify_mark_owner_started(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then raise insufficient_privilege; end if;
  insert into public.notify_owner_tick_starts as starts(user_id, started_at)
    values (p_user, clock_timestamp())
    on conflict (user_id) do update set started_at = greatest(starts.started_at, excluded.started_at);
end;
$$;
revoke all on function public.notify_mark_owner_started(uuid) from public, anon, authenticated;
grant execute on function public.notify_mark_owner_started(uuid) to service_role;

create or replace function public.notify_enabled_owners(p_limit integer default 200) returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then raise insufficient_privilege; end if;
  return query
    select s.user_id from public.settings s
    left join public.notify_owner_tick_starts starts on starts.user_id = s.user_id
    where s.notify->>'enabled' = 'true'
      and (exists (select 1 from public.device_push_tokens t where t.user_id = s.user_id)
        or exists (select 1 from public.push_devices d where d.user_id = s.user_id and d.disabled_at is null))
    order by starts.started_at nulls first, s.user_id
    limit least(greatest(p_limit, 1), 500);
end;
$$;
