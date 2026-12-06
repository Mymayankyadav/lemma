create table public.proposals(id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null, status text not null, created_at timestamptz not null default statement_timestamp(), draft jsonb);
create table public.money_proposals(id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null, status text not null, created_at timestamptz not null default statement_timestamp(), details text);
alter table public.proposals enable row level security;
alter table public.money_proposals enable row level security;
create policy study_owner on public.proposals for select to authenticated using (user_id = (select lemma_life.first_party_owner()));
create policy money_owner on public.money_proposals for select to authenticated using (user_id = (select lemma_life.first_party_owner()));
insert into public.proposals(user_id,kind,status,draft) values
  (life_test.id('owner'),'plan','pending','{"title":"Study"}'),(life_test.id('other'),'card','approved','{"title":"Other study"}');
insert into public.money_proposals(user_id,kind,status,details) values
  (life_test.id('owner'),'budget','pending','Money'),(life_test.id('other'),'budget','rejected','Other money');

\ir original-inbox-view.sql

create table life_test.original_inbox as select * from public.inbox_items_v;
grant select on life_test.original_inbox to authenticated;
