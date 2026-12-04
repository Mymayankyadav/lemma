create table public.money_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  currency char(3) not null default 'INR' references public.money_currencies(code),
  time_zone text not null default 'Asia/Kolkata',
  reserve_minor bigint not null default 0 check (reserve_minor between 0 and 9007199254740991),
  certainty smallint not null default 95 check (certainty in (90,95,99)),
  horizon_days smallint not null default 7 check (horizon_days between 1 and 62),
  count_expected_income boolean not null default true,
  blur_amounts boolean not null default true,
  hide_on_today boolean not null default false,
  retention_years smallint not null default 8 check (retention_years between 1 and 10),
  engine text not null default 'simple' check (engine in ('simple','advanced')),
  intake_enabled boolean not null default false,
  reminders_enabled boolean not null default false,
  review_day smallint check (review_day between 1 and 31),
  upi_handoff_cap_minor bigint not null default 1000000 check (upi_handoff_cap_minor between 1 and 1000000),
  upi_daily_cap_minor bigint not null default 2500000 check (upi_daily_cap_minor between upi_handoff_cap_minor and 10000000),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.money_settings enable row level security;
revoke insert, update, delete, truncate on public.money_settings from anon, authenticated;

create table public.money_series (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  kind text not null check (kind in ('income','expense')),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  cadence text not null check (cadence in ('weekly','monthly','yearly')),
  next_on date not null,
  account_id uuid,
  status text not null default 'proposed' check (status in ('proposed','active','paused','ended')),
  amount_model jsonb not null default '{}',
  timing_model jsonb not null default '{}',
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.money_series enable row level security;
revoke insert, update, delete, truncate on public.money_series from anon, authenticated;

create table public.money_obligations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  kind text not null check (kind in ('bill','income','sip','card_due')),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  due_on date not null,
  account_id uuid,
  series_id uuid,
  entry_id uuid,
  status text not null default 'scheduled' check (status in ('scheduled','paid','skipped')),
  autopay boolean not null default false,
  grade text not null default 'reported' check (grade in ('confirmed','derived','estimated','reported')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,series_id,due_on),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable,
  foreign key(user_id,series_id) references public.money_series(user_id,id) deferrable,
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable
);
create index money_obligations_due on public.money_obligations(user_id,due_on,id) where status='scheduled';
alter table public.money_obligations enable row level security;
revoke insert, update, delete, truncate on public.money_obligations from anon, authenticated;

create table public.money_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  due_on date not null,
  status text not null default 'active' check (status in ('active','released')),
  kind text not null default 'earmark' check (kind in ('earmark','upi_block','card_hold','goal','execution')),
  account_id uuid,
  decision_id uuid,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.money_reservations enable row level security;
revoke insert, update, delete, truncate on public.money_reservations from anon, authenticated;

create table public.money_envelopes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  period text not null check (period in ('week','month','year') or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  category_id uuid,
  budget_minor bigint not null check (budget_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  hard boolean not null default false,
  rollover boolean not null default false,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,category_id) references public.money_categories(user_id,id) deferrable
);
alter table public.money_envelopes enable row level security;
revoke insert, update, delete, truncate on public.money_envelopes from anon, authenticated;

create table public.money_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  kind text not null check (kind in ('reserve','category_cap','purchase_cap','cooldown','duplicate_check',
    'minimum_quality','time_window','transport_risk','spend_control','goal_protection','require_reason')),
  enabled boolean not null default true,
  effect text not null check (effect in ('block','warn')),
  limit_minor bigint check (limit_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  category_id uuid,
  days smallint check (days between 0 and 365),
  params jsonb not null default '{}',
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,category_id) references public.money_categories(user_id,id) deferrable
);
alter table public.money_policies enable row level security;
revoke insert, update, delete, truncate on public.money_policies from anon, authenticated;

