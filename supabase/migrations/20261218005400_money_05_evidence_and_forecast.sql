create table public.money_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('statement_import','sms_intake','notification_intake','receipt_capture',
    'cas_rta','cas_depository','broker_api','broker_files','epf_passbook','nps_statement','manual')),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  account_id uuid,
  version integer not null default 1 check (version>0),
  status text not null default 'active' check (status in ('active','paused','error','revoked')),
  last_success_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,kind,account_id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.money_sources enable row level security;
revoke insert, update, delete, truncate on public.money_sources from anon, authenticated;

create table public.money_import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  import_no bigint generated always as identity,
  source_id uuid not null,
  account_id uuid not null,
  file_name text not null check (char_length(file_name) between 1 and 180),
  file_hash text not null check (file_hash ~ '^[a-f0-9]{64}$'),
  template text not null check (char_length(template) between 1 and 120),
  opening_minor bigint not null check (opening_minor between -9007199254740991 and 9007199254740991),
  closing_minor bigint not null check (closing_minor between -9007199254740991 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  from_on date not null,
  to_on date not null check (to_on>=from_on and to_on-from_on<=400),
  object_path text check (object_path is null or split_part(object_path,'/',1)=user_id::text),
  proofs jsonb not null default '[]' check (jsonb_typeof(proofs)='array'),
  status text not null default 'parsed' check (status in ('parsed','needs_review','committed','rolled_back','failed')),
  grade text not null default 'reported' check (grade in ('reported','confirmed')),
  committed_at timestamptz,
  rolled_back_at timestamptz,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,file_hash),
  foreign key(user_id,source_id) references public.money_sources(user_id,id) deferrable,
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.money_import_batches enable row level security;
revoke insert, update, delete, truncate on public.money_import_batches from anon, authenticated;

create table public.money_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid,
  source_id uuid not null,
  account_id uuid,
  kind text not null check (kind in ('statement_row','card_row','sms','notification','receipt','receipt_line',
    'cas_txn','cas_holding','demat_holding','trade','api_holding','epf_line','nps_line','manual')),
  observed_at timestamptz not null default now(),
  value_on date,
  amount_minor bigint check (amount_minor between -9007199254740991 and 9007199254740991),
  balance_after_minor bigint check (balance_after_minor between -9007199254740991 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  account_hint text check (account_hint ~ '^[0-9]{2,4}$'),
  ref_text text check (char_length(ref_text)<=120),
  counterparty_text text check (char_length(counterparty_text)<=120),
  raw_hash text not null check (raw_hash ~ '^[a-f0-9]{64}$'),
  grade text not null check (grade in ('reported','alert','confirmed')),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,raw_hash),
  foreign key(user_id,source_id) references public.money_sources(user_id,id) deferrable,
  foreign key(user_id,batch_id) references public.money_import_batches(user_id,id) deferrable,
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
create index money_observations_match on public.money_observations(user_id,value_on,amount_minor);
alter table public.money_observations enable row level security;
revoke insert, update, delete, truncate on public.money_observations from anon, authenticated;
create trigger money_observations_immutable before update or delete on public.money_observations
  for each row execute function lemma_money.reject_fact_change();

create table public.money_import_rows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid not null,
  observation_id uuid not null,
  row_number integer not null check (row_number>0),
  disposition text not null default 'create' check (disposition in ('create','link','ignore','review')),
  linked_entry_id uuid,
  created_entry_id uuid,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,batch_id,row_number),
  foreign key(user_id,batch_id) references public.money_import_batches(user_id,id) deferrable,
  foreign key(user_id,observation_id) references public.money_observations(user_id,id) deferrable,
  foreign key(user_id,linked_entry_id) references public.money_entries(user_id,id) deferrable,
  foreign key(user_id,created_entry_id) references public.money_entries(user_id,id) deferrable,
  check ((disposition='link') = (linked_entry_id is not null))
);
alter table public.money_import_rows enable row level security;
revoke insert, update, delete, truncate on public.money_import_rows from anon, authenticated;

