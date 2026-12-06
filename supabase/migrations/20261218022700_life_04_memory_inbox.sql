create table public.memories (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  body text not null check (char_length(btrim(body)) between 1 and 8000),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id, id)
);
create index memories_owner_recent on public.memories(user_id, updated_at desc, id);

create table public.life_proposals (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('capture','memory','collection','task','event','note','goal')),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 2097152),
  created_at timestamptz not null default statement_timestamp(),
  decided_at timestamptz,
  primary key (user_id, id),
  check ((status = 'pending') = (decided_at is null))
);
create index life_proposals_owner_inbox on public.life_proposals(user_id, status, created_at desc, id);

alter table public.memories enable row level security;
alter table public.life_proposals enable row level security;
revoke all on table public.memories, public.life_proposals from public, anon, authenticated, service_role;
grant select (user_id,id,title,body,created_at,updated_at) on public.memories to authenticated;
grant select on public.life_proposals to authenticated;
grant select, insert on table public.life_proposals to service_role;
create policy memories_owner_read on public.memories for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_proposals_owner_read on public.life_proposals for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

-- Keep both original branches and their seven-column contract intact.
create or replace view public.inbox_items_v with (security_invoker=true) as
  select p.id,p.user_id,'study'::text as domain,p.kind,p.status,p.created_at,pg_catalog.to_jsonb(p)-'user_id' as item
    from public.proposals p
  union all
  select p.id,p.user_id,'money'::text,p.kind,p.status,p.created_at,pg_catalog.to_jsonb(p)-'user_id'
    from public.money_proposals p
  union all
  select p.id,p.user_id,'life'::text,p.kind,p.status,p.created_at,pg_catalog.to_jsonb(p)-'user_id'
    from public.life_proposals p;