create table public.money_wishlist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  amount_minor bigint not null check (amount_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  added_on date not null,
  check_on date not null check (check_on>=added_on),
  status text not null default 'waiting' check (status in ('waiting','ready','bought','dropped')),
  url text check (url ~ '^https://[^[:space:][:control:]]+$' and char_length(url)<=1000),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
alter table public.money_wishlist_items enable row level security;
revoke insert, update, delete, truncate on public.money_wishlist_items from anon, authenticated;

create table public.supply_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  item_class text check (char_length(item_class) <= 80),
  area text not null check (char_length(btrim(area)) between 1 and 60),
  unit text not null check (char_length(btrim(unit)) between 1 and 24),
  daily_rate numeric(28,10) not null default 0 check (daily_rate>=0),
  reorder_at numeric(28,10) not null default 0 check (reorder_at>=0),
  expires_on date,
  archived boolean not null default false,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
alter table public.supply_items enable row level security;
revoke insert, update, delete, truncate on public.supply_items from anon, authenticated;

create table public.supply_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null,
  quantity numeric(28,10) not null check (quantity>=0),
  observed_on date not null,
  observed_at timestamptz not null default now(),
  kind text not null default 'count' check (kind in ('count','purchase','use','waste','level')),
  note_text text check (char_length(note_text)<=120),
  created_via text not null default 'app' check (created_via in ('app','mcp_money','engine','import','sync')),
  unique(user_id,id),
  foreign key(user_id,item_id) references public.supply_items(user_id,id) deferrable
);
create index supply_observations_item_latest on public.supply_observations(user_id,item_id,observed_on desc,observed_at desc,id desc);
alter table public.supply_observations enable row level security;
revoke insert, update, delete, truncate on public.supply_observations from anon, authenticated;
create trigger supply_observations_immutable before update or delete on public.supply_observations
  for each row execute function lemma_money.reject_fact_change();

create table public.supply_list_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null,
  quantity numeric(28,10) not null check (quantity>0),
  status text not null default 'open' check (status in ('open','bought','removed')),
  needed_on date,
  entry_id uuid,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,item_id) references public.supply_items(user_id,id) deferrable,
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable
);
alter table public.supply_list_items enable row level security;
revoke insert, update, delete, truncate on public.supply_list_items from anon, authenticated;

create table public.invest_instruments (
  id uuid primary key default gen_random_uuid(),
  isin text unique check (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
  kind text not null check (kind in ('mutual_fund','stock','etf','epf','ppf','fd','bond','nps','sgb','other')),
  label text not null check (char_length(btrim(label)) between 1 and 160),
  asset_class text not null check (asset_class in ('equity','debt','gold','cash')),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  created_at timestamptz not null default now()
);
alter table public.invest_instruments enable row level security;
revoke insert, update, delete, truncate on public.invest_instruments from anon, authenticated;
grant select on public.invest_instruments to authenticated;
create policy money_reference_select on public.invest_instruments for select to authenticated using (not (select public.money_has_oauth_client()));

create table public.invest_prices (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.invest_instruments(id),
  price_on date not null,
  price numeric(24,10) not null check (price>0),
  source text not null check (source in ('amfi','exchange','index','broker','statement')),
  created_at timestamptz not null default now(),
  unique(instrument_id,price_on,source)
);
alter table public.invest_prices enable row level security;
revoke insert, update, delete, truncate on public.invest_prices from anon, authenticated;
grant select on public.invest_prices to authenticated;
create policy money_reference_select on public.invest_prices for select to authenticated using (not (select public.money_has_oauth_client()));

create table public.invest_holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  instrument_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 160),
  kind text not null check (kind in ('mutual_fund','stock','etf','epf','ppf','fd')),
  asset_class text not null check (asset_class in ('equity','debt','gold','cash')),
  units numeric(28,10) not null default 0 check (units>=0),
  price numeric(24,10) not null default 0 check (price>=0),
  cost_minor bigint not null default 0 check (cost_minor between 0 and 9007199254740991),
  cost_known boolean not null default true,
  value_minor bigint not null default 0 check (value_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  grade text not null default 'reported' check (grade in ('confirmed','derived','reported','estimated','stale','missing')),
  tax_class text check (tax_class in ('equity_stt','specified_debt','listed_other','unlisted_other','slab')),
  as_of timestamptz not null default now(),
  isin text check (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
  locked_until date,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,account_id,instrument_id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.invest_holdings enable row level security;
revoke insert, update, delete, truncate on public.invest_holdings from anon, authenticated;

create table public.invest_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  holding_id uuid not null,
  entry_id uuid not null,
  side text not null check (side in ('buy','sell')),
  trade_on date not null,
  units numeric(28,10) not null check (units>0),
  price numeric(24,10) not null check (price>0),
  gross_minor bigint not null check (gross_minor between 1 and 9007199254740991),
  fee_minor bigint not null check (fee_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,holding_id) references public.invest_holdings(user_id,id) deferrable,
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable
);
alter table public.invest_trades enable row level security;
revoke insert, update, delete, truncate on public.invest_trades from anon, authenticated;
create trigger invest_trades_immutable before update or delete on public.invest_trades
  for each row execute function lemma_money.reject_fact_change();

create table public.invest_lots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  holding_id uuid not null,
  trade_id uuid not null,
  acquired_on date not null,
  fifo_seq bigint generated always as identity,
  quantity_initial numeric(28,10) not null check (quantity_initial>0),
  quantity_open numeric(28,10) not null check (quantity_open between 0 and quantity_initial),
  original_cost_minor bigint not null check (original_cost_minor between 0 and 9007199254740991),
  cost_minor bigint not null check (cost_minor between 0 and original_cost_minor),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,trade_id),
  foreign key(user_id,holding_id) references public.invest_holdings(user_id,id) deferrable,
  foreign key(user_id,trade_id) references public.invest_trades(user_id,id) deferrable
);
create index invest_lots_fifo on public.invest_lots(user_id,holding_id,acquired_on,fifo_seq) where quantity_open>0;
alter table public.invest_lots enable row level security;
revoke insert, update, delete, truncate on public.invest_lots from anon, authenticated;

