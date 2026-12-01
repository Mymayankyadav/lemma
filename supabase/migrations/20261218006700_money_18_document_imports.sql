create table public.invest_import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  cash_account_id uuid,
  kind text not null check (kind in ('cas','depository','tradebook','epf')),
  file_name text not null check (char_length(file_name) between 1 and 180),
  file_hash text not null check (file_hash ~ '^[a-f0-9]{64}$'),
  as_of_on date not null,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  proofs jsonb not null check (jsonb_typeof(proofs)='array'),
  summary jsonb not null check (jsonb_typeof(summary)='object'),
  grade text not null default 'reported' check (grade='reported'),
  status text not null check (status in ('parsed','failed','committed','rejected')),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,file_hash),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable,
  foreign key(user_id,cash_account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.invest_import_batches enable row level security;
revoke insert, update, delete, truncate on public.invest_import_batches from anon, authenticated;

create table public.invest_external_cashflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid not null,
  event_no bigint generated always as identity,
  holding_id uuid not null,
  observed_on date not null,
  kind text not null check (kind in ('buy','sell','switch_in','switch_out','dividend','reinvest','other')),
  amount_minor bigint not null check (amount_minor between -9007199254740991 and 9007199254740991),
  units numeric(28,10) not null,
  nav_minor numeric(24,10) not null check (nav_minor>=0),
  fee_minor bigint not null default 0 check (fee_minor>=0),
  row_hash text not null check (row_hash ~ '^[a-f0-9]{64}$'),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  constraint invest_external_cashflow_fact_key unique(user_id,holding_id,row_hash),
  foreign key(user_id,batch_id) references public.invest_import_batches(user_id,id) deferrable,
  foreign key(user_id,holding_id) references public.invest_holdings(user_id,id) deferrable
);
alter table public.invest_external_cashflows enable row level security;
revoke insert, update, delete, truncate on public.invest_external_cashflows from anon, authenticated;
create trigger invest_external_cashflows_immutable before update or delete on public.invest_external_cashflows
  for each row execute function lemma_money.reject_fact_change();

alter table public.invest_trades add column trade_no bigint generated always as identity;
alter table public.invest_trades add column source_ref_hash text check (source_ref_hash ~ '^[a-f0-9]{64}$');
create unique index invest_trades_import_ref on public.invest_trades(user_id,source_ref_hash) where source_ref_hash is not null;
create unique index invest_holdings_account_isin on public.invest_holdings(user_id,account_id,isin) where isin is not null;

grant select on public.invest_import_batches,public.invest_external_cashflows to authenticated;
create policy money_owner_select on public.invest_import_batches for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
create policy money_owner_select on public.invest_external_cashflows for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
insert into public.money_command_resources(resource,operations) values ('invest_import_batches',array['commit','reject']);

alter table public.invest_external_cashflows add column folio_key text check (folio_key ~ '^[0-9a-f]{64}$');
create index invest_import_cas_account_date on public.invest_import_batches(user_id,account_id,as_of_on desc,id)
  where kind='cas' and status='committed';