create table public.money_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  observation_id uuid not null,
  entry_id uuid not null,
  batch_id uuid,
  role text not null check (role in ('primary','confirms','amount_adjust','receipt_detail','refund_evidence','duplicate_of')),
  statement_row boolean not null default false,
  posterior numeric(5,4) check (posterior between 0 and 1),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,observation_id) references public.money_observations(user_id,id) deferrable,
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable,
  foreign key(user_id,batch_id) references public.money_import_batches(user_id,id) deferrable
);
create unique index money_links_observation_fact on public.money_links(user_id,observation_id)
  where role in ('primary','confirms','amount_adjust','refund_evidence');
create unique index money_links_entry_statement on public.money_links(user_id,entry_id) where statement_row;
alter table public.money_links enable row level security;
revoke insert, update, delete, truncate on public.money_links from anon, authenticated;

create table public.money_reconciliations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  batch_id uuid not null,
  period_from date not null,
  period_to date not null check (period_to>=period_from),
  statement_opening_minor bigint not null,
  statement_closing_minor bigint not null,
  ledger_opening_minor bigint not null,
  ledger_closing_minor bigint not null,
  difference_minor bigint not null,
  currency char(3) not null default 'INR' references public.money_currencies(code),
  unmatched_rows integer not null default 0 check (unmatched_rows>=0),
  unmatched_entries integer not null default 0 check (unmatched_entries>=0),
  status text not null check (status in ('open','balanced','explained','rolled_back')),
  proof jsonb not null,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,batch_id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable,
  foreign key(user_id,batch_id) references public.money_import_batches(user_id,id) deferrable
);
alter table public.money_reconciliations enable row level security;
revoke insert, update, delete, truncate on public.money_reconciliations from anon, authenticated;

create table public.money_review_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('match_uncertain','parse_uncertain','category_uncertain','duplicate_suspect',
    'series_confirm','supply_check','decision_outcome','stale_source','reconcile_difference','execution_followup')),
  ref_id uuid not null,
  label text not null check (char_length(label) between 1 and 120),
  detail text not null check (char_length(detail)<=400),
  priority numeric(10,4) not null default 0,
  due_on date,
  status text not null default 'open' check (status in ('open','done','snoozed','dismissed')),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
alter table public.money_review_items enable row level security;
revoke insert, update, delete, truncate on public.money_review_items from anon, authenticated;

create table public.money_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('purchase','meal','transport','investment','review','general','overview')),
  as_of timestamptz not null default now(),
  watermark text not null,
  content jsonb not null check (jsonb_typeof(content)='object'),
  field_set text[] not null default '{}',
  redaction text not null check (redaction in ('app','chat_basic','chat_balances','chat_invest')),
  grant_id uuid,
  expires_at timestamptz not null check (expires_at>as_of),
  engine text not null default 'simple' check (engine in ('simple','advanced')),
  policy_version text not null default 'money-native-1',
  unique(user_id,id)
);
alter table public.money_snapshots enable row level security;
revoke insert, update, delete, truncate on public.money_snapshots from anon, authenticated;

create table public.money_decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decision_no bigint generated always as identity,
  snapshot_id uuid not null,
  kind text not null check (kind in ('purchase','meal','transport','investment','debt_vs_invest','subscription','rebalance')),
  status text not null default 'evaluated' check (status in ('evaluated','chosen','expired')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  amount_minor bigint not null check (amount_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  proof jsonb not null check (jsonb_typeof(proof)='object'),
  chosen_key text check (char_length(chosen_key)<=120),
  override_reason_text text check (char_length(override_reason_text)<=300),
  outcome jsonb,
  created_via text not null default 'app' check (created_via in ('app','mcp_money','engine','import','sync')),
  created_by_client text check (created_by_client in ('chatgpt','claude','other')),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,snapshot_id) references public.money_snapshots(user_id,id) deferrable
);
create index money_decisions_owner_recent on public.money_decisions(user_id,created_at desc,id desc);
alter table public.money_decisions enable row level security;
revoke insert, update, delete, truncate on public.money_decisions from anon, authenticated;

