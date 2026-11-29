-- Lemma Money is a separate domain. Authenticated API clients can only read
-- their own rows, and externally issued OAuth-client tokens cannot read them.
create schema lemma_money;
-- Custom schemas start without PUBLIC usage. RPC entry points are in public.
create function public.money_has_oauth_client() returns boolean
language sql stable security invoker set search_path = '' as $$
  select (coalesce(nullif(pg_catalog.current_setting('request.jwt.claim',true),''),
    nullif(pg_catalog.current_setting('request.jwt.claims',true),''),'{}')::jsonb ->> 'client_id') is not null;
$$;
revoke all on function public.money_has_oauth_client() from public, anon, authenticated, service_role;
grant execute on function public.money_has_oauth_client() to authenticated;

create table public.money_currencies (
  code char(3) primary key check (code = 'INR'),
  exponent smallint not null check (exponent = 2)
);
insert into public.money_currencies(code, exponent) values ('INR', 2);
alter table public.money_currencies enable row level security;
revoke insert, update, delete, truncate on public.money_currencies from anon, authenticated;

create table public.money_institutions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('bank','card_issuer','wallet','broker','rta','depository','amc',
    'epfo','pfrda_cra','post_office','insurer','lender','person','other')),
  name_text text not null check (char_length(btrim(name_text)) between 1 and 120),
  ifsc_prefix text check (ifsc_prefix ~ '^[A-Z]{4}$'),
  sms_senders text[] not null default '{}',
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, id)
);
alter table public.money_institutions enable row level security;
revoke insert, update, delete, truncate on public.money_institutions from anon, authenticated;

create table public.money_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid,
  kind text not null check (kind in ('income','expense')),
  key text not null check (key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  label_text text not null check (char_length(btrim(label_text)) between 1 and 120),
  need text not null default 'flexible' check (need in ('essential','flexible','discretionary')),
  glyph text not null default 'other',
  archived boolean not null default false,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, id),
  unique(user_id, key),
  unique(user_id, id, kind),
  check (id <> parent_id),
  foreign key (user_id,parent_id,kind) references public.money_categories(user_id,id,kind) deferrable
);
alter table public.money_categories enable row level security;
revoke insert, update, delete, truncate on public.money_categories from anon, authenticated;

create table public.money_ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('asset','liability','equity','income','expense')),
  path text not null check (char_length(path) between 1 and 180),
  is_real boolean generated always as (type in ('asset','liability','equity')) stored,
  category_id uuid,
  created_at timestamptz not null default now(),
  unique(user_id, id),
  unique(user_id, id, is_real),
  unique(user_id, path),
  foreign key(user_id, category_id, type) references public.money_categories(user_id,id,kind) deferrable,
  check ((type in ('income','expense')) = (category_id is not null))
);
alter table public.money_ledger_accounts enable row level security;
revoke insert, update, delete, truncate on public.money_ledger_accounts from anon, authenticated;

create table public.money_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  institution_id uuid,
  kind text not null check (kind in ('savings','current','cash','wallet','upi_lite','credit_card','bnpl','loan',
    'fd','rd','ppf','epf','nps','demat','mf_folio','sgb','gold_physical','receivable','payable','property','other_asset')),
  label_text text not null check (char_length(btrim(label_text)) between 1 and 120),
  mask text check (mask ~ '^[0-9]{2,4}$'),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  liquidity text not null check (liquidity in ('liquid','near_liquid','locked','market','liability','illiquid')),
  include_in_available boolean not null default true,
  ledger_account_id uuid not null,
  must_be_real boolean generated always as (true) stored,
  opened_on date not null,
  closed_on date check (closed_on >= opened_on),
  credit_limit_minor bigint check (credit_limit_minor between 0 and 9007199254740991),
  statement_day smallint check (statement_day between 1 and 31),
  due_day smallint check (due_day between 1 and 31),
  coverage text not null default 'manual' check (coverage in ('sms_complete','sms_partial','statement_only','manual','api')),
  status text not null default 'active' check (status in ('active','archived')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind in ('credit_card','bnpl','loan','payable')) = (liquidity = 'liability')),
  check ((status = 'archived') = (closed_on is not null)),
  unique(user_id,id),
  unique(user_id,ledger_account_id),
  unique(user_id,id,ledger_account_id,currency),
  unique(user_id,id,currency),
  foreign key(user_id,institution_id) references public.money_institutions(user_id,id) deferrable,
  foreign key(user_id,ledger_account_id,must_be_real) references public.money_ledger_accounts(user_id,id,is_real) deferrable
);
alter table public.money_accounts enable row level security;
revoke insert, update, delete, truncate on public.money_accounts from anon, authenticated;