create function lemma_money.cas_folio_valuation(p_batch public.invest_import_batches,p_isin text) returns jsonb
language sql stable set search_path='' as $$
  with snapshots as materialized (
    select b.as_of_on,b.updated_at,b.id,f.value as folio,coalesce((select min((t.value->>'on')::date)
      from pg_catalog.jsonb_array_elements(f.value->'transactions') t(value)),b.as_of_on) first_on
    from public.invest_import_batches b
    cross join lateral pg_catalog.jsonb_array_elements(b.payload->'folios') f(value)
    where b.user_id=p_batch.user_id and b.account_id=p_batch.account_id and b.kind='cas'
      and (b.id=p_batch.id or b.status='committed' and b.as_of_on<=p_batch.as_of_on)
      and f.value->>'isin'=p_isin
  ), current_folios as (
    select distinct on (s.folio->>'folioKey') s.as_of_on,s.folio from snapshots s
    where s.folio ? 'folioKey'
    order by s.folio->>'folioKey',s.as_of_on desc,(s.id=p_batch.id) desc,s.updated_at desc,s.id desc
  ), opening_folios as (
    select distinct on (s.folio->>'folioKey') s.folio from snapshots s where s.folio ? 'folioKey'
    order by s.folio->>'folioKey',s.first_on,(s.folio->>'openingUnits')::numeric desc,s.as_of_on,s.id
  ), legacy as (
    select s.as_of_on,sum((s.folio->>'closingUnits')::numeric) units
    from snapshots s where not (s.folio ? 'folioKey') group by s.as_of_on,s.updated_at,s.id
    order by s.as_of_on desc,s.updated_at desc,s.id desc limit 1
  ), bridge as (
    select s.id,sum((s.folio->>'openingUnits')::numeric+coalesce((
      select sum((t.value->>'units')::numeric) from pg_catalog.jsonb_array_elements(s.folio->'transactions') t(value)
      where (t.value->>'on')::date<=l.as_of_on
    ),0)) total,sum(case when s.as_of_on=l.as_of_on then (s.folio->>'closingUnits')::numeric end) at_close
    from snapshots s cross join legacy l
    where s.folio ? 'folioKey' and s.as_of_on>=l.as_of_on group by s.id
  )
  select pg_catalog.jsonb_build_object(
    'units',sum((c.folio->>'closingUnits')::numeric),
    'valueMinor',sum((c.folio->>'valuationMinor')::numeric),
    'mixed',count(distinct c.as_of_on)>1 or count(distinct (c.folio->>'navMinor')::numeric)>1,
    'legacyOn',(select l.as_of_on from legacy l),
    'legacyBridged',not exists(select 1 from legacy) or exists(
      select 1 from bridge b cross join legacy l where coalesce(b.at_close,b.total)=l.units),
    'knownOpening',not exists(select 1 from legacy) and coalesce((
      select bool_and((o.folio->>'openingUnits')::numeric=0) from opening_folios o),false))
  from current_folios c;
$$;
revoke all on function lemma_money.cas_folio_valuation(public.invest_import_batches,text) from public, anon, authenticated, service_role;

create function lemma_money.cas_return_basis_known(p_owner uuid,p_account uuid,p_isin text) returns boolean
language sql stable set search_path='' as $$
  with evidence as materialized (
    select b.id,b.as_of_on,f.value as folio,coalesce((select min((t.value->>'on')::date)
      from pg_catalog.jsonb_array_elements(f.value->'transactions') t(value)),b.as_of_on) first_on
    from public.invest_import_batches b
    cross join lateral pg_catalog.jsonb_array_elements(b.payload->'folios') f(value)
    where b.user_id=p_owner and b.account_id=p_account and b.kind='cas' and b.status='committed'
      and f.value->>'isin'=p_isin
  ), keyed as (
    select distinct on (e.folio->>'folioKey') (e.folio->>'openingUnits')::numeric=0 known
    from evidence e where e.folio ? 'folioKey'
    order by e.folio->>'folioKey',e.first_on,(e.folio->>'openingUnits')::numeric desc,e.as_of_on,e.id
  )
  select case when exists(select 1 from keyed) then
    not exists(select 1 from evidence e where not (e.folio ? 'folioKey'))
      and not exists(select 1 from keyed k where not k.known)
    when exists(select 1 from evidence) then (
      select bool_and((e.folio->>'openingUnits')::numeric=0) from evidence e
      group by e.id order by min(e.first_on),min(e.as_of_on),e.id limit 1)
    else true end;
$$;
revoke all on function lemma_money.cas_return_basis_known(uuid,uuid,text) from public, anon, authenticated, service_role;

create function lemma_money.signed_units(p jsonb,p_key text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare v text:=p->>p_key;
begin
  if v is null or v !~ '^-?(0|[1-9][0-9]{0,13})(\.[0-9]{1,10})?$' then
    raise exception '% must be a decimal unit quantity',p_key using errcode='22023';
  end if;
  return v::numeric;
end;
$$;
revoke all on function lemma_money.signed_units(jsonb,text) from public, anon, authenticated, service_role;

create function lemma_money.proof_step(p_key text,p_label text,p_passed boolean,p_detail text,p_row integer default null) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('key',p_key,'label',p_label,
    'passed',p_passed,'detail',p_detail,'row',p_row));
$$;
revoke all on function lemma_money.proof_step(text,text,boolean,text,integer) from public, anon, authenticated, service_role;