create table public.money_forecast_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  as_of timestamptz not null default now(),
  watermark text not null,
  engine text not null check (engine in ('simple','advanced')),
  policy_version text not null,
  horizon_on date not null,
  seed bigint not null check (seed between -9007199254740991 and 9007199254740991),
  points jsonb not null check (jsonb_typeof(points)='array'),
  safe_to_spend jsonb not null check (jsonb_typeof(safe_to_spend)='array'),
  calibration jsonb not null check (jsonb_typeof(calibration)='object'),
  assumptions text[] not null default '{}',
  grade text not null default 'estimated' check (grade in ('estimated','stale','derived','missing')),
  status text not null default 'ok' check (status in ('ok','partial','failed')),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,watermark,engine,policy_version)
);
create index money_forecast_runs_owner_latest on public.money_forecast_runs(user_id,as_of desc,id desc) where status='ok';
alter table public.money_forecast_runs enable row level security;
revoke insert, update, delete, truncate on public.money_forecast_runs from anon, authenticated;

create table public.money_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('forecast','series_detect','categorise','match_batch','supply_update','prices_ingest',
    'kite_sync','valuations','analytics','goals_mc','exposures_ingest','calibration_close','insights')),
  idempotency_key text not null,
  cursor jsonb,
  payload jsonb,
  attempts integer not null default 0 check (attempts>=0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  not_before timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  cpu_ms_last integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,idempotency_key)
);
create index money_jobs_pending on public.money_jobs(not_before,id) where status in ('queued','running');
alter table public.money_jobs enable row level security;
revoke insert, update, delete, truncate on public.money_jobs from anon, authenticated;

create table public.money_model_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  model text not null,
  key text not null,
  model_version text not null,
  updated_from text not null,
  params jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  unique(user_id,model,key)
);
alter table public.money_model_state enable row level security;
revoke insert, update, delete, truncate on public.money_model_state from anon, authenticated;

create table public.money_calibration (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('min_cash','daily_cash','envelope_end','supply_runout','arrival')),
  origin date not null,
  target numeric,
  predicted_q numeric not null,
  covered boolean,
  score numeric,
  alpha_t numeric(8,7) not null check (alpha_t between 0 and 1),
  created_at timestamptz not null default now(),
  unique(user_id,kind,origin,alpha_t)
);
alter table public.money_calibration enable row level security;
revoke insert, update, delete, truncate on public.money_calibration from anon, authenticated;

create table public.money_shadow_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  watermark text not null,
  model_version text not null,
  served text not null check (served in ('simple','advanced')),
  verified boolean not null default false,
  hard_violations integer not null default 0 check (hard_violations>=0),
  elapsed_ms integer not null check (elapsed_ms>=0),
  created_at timestamptz not null default now()
);
alter table public.money_shadow_log enable row level security;
revoke insert, update, delete, truncate on public.money_shadow_log from anon, authenticated;

alter table public.money_balance_observations add foreign key(user_id,observation_id)
  references public.money_observations(user_id,id) deferrable;
alter table public.money_reservations add foreign key(user_id,decision_id)
  references public.money_decisions(user_id,id) deferrable;

do $policies$
declare t text;
begin
  foreach t in array array['money_sources','money_import_batches','money_observations','money_import_rows','money_links',
    'money_reconciliations','money_review_items','money_snapshots','money_decisions','money_forecast_runs','money_model_state',
    'money_calibration','money_shadow_log'] loop
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy money_owner_select on public.%I for select to authenticated using
      (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()))',t);
  end loop;
end
$policies$;

insert into public.money_command_resources(resource,operations) values
  ('money_import_batches',array['resolve','resolve_row','commit','rollback']),
  ('money_observations',array['record']),
  ('money_review_items',array['accept','complete','snooze','dismiss','reopen']),
  ('money_decisions',array['choose','record_outcome']);

-- Full-migration PostgreSQL harnesses use no Storage schema. Deploy the
-- private bucket and least-privilege object policies when Storage is installed.
do $storage$
begin
  if pg_catalog.to_regclass('storage.buckets') is not null and pg_catalog.to_regclass('storage.objects') is not null then
    insert into storage.buckets(id,name,public) values('money-evidence','money-evidence',false)
      on conflict(id) do nothing;
    execute 'create policy money_evidence_owner_read on storage.objects for select to authenticated using
      (bucket_id=''money-evidence'' and split_part(name,''/'',1)=(select auth.uid())::text and not (select public.money_has_oauth_client()))';
    execute 'create policy money_evidence_owner_upload on storage.objects for insert to authenticated with check
      (bucket_id=''money-evidence'' and split_part(name,''/'',1)=(select auth.uid())::text and not (select public.money_has_oauth_client()))';
  end if;
end
$storage$;
