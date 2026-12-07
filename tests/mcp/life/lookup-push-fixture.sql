-- The disposable Life databases omit the timer push migration.
create table public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key text not null,
  token text not null unique,
  unique (user_id,device_key)
);