create function lemma_money.invest_import_proofs(p_kind text,p jsonb,p_as_of date) returns jsonb
language plpgsql set search_path = '' as $$
declare
  items jsonb;
  row jsonb;
  tx jsonb;
  row_number integer:=0;
  transaction_number integer;
  draft jsonb:='[]';
  first_units_failure integer;
  first_cash_failure integer;
  row_date date;
  previous_date date;
  units numeric;
  expected_units numeric;
  amount bigint;
  fee bigint;
  opening numeric;
  closing numeric;
  nav numeric;
  expected numeric;
  total numeric:=0;
  employee numeric;
  employer numeric;
  trade_ids text[]:='{}';
  isin text;
  side text;
begin
  if p_kind='cas' then
    perform lemma_money.only_keys(p,array['folios'],'CAS payload');
    items:=p->'folios';
  elsif p_kind='depository' then
    perform lemma_money.only_keys(p,array['holdings','totalMinor'],'depository payload');
    items:=p->'holdings';
  elsif p_kind='tradebook' then
    perform lemma_money.only_keys(p,array['trades'],'tradebook payload');
    items:=p->'trades';
  elsif p_kind='epf' then
    perform lemma_money.only_keys(p,array['openingEmployeeMinor','openingEmployerMinor','months'],'passbook payload');
    employee:=lemma_money.minor(p,'openingEmployeeMinor');
    employer:=lemma_money.minor(p,'openingEmployerMinor');
    items:=p->'months';
  else raise exception 'Choose a supported investment evidence type' using errcode='22023'; end if;
  if pg_catalog.jsonb_typeof(items) is distinct from 'array' or pg_catalog.jsonb_array_length(items) not between 1 and 250 then
    raise exception 'Provide 1 to 250 investment evidence records' using errcode='22023';
  end if;

  if p_kind='cas' and exists(select 1 from pg_catalog.jsonb_array_elements(items) f(value) where f.value ? 'folioKey') then
    if exists(select 1 from pg_catalog.jsonb_array_elements(items) f(value)
        where pg_catalog.jsonb_typeof(f.value->'folioKey') is distinct from 'string'
          or f.value->>'folioKey' !~ '^[0-9a-f]{64}$')
      or exists(select 1 from pg_catalog.jsonb_array_elements(items) f(value)
        group by f.value->>'isin',f.value->>'folioKey' having count(*)>1) then
      raise exception 'Every reported CAS folio needs a unique account-scoped fingerprint for its fund' using errcode='22023';
    end if;
  end if;
  for row in select value from pg_catalog.jsonb_array_elements(items) loop
    row_number:=row_number+1;
    if p_kind<>'epf' then
      isin:=row->>'isin';
      if isin is null or isin !~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$' then
        raise exception 'Investment evidence needs a valid ISIN' using errcode='22023';
      end if;
    end if;
    if p_kind='cas' then
      perform lemma_money.only_keys(row,array['isin','folioKey','label','openingUnits','closingUnits','navMinor','valuationMinor','transactions'],'CAS holding');
      perform lemma_money.text_value(row,'label',160,true);
      opening:=lemma_money.decimal(row,'openingUnits');
      closing:=lemma_money.decimal(row,'closingUnits');
      nav:=lemma_money.decimal(row,'navMinor');
      amount:=lemma_money.minor(row,'valuationMinor');
      expected_units:=opening;
      transaction_number:=0;
      first_units_failure:=null;
      first_cash_failure:=null;
      previous_date:=null;
      if pg_catalog.jsonb_typeof(row->'transactions') is distinct from 'array' or
        pg_catalog.jsonb_array_length(row->'transactions')>250 then raise exception 'Use bounded CAS transactions' using errcode='22023'; end if;
      for tx in select value from pg_catalog.jsonb_array_elements(row->'transactions') loop
        transaction_number:=transaction_number+1;
        perform lemma_money.only_keys(tx,array['on','kind','amountMinor','units','navMinor','balanceUnits','stampDutyMinor'],'CAS transaction');
        if row ? 'folioKey' and not (tx ? 'balanceUnits') then
          raise exception 'An identified CAS transaction needs its reported running unit balance' using errcode='22023';
        end if;
        row_date:=lemma_money.civil_date(tx,'on');
        side:=tx->>'kind';
        units:=lemma_money.signed_units(tx,'units');
        fee:=coalesce(lemma_money.minor(tx,'stampDutyMinor',false),0);
        expected_units:=expected_units+units;
        if row_date is null or row_date>p_as_of or row_date<previous_date or expected_units<0
          or tx ? 'balanceUnits' and abs(expected_units-lemma_money.decimal(tx,'balanceUnits'))>0.001 then
          first_units_failure:=coalesce(first_units_failure,transaction_number);
        end if;
        if side is null or side not in ('buy','sell','switch_in','switch_out','dividend','reinvest','other')
          or fee<0 or side='dividend' and units<>0
          or side in ('buy','switch_in','reinvest') and units<=0 or side in ('sell','switch_out') and units>=0
          or side<>'dividend' and abs(lemma_money.round_even(abs(units)*lemma_money.decimal(tx,'navMinor'))
            -(abs(lemma_money.minor(tx,'amountMinor'))-fee))>100 then
          first_cash_failure:=coalesce(first_cash_failure,transaction_number);
        end if;
        previous_date:=row_date;
      end loop;
      draft:=draft||pg_catalog.jsonb_build_array(
        lemma_money.proof_step('P6','CAS units',first_units_failure is null and abs(expected_units-closing)<=0.001,
          'Opening units plus reported transactions must reach closing units.',first_units_failure),
        lemma_money.proof_step('P7','CAS valuation',amount>=0 and abs(lemma_money.round_even(closing*nav)-amount)<=100,
          'The reported closing units and NAV must reproduce the value within ₹1.',row_number),
        lemma_money.proof_step('P8','CAS allotments',first_cash_failure is null,
          'Transaction amounts must agree with units and NAV after stated stamp duty.',first_cash_failure));
    elsif p_kind='depository' then
      perform lemma_money.only_keys(row,array['isin','label','units','priceMinor','valueMinor'],'depository security');
      perform lemma_money.text_value(row,'label',160,true);
      units:=lemma_money.decimal(row,'units');
      expected:=lemma_money.round_even(units*lemma_money.decimal(row,'priceMinor'));
      amount:=lemma_money.minor(row,'valueMinor');
      total:=total+amount;
      if amount<0 or abs(expected-amount)>100 then first_cash_failure:=coalesce(first_cash_failure,row_number); end if;
    elsif p_kind='tradebook' then
      perform lemma_money.only_keys(row,array['id','on','isin','symbol','exchange','side','units','priceMinor','feeMinor','netMinor'],'tradebook row');
      side:=row->>'side';
      row_date:=lemma_money.civil_date(row,'on');
      units:=lemma_money.decimal(row,'units');
      nav:=lemma_money.decimal(row,'priceMinor');
      amount:=lemma_money.minor(row,'netMinor');
      fee:=lemma_money.minor(row,'feeMinor');
      expected:=lemma_money.round_even(units*nav)+case side when 'BUY' then fee else -fee end;
      draft:=draft||pg_catalog.jsonb_build_array(lemma_money.proof_step('P10','Trade total',
        coalesce(row_date<=p_as_of and side in ('BUY','SELL') and units>0 and nav>0 and fee>=0 and amount>0
          and abs(expected-amount)<=1 and not (lemma_money.text_value(row,'id',80,true)=any(trade_ids)),false),
        'The dated trade identity, quantity, price and charges explain the net amount.',row_number));
      trade_ids:=pg_catalog.array_append(trade_ids,lemma_money.text_value(row,'id',80,true));
    else
      perform lemma_money.only_keys(row,array['month','employeeMinor','employerMinor','epsMinor','employeeClosingMinor',
        'employerClosingMinor','employeeInterestMinor','employerInterestMinor'],'EPF month');
      row_date:=lemma_money.civil_date(pg_catalog.jsonb_build_object('on',(row->>'month')||'-01'),'on');
      employee:=employee+lemma_money.minor(row,'employeeMinor')+coalesce(lemma_money.minor(row,'employeeInterestMinor',false),0);
      employer:=employer+lemma_money.minor(row,'employerMinor')+coalesce(lemma_money.minor(row,'employerInterestMinor',false),0);
      draft:=draft||pg_catalog.jsonb_build_array(lemma_money.proof_step('P11','EPF balances',
        coalesce(row_date<=p_as_of and (previous_date is null or row_date>previous_date)
          and employee>=0 and employer>=0 and lemma_money.minor(row,'epsMinor')>=0
          and employee=lemma_money.minor(row,'employeeClosingMinor')
          and employer=lemma_money.minor(row,'employerClosingMinor'),false),
        'Employee and employer balances close separately. EPS stays outside the investable balance.',row_number));
      previous_date:=row_date;
    end if;
  end loop;
  if p_kind='depository' then
    return pg_catalog.jsonb_build_array(lemma_money.proof_step('P9','Depository valuation',
      first_cash_failure is null and abs(total-lemma_money.minor(p,'totalMinor'))<=100,
      'Holdings agree with reported unit prices and add to the stated depository total.',first_cash_failure));
  end if;
  return draft;