create table public.invest_disposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trade_id uuid not null,
  lot_id uuid not null,
  units numeric(28,10) not null check (units>0),
  cost_minor bigint not null check (cost_minor between 0 and 9007199254740991),
  proceeds_minor bigint not null check (proceeds_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  created_at timestamptz not null default now(),
  unique(user_id,trade_id,lot_id),
  foreign key(user_id,trade_id) references public.invest_trades(user_id,id) deferrable,
  foreign key(user_id,lot_id) references public.invest_lots(user_id,id) deferrable
);
alter table public.invest_disposals enable row level security;
revoke insert, update, delete, truncate on public.invest_disposals from anon, authenticated;
create trigger invest_disposals_immutable before update or delete on public.invest_disposals
  for each row execute function lemma_money.reject_fact_change();

create table public.money_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  target_minor bigint not null check (target_minor between 1 and 9007199254740991),
  target_on date not null,
  allocated_minor bigint not null default 0 check (allocated_minor between 0 and 9007199254740991),
  monthly_minor bigint not null default 0 check (monthly_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  probability numeric(8,7) check (probability between 0 and 1),
  priority smallint not null default 1 check (priority between 1 and 10),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
alter table public.money_goals enable row level security;
revoke insert, update, delete, truncate on public.money_goals from anon, authenticated;

create table public.invest_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  targets jsonb not null check (jsonb_typeof(targets)='object'),
  bands jsonb not null default '{}',
  include_locked boolean not null default true,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.invest_targets enable row level security;
revoke insert, update, delete, truncate on public.invest_targets from anon, authenticated;

create table public.invest_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('rebalance','harvest_gain','harvest_loss','deploy')),
  legs jsonb not null check (jsonb_typeof(legs)='array' and jsonb_array_length(legs) between 1 and 50),
  status text not null default 'proposed' check (status in ('proposed','accepted','expired','cancelled')),
  watermark text not null,
  scheduled_rebuy_on date,
  basis jsonb not null default '{}' check (jsonb_typeof(basis)='object'),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
alter table public.invest_plans enable row level security;
revoke insert, update, delete, truncate on public.invest_plans from anon, authenticated;

do $policies$
declare t text;
begin
  foreach t in array array['money_settings','money_series','money_obligations','money_reservations','money_envelopes',
    'money_policies','money_wishlist_items','supply_items','supply_observations','supply_list_items','invest_holdings',
    'invest_trades','invest_lots','invest_disposals','money_goals','invest_targets','invest_plans'] loop
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy money_owner_select on public.%I for select to authenticated using
      (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()))',t);
  end loop;
end
$policies$;

insert into public.money_command_resources(resource,operations) values
  ('money_settings',array['update']),
  ('money_series',array['create','update','confirm','pause','end']),
  ('money_obligations',array['create','update','mark_paid','skip']),
  ('money_reservations',array['create','release']),
  ('money_envelopes',array['create','update']),
  ('money_policies',array['create','update','set_enabled']),
  ('money_wishlist',array['add','answer_check','mark_bought','drop']),
  ('money_wishlist_items',array['add','answer_check','mark_bought','drop']),
  ('supply_items',array['create','update','archive','observe']),
  ('supply_observations',array['observe']),
  ('supply_list_items',array['add','mark_bought','remove']),
  ('invest_holdings',array['create','update']),
  ('invest_goals',array['create','update']),
  ('money_goals',array['create','update']),
  ('invest_trades',array['record_trade']),
  ('invest_targets',array['set']),
  ('invest_plans',array['create','accept']);
