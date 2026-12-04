create table public.invest_exposures (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.invest_instruments(id),
  disclosed_on date not null,
  dimension text not null check (dimension in ('security','sector','country','style','currency')),
  key text not null check (char_length(btrim(key)) between 1 and 100),
  weight numeric(12,10) not null check (weight between 0 and 1),
  source text not null check (source in ('amc','exchange','index')),
  created_at timestamptz not null default now(),
  constraint invest_exposures_source_fact unique(instrument_id,disclosed_on,dimension,key,source)
);
alter table public.invest_exposures enable row level security;
revoke insert, update, delete, truncate on public.invest_exposures from anon, authenticated;
