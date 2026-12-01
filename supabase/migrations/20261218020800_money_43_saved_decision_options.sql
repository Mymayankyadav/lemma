create table public.money_decision_options (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('cook','nearby','delivery','route')),
  label text not null check(char_length(btrim(label)) between 1 and 120),
  amount_minor bigint not null check(amount_minor between 0 and 9007199254740991),
  minutes smallint not null check(minutes between 1 and 360),
  details jsonb not null default '{}' check(jsonb_typeof(details)='object'),
  archived boolean not null default false,
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
create index money_decision_options_owner on public.money_decision_options(user_id,kind,updated_at desc,id) where not archived;
alter table public.money_decision_options enable row level security;
revoke insert, update, delete, truncate on public.money_decision_options from anon, authenticated;
insert into public.money_command_resources(resource,operations)
  values('money_decision_options',array['create','update','archive']);

