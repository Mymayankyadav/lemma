-- OS-L47: owner reads through the Data API, writes through the research gateway.
create function lemma_life.research_string_list(p_value jsonb,p_limit integer,p_length integer)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array' then
    jsonb_array_length(p_value) <= p_limit and not exists (
      select 1 from jsonb_array_elements(p_value) as e(value)
      where not public.reader_text(e.value,1,p_length) or btrim(e.value #>> '{}') = ''
    ) else false end
$$;

create function lemma_life.research_origins(p_value text[])
returns boolean language sql immutable set search_path = '' as $$
  select cardinality(p_value) <= 20 and not exists (
    select 1 from unnest(p_value) as e(origin) where origin is null or length(origin) > 267
      or origin !~ '^https?://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:[0-9]{1,5})?$'
  )
$$;

create function lemma_life.research_url(p_value text)
returns boolean language sql immutable strict set search_path = '' as $$
  select length(p_value) <= 2048 and p_value ~ '^https?://[^[:space:]/?#@]+([/?][^[:space:]#]*)?$'
    and strpos(p_value,chr(92)) = 0
$$;

create function lemma_life.research_quotes(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array' then
    jsonb_array_length(p_value) <= 8 and not exists (
      select 1 from jsonb_array_elements(p_value) as e(quote)
      where not public.reader_object(e.quote,array['text','fragment'],array['text','fragment'])
        or not public.reader_text(e.quote->'text',1,500)
        or not public.reader_text(e.quote->'fragment',1,6100)
        or (e.quote->>'fragment') !~ '^#:~:text=([a-zA-Z0-9_.~]|%[0-9a-fA-F]{2})+$'
    ) else false end
$$;

create function lemma_life.research_budget(p_depth text)
returns jsonb language sql immutable strict set search_path = '' as $$
  select case p_depth
    when 'quick' then '{"pages":10,"minutes":5}'::jsonb
    when 'standard' then '{"pages":30,"minutes":15}'::jsonb
    when 'deep' then '{"pages":80,"minutes":45}'::jsonb
  end
$$;

revoke all on function lemma_life.research_string_list(jsonb,integer,integer), lemma_life.research_origins(text[]),
  lemma_life.research_url(text), lemma_life.research_quotes(jsonb), lemma_life.research_budget(text)
  from public, anon, authenticated, service_role;

create table public.life_research_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- The account-deletion sweep recognizes this generated owner alias.
  user_id uuid generated always as (owner_id) stored,
  question text not null check (length(btrim(question)) between 1 and 1000 and length(question) <= 1000),
  sub_questions jsonb not null default '[]' check (lemma_life.research_string_list(sub_questions,6,300)),
  depth text not null check (depth in ('quick','standard','deep')),
  budget jsonb not null check (budget = lemma_life.research_budget(depth)),
  prefer text[] not null default '{}' check (lemma_life.research_origins(prefer)),
  avoid text[] not null default '{}' check (lemma_life.research_origins(avoid)),
  visible boolean not null default false,
  state text not null default 'planned' check (state in ('planned','running','paused','stopped','done','failed')),
  phase text not null default 'planning' check (phase in ('planning','reading','checking','writing')),
  stop_reason text check (stop_reason in ('manual','page_budget','time_budget','global_stop')),
  pages_used integer not null default 0 check (pages_used between 0 and (budget->>'pages')::integer),
  notes jsonb not null default '[]' check (jsonb_typeof(notes) = 'array' and jsonb_array_length(notes) <= 100),
  report_md text check (octet_length(report_md) between 1 and 262144),
  reader_ref uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  deadline_at timestamptz not null,
  foreign key (owner_id,reader_ref) references public.sources(user_id,id)
    on delete set null (reader_ref) deferrable,
  check ((reader_ref is null) = (report_md is null)),
  check ((state = 'stopped') = (stop_reason is not null)),
  check (deadline_at > created_at)
);
create index life_research_runs_owner_recency on public.life_research_runs (owner_id,updated_at desc,id);
create index life_research_runs_reader on public.life_research_runs (owner_id,reader_ref) where reader_ref is not null;

create table public.life_research_sources (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.life_research_runs(id) on delete cascade,
  requested_url text not null check (lemma_life.research_url(requested_url)),
  url text not null check (lemma_life.research_url(url)),
  visited_urls text[] not null check (cardinality(visited_urls) between 1 and 8),
  title text not null default 'Skipped source' check (length(btrim(title)) > 0 and length(title) <= 500),
  used_for text not null default '' check (length(used_for) <= 120),
  status text not null default 'skipped' check (status in ('read','skipped','quarantined')),
  quotes jsonb not null default '[]' check (lemma_life.research_quotes(quotes)),
  excerpt text check (length(excerpt) <= 8000),
  lease_expires_at timestamptz not null,
  fetched_at timestamptz,
  unique (run_id,requested_url),
  check (status = 'read' or (quotes = '[]'::jsonb and excerpt is null)),
  check (fetched_at is not null or (status = 'skipped' and used_for = ''))
);
create index life_research_sources_run on public.life_research_sources (run_id,fetched_at,id);

alter table public.life_research_runs enable row level security;
alter table public.life_research_sources enable row level security;
revoke insert, update, delete, truncate on public.life_research_runs from anon, authenticated;
revoke insert, update, delete, truncate on public.life_research_sources from anon, authenticated;
revoke references, trigger on public.life_research_runs, public.life_research_sources from public, anon, authenticated;
revoke insert, update, delete, truncate on public.life_research_runs, public.life_research_sources from service_role;
grant select on public.life_research_runs, public.life_research_sources to authenticated, service_role;
create policy research_owner_read on public.life_research_runs for select to authenticated
  using (owner_id = (select lemma_life.first_party_owner()));
create policy research_owner_read on public.life_research_sources for select to authenticated
  using (fetched_at is not null and exists (select 1 from public.life_research_runs r
    where r.id = run_id and r.owner_id = (select lemma_life.first_party_owner())));

-- Only the published document participates in Undo and owner export. Private
-- run questions, notes and source caches never enter the learning journal.
-- A run ID is a stable report-origin marker, not a foreign key: deleting a
-- run keeps its Reader copy, and undo/redo must not recreate the private run.
create table public.life_research_reports (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null,
  markdown text not null check (octet_length(markdown) between 1 and 262144),
  unique (user_id,run_id),
  foreign key (user_id,id) references public.sources(user_id,id)
    on delete cascade deferrable initially deferred
);
alter table public.life_research_reports enable row level security;
revoke all on public.life_research_reports from public, anon, authenticated, service_role;
grant select on public.life_research_reports to authenticated, service_role;
create policy research_report_owner_read on public.life_research_reports for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create trigger lemma_log_change after insert or update or delete on public.life_research_reports
  for each row execute function public.log_change();
insert into public.lemma_undo_tables(table_name) values ('life_research_reports');

create function lemma_life.research_sync_report()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.life_research_runs set reader_ref = null,report_md = null
      where owner_id = old.user_id and id = old.run_id and reader_ref = old.id;
    return old;
  end if;
  update public.life_research_runs set reader_ref = new.id,report_md = new.markdown
    where owner_id = new.user_id and id = new.run_id;
  return new;
end
$$;
revoke all on function lemma_life.research_sync_report() from public, anon, authenticated, service_role;
create trigger research_sync_report after insert or update or delete on public.life_research_reports
  for each row execute function lemma_life.research_sync_report();

-- Deleting a Reader book also clears the private run's current pointer.
create function lemma_life.research_clear_missing_report()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.reader_ref is null then new.report_md := null; end if;
  return new;
end
$$;
revoke all on function lemma_life.research_clear_missing_report() from public, anon, authenticated, service_role;
create trigger research_clear_missing_report before update of reader_ref on public.life_research_runs
  for each row when (old.reader_ref is distinct from new.reader_ref)
  execute function lemma_life.research_clear_missing_report();