create table public.money_counterparties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name_text text not null check (char_length(btrim(name_text)) between 1 and 120),
  kind text not null default 'merchant' check (kind in ('merchant','person','employer','bank','government','self')),
  default_category_id uuid,
  vpa_text text check (char_length(vpa_text) <= 120),
  mcc text check (mcc ~ '^[0-9]{4}$'),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,default_category_id) references public.money_categories(user_id,id) deferrable
);
alter table public.money_counterparties enable row level security;
revoke insert, update, delete, truncate on public.money_counterparties from anon, authenticated;

create table public.money_counterparty_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  counterparty_id uuid not null,
  alias_text text not null check (char_length(btrim(alias_text)) between 1 and 120),
  source text not null check (source in ('statement','sms','notification','receipt','user')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,counterparty_id) references public.money_counterparties(user_id,id) deferrable
);
create unique index money_counterparty_alias_key on public.money_counterparty_aliases(user_id, lower(alias_text));
alter table public.money_counterparty_aliases enable row level security;
revoke insert, update, delete, truncate on public.money_counterparty_aliases from anon, authenticated;

create table public.money_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_no bigint generated always as identity,
  kind text not null check (kind in ('purchase','income','transfer','refund','fee','interest','invest_buy',
    'invest_sell','dividend','opening','adjustment','reversal')),
  status text not null default 'pending' check (status in ('pending','posted','reversed')),
  value_on date not null,
  occurred_at timestamptz,
  posted_at timestamptz,
  counterparty_id uuid,
  merchant_text text check (char_length(merchant_text) <= 120),
  description_text text check (char_length(description_text) <= 2000),
  method text check (method in ('upi','card','netbanking','cash','nach','cheque','wallet','imps','neft','rtgs','other')),
  ref_text text check (char_length(ref_text) <= 120),
  refund_of_entry_id uuid,
  reverses_entry_id uuid,
  reversal_reason_text text check (char_length(reversal_reason_text) <= 600),
  grade text not null default 'reported' check (grade in ('confirmed','derived','alert','reported','estimated','stale','missing')),
  created_via text not null default 'app' check (created_via in ('app','mcp_money','sync','engine','import')),
  created_by_client text check (created_by_client in ('chatgpt','claude','other')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,entry_no),
  unique(user_id,reverses_entry_id),
  foreign key(user_id,counterparty_id) references public.money_counterparties(user_id,id) deferrable,
  foreign key(user_id,refund_of_entry_id) references public.money_entries(user_id,id) deferrable,
  foreign key(user_id,reverses_entry_id) references public.money_entries(user_id,id) deferrable,
  check ((kind = 'reversal') = (reverses_entry_id is not null)),
  check (id <> reverses_entry_id and id <> refund_of_entry_id),
  check ((status <> 'posted' or posted_at is not null) and (status <> 'pending' or posted_at is null))
);
create index money_entries_owner_day on public.money_entries(user_id, value_on desc, id desc);
create index money_entries_owner_party_day on public.money_entries(user_id,counterparty_id,value_on);
create index money_entries_owner_ref on public.money_entries(user_id,ref_text) where ref_text is not null;
create index money_entries_owner_refund on public.money_entries(user_id,refund_of_entry_id) where refund_of_entry_id is not null;
alter table public.money_entries enable row level security;
revoke insert, update, delete, truncate on public.money_entries from anon, authenticated;