end;
$$;
revoke all on function lemma_money.invest_import_proofs(text,jsonb,date) from public, anon, authenticated, service_role;

create function lemma_money.invest_import_view(b public.invest_import_batches) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',b.id,'accountId',b.account_id,'version',b.version,'kind',b.kind,
    'grade',b.grade,'status',b.status,'proofs',b.proofs,'summary',b.summary,'fileName',b.file_name,
    'asOfOn',b.as_of_on,'createdAt',b.created_at);
$$;
revoke all on function lemma_money.invest_import_view(public.invest_import_batches) from public, anon, authenticated, service_role;

create function public.money_invest_import_preview(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  kind_name text:=p->>'kind';
  document_day date:=lemma_money.civil_date(p,'asOfOn');
  account_id uuid:=(p->>'accountId')::uuid;
  cash_id uuid:=(p->>'cashAccountId')::uuid;
  clean_hash text:=lemma_money.text_value(p,'fileHash',64,true);
  evidence jsonb:=p->'payload';
  proofs jsonb;
  batch public.invest_import_batches%rowtype;
begin
  perform lemma_money.only_keys(p,array['kind','accountId','cashAccountId','fileName','fileHash','asOfOn','payload'],'import');
  if pg_catalog.octet_length(p::text)>600000 or document_day is null or document_day>lemma_money.owner_day(owner_id) then
    raise exception 'Choose a completed statement date and bounded evidence' using errcode='22023';
  end if;
  if not exists(select 1 from public.money_accounts a where a.user_id=owner_id and a.id=account_id
    and a.status='active' and (a.liquidity in ('market','locked') or a.kind='demat')
    and (kind_name<>'epf' or a.kind='epf')) then
    raise exception 'Choose an active account for this investment evidence' using errcode='22023';
  end if;
  if kind_name='tradebook' and not exists(select 1 from public.money_accounts a where a.user_id=owner_id and a.id=cash_id
    and a.id<>account_id and a.status='active' and a.liquidity in ('liquid','near_liquid')) then
    raise exception 'Choose a settlement account for the tradebook' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select * into batch from public.invest_import_batches b where b.user_id=owner_id and b.file_hash=clean_hash;
  if found then
    if batch.account_id<>account_id then raise exception 'This file belongs to another account' using errcode='22023'; end if;
    return lemma_money.invest_import_view(batch);
  end if;
  proofs:=lemma_money.invest_import_proofs(kind_name,evidence,document_day);
  insert into public.invest_import_batches(user_id,account_id,cash_account_id,kind,file_name,file_hash,
    as_of_on,payload,proofs,summary,status)
  values(owner_id,account_id,cash_id,kind_name,lemma_money.text_value(p,'fileName',180,true),clean_hash,
    document_day,evidence,proofs,pg_catalog.jsonb_build_object('checkCount',pg_catalog.jsonb_array_length(proofs),
      'fromBrowser',true,'recordsLedgerCash',kind_name='tradebook'),case when exists(
        select 1 from pg_catalog.jsonb_array_elements(proofs) e(value) where e.value->>'passed'<>'true') then 'failed' else 'parsed' end)
  returning * into batch;
  return lemma_money.invest_import_view(batch);
end;
$$;
revoke all on function public.money_invest_import_preview(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_invest_import_preview(jsonb) to authenticated;

create function public.money_invest_imports() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  return coalesce((select pg_catalog.jsonb_agg(lemma_money.invest_import_view(b) order by b.created_at desc,b.id desc)
    from (select * from public.invest_import_batches where user_id=owner_id order by created_at desc,id desc limit 50) b),'[]');
end;
$$;
revoke all on function public.money_invest_imports() from public, anon, authenticated, service_role;
grant execute on function public.money_invest_imports() to authenticated;

create function lemma_money.external_holding(p_owner uuid,b public.invest_import_batches,
  p_isin text,p_label text,p_kind text,p_units numeric,p_price numeric,p_value bigint)
returns uuid language plpgsql set search_path = '' as $$
declare
  prior public.invest_holdings%rowtype;
  i public.invest_instruments%rowtype;
  holding_id uuid;
  day_zone text:=lemma_money.settings(p_owner)->>'timeZone';
  asset_family text;
begin
  select * into prior from public.invest_holdings where user_id=p_owner and account_id=b.account_id
    and (p_isin is not null and isin=p_isin or p_isin is null and kind=p_kind)
    order by id limit 1 for update;
  select * into i from public.invest_instruments where isin=p_isin;
  asset_family:=coalesce(i.asset_class,case p_kind when 'epf' then 'debt' else 'cash' end);
  if p_units is null or p_price is null or p_value is null or p_units<0 or p_price<0 or p_value<0 then
    raise exception 'Invalid investment evidence balance' using errcode='22023';
  end if;
  if prior.id is null then
    insert into public.invest_holdings(user_id,account_id,instrument_id,label,kind,asset_class,units,price,
      value_minor,as_of,isin,cost_known)
    values(p_owner,b.account_id,coalesce(i.id,pg_catalog.gen_random_uuid()),p_label,p_kind,asset_family,p_units,p_price,
      p_value,b.as_of_on::timestamp at time zone day_zone,p_isin,p_units=0) returning id into holding_id;
  else
    holding_id:=prior.id;
    if p_units<>prior.units and exists(select 1 from public.invest_trades t where t.user_id=p_owner and t.holding_id=prior.id) then
      insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority)
      values(p_owner,'reconcile_difference',b.id,'Check investment units',
        'The document units differ from the recorded portfolio. Review matched trades before changing the holding.',20);
    elsif b.as_of_on>=(prior.as_of at time zone day_zone)::date and
      (prior.grade not in ('confirmed','derived') or b.as_of_on>(prior.as_of at time zone day_zone)::date) then
      update public.invest_holdings set units=p_units,price=p_price,value_minor=p_value,grade='reported',
        as_of=b.as_of_on::timestamp at time zone day_zone,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=prior.id;
    end if;
  end if;
  return holding_id;
end;
$$;
revoke all on function lemma_money.external_holding(uuid,public.invest_import_batches,text,text,text,numeric,numeric,bigint)
  from public, anon, authenticated, service_role;

create function lemma_money.command_invest_import(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
<<local_side>>
declare
  b public.invest_import_batches%rowtype;
  before_value jsonb;
  row jsonb;
  tx jsonb;
  folio_transaction record;
  fingerprint text;
  valuation jsonb;
  legacy_on date;
  known_opening boolean;
  mixed_dates boolean;
  purchase_cost numeric;
  day_zone text:=lemma_money.settings(p_owner)->>'timeZone';
  current_isin text;
  h public.invest_holdings%rowtype;
  holding_id uuid;
  trade_id uuid;
  transaction_on date;
  quantity numeric;
  settled_price numeric;
  paid_fee bigint;
  side text;
  ref_hash text;
  semantic_key text;
  semantic_counts jsonb:='{}';
  tx_count integer;
  recorded integer:=0;
  reused integer:=0;
  updated_holding_count integer:=0;
  position record;
  result jsonb;
begin
  if p_source<>'app' then raise exception 'Review investment evidence in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,array[]::text[],'investment approval');
  select * into b from public.invest_import_batches where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(b.version,p_expected);
  before_value:=lemma_money.invest_import_view(b);
  if p_op='reject' and b.status in ('parsed','failed') then
    update public.invest_import_batches set status='rejected',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into b;
  elsif p_op='commit' and b.status='parsed' then
    if exists(select 1 from pg_catalog.jsonb_array_elements(lemma_money.invest_import_proofs(b.kind,b.payload,b.as_of_on)) t(value)
      where t.value->'passed' is distinct from 'true'::jsonb) then
      raise exception 'Resolve the document arithmetic before importing' using errcode='22023';
    end if;
    if b.kind='tradebook' then
      for row in select value from pg_catalog.jsonb_array_elements(b.payload->'trades') with ordinality t(value,n)
        order by value->>'on',n loop
        current_isin:=row->>'isin';
        transaction_on:=lemma_money.civil_date(row,'on');
        quantity:=lemma_money.decimal(row,'units');
        settled_price:=lemma_money.decimal(row,'priceMinor')/100;
        paid_fee:=lemma_money.minor(row,'feeMinor');
        side:=lower(row->>'side');
        ref_hash:=lemma_money.digest('tradebook:'||b.account_id||':'||lemma_money.text_value(row,'id',80,true));
        if exists(select 1 from public.invest_trades where user_id=p_owner and source_ref_hash=ref_hash) then
          reused:=reused+1;
          continue;
        end if;
        select * into h from public.invest_holdings where user_id=p_owner and account_id=b.account_id and isin=current_isin;
        if h.id is null then
          holding_id:=lemma_money.external_holding(p_owner,b,current_isin,coalesce(lemma_money.text_value(row,'symbol',80),current_isin),
            'stock',0,0,0);
        else
          holding_id:=h.id;
          if exists(select 1 from public.invest_trades t where t.user_id=p_owner and t.holding_id=h.id
            and t.trade_on=transaction_on and t.side=local_side.side and t.units=quantity and t.price=settled_price
            and t.fee_minor=paid_fee and t.source_ref_hash is null) then
            raise exception 'A manual trade matches this file. Reconcile the duplicate before committing.' using errcode='22023';
          end if;
        end if;
        trade_id:=pg_catalog.gen_random_uuid();
        result:=lemma_money.record_trade(p_owner,trade_id,0,pg_catalog.jsonb_build_object('holdingId',holding_id,
          'cashAccountId',b.cash_account_id,'side',side,'tradeOn',transaction_on,'units',quantity,
          'price',pg_catalog.trim_scale(settled_price),'feeMinor',paid_fee,'sourceRefHash',ref_hash),'import',null);
        recorded:=recorded+1;
      end loop;
    elsif b.kind='cas' then
      for position in select t.value->>'isin' isin,min(t.value->>'label') as label,
          sum(lemma_money.decimal(t.value,'openingUnits')) opening_units,
          sum(lemma_money.decimal(t.value,'closingUnits')) units,
          max(lemma_money.decimal(t.value,'navMinor'))/100 price,sum(lemma_money.minor(t.value,'valuationMinor')) value_minor,
          count(distinct lemma_money.decimal(t.value,'navMinor')) differing_nav,
          bool_and(t.value ? 'folioKey') keyed
        from pg_catalog.jsonb_array_elements(b.payload->'folios') t(value) group by t.value->>'isin' loop
        if position.differing_nav>1 then raise exception 'Use one valuation date and NAV per fund' using errcode='22023'; end if;
        valuation:=lemma_money.cas_folio_valuation(b,position.isin);
        legacy_on:=null;
        known_opening:=position.opening_units=0;
        mixed_dates:=false;
        if position.keyed then
          if valuation->'legacyBridged' is distinct from 'true'::jsonb then
            raise exception 'This subset cannot be joined to older unidentified folios. Import a complete statement spanning the older balance first.' using errcode='22023';
          end if;
          legacy_on:=(valuation->>'legacyOn')::date;
          position.units:=(valuation->>'units')::numeric;
          position.value_minor:=(valuation->>'valueMinor')::numeric;
          known_opening:=valuation->'knownOpening'='true'::jsonb;
          mixed_dates:=valuation->'mixed'='true'::jsonb;
        elsif valuation->>'units' is not null then
          raise exception 'Read this file again to identify its folios before updating the recorded fund' using errcode='22023';
        end if;
        holding_id:=lemma_money.external_holding(p_owner,b,position.isin,position.label,'mutual_fund',
          position.units,position.price,position.value_minor::bigint);
        if mixed_dates then
          update public.invest_holdings m set grade='stale'
            where m.user_id=p_owner and m.id=holding_id and m.grade='reported'
              and (m.as_of at time zone day_zone)::date=b.as_of_on;
        end if;
        updated_holding_count:=updated_holding_count+1;
        for folio_transaction in select entry.value event,folio.value->>'folioKey' as fingerprint
          from pg_catalog.jsonb_array_elements(b.payload->'folios') folio(value)
          cross join lateral pg_catalog.jsonb_array_elements(folio.value->'transactions') entry(value)
          where folio.value->>'isin'=position.isin loop
          tx:=folio_transaction.event;
          fingerprint:=folio_transaction.fingerprint;
          transaction_on:=lemma_money.civil_date(tx,'on');
          if legacy_on is not null and transaction_on<=legacy_on then
            reused:=reused+1;
            continue;
          end if;
          quantity:=lemma_money.signed_units(tx,'units');
          settled_price:=lemma_money.decimal(tx,'navMinor');
          paid_fee:=coalesce(lemma_money.minor(tx,'stampDutyMinor',false),0);
          side:=tx->>'kind';
          if fingerprint is null then
            semantic_key:=lemma_money.digest(pg_catalog.jsonb_build_array(transaction_on,side,quantity,settled_price,
              lemma_money.minor(tx,'amountMinor'),paid_fee)::text);
          else
            semantic_key:=lemma_money.digest(pg_catalog.jsonb_build_array('cas-folio-v1',fingerprint,transaction_on,side,
              pg_catalog.trim_scale(quantity),pg_catalog.trim_scale(settled_price),lemma_money.minor(tx,'amountMinor'),
              paid_fee,pg_catalog.trim_scale(lemma_money.decimal(tx,'balanceUnits')))::text);
          end if;
          tx_count:=coalesce((semantic_counts->>semantic_key)::integer,0)+1;
          semantic_counts:=pg_catalog.jsonb_set(semantic_counts,array[semantic_key],pg_catalog.to_jsonb(tx_count),true);
          ref_hash:=lemma_money.digest(semantic_key||':'||tx_count);
          insert into public.invest_external_cashflows(user_id,batch_id,holding_id,observed_on,kind,amount_minor,units,nav_minor,fee_minor,row_hash,folio_key)
          values(p_owner,b.id,holding_id,transaction_on,side,lemma_money.minor(tx,'amountMinor'),quantity,settled_price,paid_fee,ref_hash,fingerprint)
          on conflict on constraint invest_external_cashflow_fact_key do nothing;
          if found then recorded:=recorded+1; else reused:=reused+1; end if;
        end loop;
        if position.keyed or known_opening then
          purchase_cost:=null;
          if known_opening and not mixed_dates and position.units>0 then
            select sum(abs(x.amount_minor)) into purchase_cost from public.invest_external_cashflows x
            where x.user_id=p_owner and x.holding_id=local_side.holding_id
            having bool_and(x.kind='buy') and sum(x.units)=position.units;
          end if;
          update public.invest_holdings m set cost_minor=coalesce(purchase_cost,0),cost_known=purchase_cost is not null,
            version=version+1,updated_at=pg_catalog.now()
          where m.user_id=p_owner and m.id=holding_id and (m.as_of at time zone day_zone)::date=b.as_of_on
            and m.grade in ('reported','stale')
            and (m.cost_minor is distinct from coalesce(purchase_cost,0) or m.cost_known is distinct from (purchase_cost is not null))
            and not exists(select 1 from public.invest_trades t where t.user_id=p_owner and t.holding_id=m.id);
        end if;
        semantic_counts:='{}'::jsonb;
      end loop;
    elsif b.kind='depository' then
      if exists(select 1 from pg_catalog.jsonb_array_elements(b.payload->'holdings') t(value)
        group by t.value->>'isin' having count(*)>1) then raise exception 'Check duplicate securities in this document' using errcode='22023'; end if;
      for row in select value from pg_catalog.jsonb_array_elements(b.payload->'holdings') loop
        holding_id:=lemma_money.external_holding(p_owner,b,row->>'isin',lemma_money.text_value(row,'label',160,true),
          'stock',lemma_money.decimal(row,'units'),lemma_money.decimal(row,'priceMinor')/100,lemma_money.minor(row,'valueMinor'));
        updated_holding_count:=updated_holding_count+1;
      end loop;
    else
      row:=b.payload->'months'->-1;
      paid_fee:=lemma_money.minor(row,'employeeClosingMinor')+lemma_money.minor(row,'employerClosingMinor');
      holding_id:=lemma_money.external_holding(p_owner,b,null,'EPF balance','epf',paid_fee::numeric/100,1,paid_fee);
      updated_holding_count:=1;
    end if;
    update public.invest_import_batches set status='committed',version=version+1,updated_at=pg_catalog.now(),
      summary=summary||pg_catalog.jsonb_build_object('recorded',recorded,'reused',reused,'holdingCount',updated_holding_count)
      where user_id=p_owner and id=p_id returning * into b;
  else
    raise exception 'This investment evidence is already resolved or has a failed proof' using errcode='22023';
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('invest_import_batches',p_id,b.version)),
    'before',before_value,'after',lemma_money.invest_import_view(b),'result',lemma_money.invest_import_view(b));
end;
$$;
revoke all on function lemma_money.command_invest_import(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
