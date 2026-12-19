-- OS-F10K: owner-scoped AI intake storage. No mail bodies or credentials.
-- The processing/decision RPCs must be added separately; storage alone never
-- grants permission to process an item or apply a proposal.
create table public.ai_tags (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  color text not null default 'grey' check (char_length(btrim(color)) between 1 and 32),
  ai_applies boolean not null default true,
  watch boolean not null default false,
  rule_kind text check (rule_kind in ('seminar','deadline','delivery','order')),
  created_by text not null default 'owner' check (created_by in ('owner','ai_suggested_and_approved')),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id)
);
create unique index ai_tags_owner_name on public.ai_tags(user_id,lower(btrim(name)));
create unique index ai_tags_owner_rule_kind on public.ai_tags(user_id,rule_kind) where rule_kind is not null;

create table public.ai_runs (
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null default gen_random_uuid(),
  client text not null check (client in ('claude','chatgpt','other')),
  -- The verified OAuth connection which started the run; every later call must come from it.
  oauth_client_id uuid,
  trigger text not null check (trigger in ('schedule','manual')),
  started_at timestamptz not null default statement_timestamp(),
  finished_at timestamptz,
  cursor text check (char_length(cursor) <= 2048),
  seen integer not null default 0 check (seen >= 0),
  tagged integer not null default 0 check (tagged >= 0),
  proposed integer not null default 0 check (proposed >= 0),
  auto_applied integer not null default 0 check (auto_applied >= 0 and auto_applied <= proposed),
  status text not null default 'running' check (status in ('running','completed','failed','cancelled')),
  error text check (char_length(error) <= 500),
  primary key (user_id,run_id),
  check ((status='running') = (finished_at is null)),
  check (finished_at is null or finished_at >= started_at)
);
create index ai_runs_owner_recent on public.ai_runs(user_id,started_at desc,run_id);

-- A removed owner tag is a tombstone, not a deleted row. Future annotation
-- writers must use the same key and never overwrite a source='owner' row.
create table public.ai_item_tags (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_ref text not null check (item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  tag_id uuid not null,
  source text not null check (source in ('rule','ai','owner')),
  confidence numeric check (confidence between 0 and 1),
  rationale text check (char_length(rationale) <= 140),
  run_id uuid,
  removed boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,item_ref,tag_id),
  foreign key (user_id,tag_id) references public.ai_tags(user_id,id) on delete cascade,
  foreign key (user_id,run_id) references public.ai_runs(user_id,run_id) on delete set null (run_id),
  check (not removed or source='owner'),
  check (source <> 'ai' or confidence is not null)
);
create index ai_item_tags_by_tag on public.ai_item_tags(user_id,tag_id,item_ref) where not removed;

create table public.ai_item_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_ref text not null check (item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  state text not null default 'new' check (state in ('new','leased','processed','needs_owner','skipped')),
  lease_id uuid,
  lease_until timestamptz,
  processed_at timestamptz,
  run_id uuid,
  summary text check (char_length(summary) <= 200),
  primary key (user_id,item_ref),
  foreign key (user_id,run_id) references public.ai_runs(user_id,run_id),
  check ((state='leased') = (lease_id is not null and lease_until is not null)),
  check ((lease_id is null) = (lease_until is null)),
  check (state <> 'leased' or run_id is not null),
  check ((state in ('processed','needs_owner','skipped')) = (processed_at is not null))
);
create index ai_item_state_leases on public.ai_item_state(user_id,lease_until) where state='leased';

create table public.ai_watches (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  criteria text not null check (char_length(btrim(criteria)) between 1 and 2000),
  tag_ids uuid[] not null default '{}' check (cardinality(tag_ids) <= 50 and array_position(tag_ids,null) is null),
  status text not null default '' check (char_length(status) <= 200),
  linked_item_refs text[] not null default '{}' check (cardinality(linked_item_refs) <= 200 and array_position(linked_item_refs,null) is null),
  last_checked_at timestamptz,
  next_check_hint timestamptz,
  active boolean not null default true,
  primary key (user_id,id)
);
create index ai_watches_active on public.ai_watches(user_id,id) where active;