create table public.money_postings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid not null,
  ledger_account_id uuid not null,
  account_id uuid,
  amount_minor bigint not null check (amount_minor between -9007199254740991 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  amount_base_minor bigint generated always as (amount_minor) stored,
  must_be_real boolean generated always as (true) stored,
  instrument_id uuid,
  quantity numeric(28,10),
  lot_id uuid,
  created_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable,
  foreign key(user_id,ledger_account_id,must_be_real) references public.money_ledger_accounts(user_id,id,is_real) deferrable,
  foreign key(user_id,account_id,ledger_account_id,currency) references public.money_accounts(user_id,id,ledger_account_id,currency) deferrable,
  check ((instrument_id is null) = (quantity is null)),
  check (instrument_id is not null or lot_id is null)
);
create index money_postings_owner_account on public.money_postings(user_id,account_id,entry_id);
create index money_postings_owner_entry on public.money_postings(user_id,entry_id);
alter table public.money_postings enable row level security;
revoke insert, update, delete, truncate on public.money_postings from anon, authenticated;

create table public.money_classifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid not null,
  splits jsonb not null check (jsonb_typeof(splits) = 'array' and jsonb_array_length(splits) between 1 and 50),
  decided_by text not null check (decided_by in ('user','rule','model','proposal')),
  confidence numeric(5,4) check (confidence between 0 and 1),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,entry_id),
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable
);
alter table public.money_classifications enable row level security;
revoke insert, update, delete, truncate on public.money_classifications from anon, authenticated;

create table public.money_balance_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  as_of timestamptz not null,
  ledger_minor bigint check (ledger_minor between -9007199254740991 and 9007199254740991),
  available_minor bigint check (available_minor between -9007199254740991 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  source text not null check (source in ('statement_open','statement_close','sms','notification','api','manual','passbook')),
  observation_id uuid,
  grade text generated always as (case when source in ('statement_open','statement_close','api','passbook')
    then 'confirmed' when source in ('sms','notification') then 'alert' else 'reported' end) stored,
  created_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,account_id,currency) references public.money_accounts(user_id,id,currency) deferrable,
  check (ledger_minor is not null or available_minor is not null)
);
create index money_balance_observations_latest on public.money_balance_observations(user_id,account_id,as_of desc,id desc);
alter table public.money_balance_observations enable row level security;
revoke insert, update, delete, truncate on public.money_balance_observations from anon, authenticated;

create table public.money_command_resources (
  resource text primary key,
  operations text[] not null check (cardinality(operations) > 0)
);
alter table public.money_command_resources enable row level security;
revoke insert, update, delete, truncate on public.money_command_resources from anon, authenticated;
insert into public.money_command_resources(resource,operations) values
  ('money_accounts',array['create','update','archive','observe_balance']),
  ('money_entries',array['create_manual','create_transfer','reverse','replace','mark_refund','classify','add_note','add_tags']),
  ('money_classifications',array['classify','add_note','add_tags','restore']),
  ('money_categories',array['create','rename','move','archive','set_need']),
  ('money_counterparties',array['create','rename','add_alias','set_default_category']);

-- Journal data contains private money values. It uses its own owner policy
-- instead of an existing study history endpoint.
create table public.money_action_history (
  no bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  resource text not null,
  operation text not null,
  target_id uuid not null,
  source text not null check (source in ('app','mcp_money','sync','engine','import')),
  client text check (client in ('chatgpt','claude','other')),
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index money_action_history_target on public.money_action_history(user_id,resource,target_id,no desc);
alter table public.money_action_history enable row level security;
revoke insert, update, delete, truncate on public.money_action_history from anon, authenticated;

do $policies$
declare
  name text;
begin
  foreach name in array array['money_institutions','money_categories','money_ledger_accounts','money_accounts',
    'money_counterparties','money_counterparty_aliases','money_entries','money_postings','money_classifications',
    'money_balance_observations','money_action_history']
  loop
    execute format('grant select on public.%I to authenticated',name);
    execute format('create policy money_owner_select on public.%I for select to authenticated using
      (user_id = (select auth.uid()) and not (select public.money_has_oauth_client()))',name);
  end loop;
end
$policies$;