-- These rows are policy configuration, not authorization. The decision
-- transaction must independently check confidence, evidence, exclusions,
-- daily cap, expiry and undo support before executing any action.
create table public.approval_policies (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  family text not null check (family in ('study','money','life','access','browser')),
  kind text not null check (char_length(btrim(kind)) between 1 and 80),
  origin text not null check (char_length(btrim(origin)) between 1 and 80),
  tag_id uuid,
  mode text not null default 'ask' check (mode in ('ask','auto','auto_and_tell')),
  daily_cap integer check (daily_cap between 0 and 1000),
  expires_at timestamptz,
  created_from text not null check (created_from in ('settings','chat_request')),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  unique nulls not distinct (user_id,family,kind,origin,tag_id),
  foreign key (user_id,tag_id) references public.ai_tags(user_id,id) on delete cascade,
  check (family not in ('access','browser') or mode='ask')
);

create table public.ai_processing_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  paused boolean not null default false,
  -- Private owner preferences. Do not include these in the connector's run or policy payload.
  excluded_merchants text[] not null default '{}' check (cardinality(excluded_merchants)<=100),
  excluded_account_ids uuid[] not null default '{}' check (cardinality(excluded_account_ids)<=100),
  defaults_seeded_at timestamptz,
  updated_at timestamptz not null default statement_timestamp()
);

alter table public.ai_tags enable row level security;
revoke insert, update, delete, truncate on public.ai_tags from anon, authenticated;
grant select on public.ai_tags to authenticated;
create policy ai_tags_owner_read on public.ai_tags for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_runs enable row level security;
revoke insert, update, delete, truncate on public.ai_runs from anon, authenticated;
grant select on public.ai_runs to authenticated;
create policy ai_runs_owner_read on public.ai_runs for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_item_tags enable row level security;
revoke insert, update, delete, truncate on public.ai_item_tags from anon, authenticated;
grant select on public.ai_item_tags to authenticated;
create policy ai_item_tags_owner_read on public.ai_item_tags for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_item_state enable row level security;
revoke insert, update, delete, truncate on public.ai_item_state from anon, authenticated;
grant select on public.ai_item_state to authenticated;
create policy ai_item_state_owner_read on public.ai_item_state for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_watches enable row level security;
revoke insert, update, delete, truncate on public.ai_watches from anon, authenticated;
grant select on public.ai_watches to authenticated;
create policy ai_watches_owner_read on public.ai_watches for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.approval_policies enable row level security;
revoke insert, update, delete, truncate on public.approval_policies from anon, authenticated;
grant select on public.approval_policies to authenticated;
create policy approval_policies_owner_read on public.approval_policies for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_processing_settings enable row level security;
revoke insert, update, delete, truncate on public.ai_processing_settings from anon, authenticated;
grant select on public.ai_processing_settings to authenticated;
create policy ai_processing_settings_owner_read on public.ai_processing_settings for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

-- The same account deletion guard as quick captures.
do $ai_storage$
begin
  if to_regprocedure('public.lemma_block_account_deletion_writes()') is not null then
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_tags
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_runs
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_item_tags
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_item_state
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_watches
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.approval_policies
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_processing_settings
      for each row execute function public.lemma_block_account_deletion_writes();
  end if;
  -- Owner-export registration is deliberately absent: the export's table list is one 100-row page, main already
  -- lists 99 tables and tests/mcp/sql/n193-tutor.mjs asserts that every table is on that first page.
end
$ai_storage$;

-- First-party Settings command. Never accept the owner or audit provenance
-- from an MCP client or from caller-controlled session settings.
create function public.ai_set_paused(p_paused boolean)
returns boolean language plpgsql security definer set search_path = '' as $pause$
declare
  u uuid := lemma_life.first_party_owner();
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    perform pg_catalog.set_config('lemma.source','app',true);
    perform pg_catalog.set_config('lemma.tool','ai_set_paused',true);
    perform pg_catalog.set_config('lemma.summary','Change AI processing pause',true);
  end if;
  if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode='42501';
  end if;
  if p_paused is null then
    raise exception 'Pause state required' using errcode='22023';
  end if;
  insert into public.ai_processing_settings(user_id,paused)
    values (u,p_paused)
    on conflict (user_id) do update set paused=excluded.paused,updated_at=statement_timestamp();
  return p_paused;
end
$pause$;
revoke all on function public.ai_set_paused(boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_set_paused(boolean) to authenticated;
