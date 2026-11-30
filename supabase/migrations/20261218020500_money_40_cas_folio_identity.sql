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

create or replace function lemma_money.invest_import_proofs(p_kind text,p jsonb,p_as_of date) returns jsonb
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

create or replace function lemma_money.command_invest_import(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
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

create or replace function public.money_invest_analytics(p_holding uuid default null,p_from date default null,p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  owner_day date:=lemma_money.owner_day(owner_id);
  date_to date:=coalesce(p_to,owner_day);
  date_from date:=coalesce(p_from,date_to-1830);
  output jsonb;
  factors jsonb;
begin
  if date_from>date_to or date_to>owner_day or date_to-date_from>1830 then
    raise exception 'Choose a completed investment date range up to five years' using errcode='22023';
  end if;
  if p_holding is not null and not exists(select 1 from public.invest_holdings where user_id=owner_id and id=p_holding) then
    raise exception 'Holding not found' using errcode='P0002';
  end if;
  with owned as materialized (
    select h.*,coalesce(i.id,h.instrument_id) pricing_id,lemma_money.holding_priced(owner_id,h) valuation
    from public.invest_holdings h left join public.invest_instruments i on i.isin=h.isin
    where h.user_id=owner_id and (p_holding is null or h.id=p_holding)
  ), holdings_slice as (
    select * from owned order by value_minor desc,id limit 50
  ), trades_slice as materialized (
    select t.* from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
      where t.trade_on between date_from and date_to order by t.trade_on,t.trade_no limit 500
  ), lots_slice as (
    select l.* from public.invest_lots l join owned h on h.id=l.holding_id and h.user_id=l.user_id
      where l.acquired_on<=date_to and l.quantity_open>0 order by l.holding_id,l.acquired_on,l.fifo_seq limit 500
  ), disposals_slice as (
    select d.*,t.trade_on,t.holding_id,l.acquired_on,h.kind,h.tax_class from public.invest_disposals d
      join trades_slice t on t.user_id=d.user_id and t.id=d.trade_id
      join public.invest_lots l on l.user_id=d.user_id and l.id=d.lot_id
      join owned h on h.user_id=t.user_id and h.id=t.holding_id
      order by t.trade_on,d.id limit 500
  ), complete_trades as materialized (
    select t.id,t.holding_id,t.entry_id,t.trade_on as day,t.side,t.units,t.price,t.gross_minor,t.fee_minor,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else t.gross_minor-t.fee_minor end as net_minor,
      'ledger'::text as history_source,t.trade_no as event_order
    from trades_slice t
    union all
    select c.id,c.holding_id,null,c.observed_on,case when c.kind in ('buy','switch_in') then 'buy' else 'sell' end,
      abs(c.units),c.nav_minor/100,
      case when c.kind in ('buy','switch_in') then abs(c.amount_minor)-c.fee_minor else abs(c.amount_minor)+c.fee_minor end,
      c.fee_minor,abs(c.amount_minor),'reported_cas',c.event_no
    from public.invest_external_cashflows c join owned h on h.user_id=c.user_id and h.id=c.holding_id
    where c.observed_on between date_from and date_to and c.kind in ('buy','sell','switch_in','switch_out')
      and not exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)
  ), complete_trade_slice as (
    select * from complete_trades order by day,history_source,event_order limit 500
  ), reported_flow_pairs as materialized (
    select c.*,
      case when c.kind in ('switch_in','switch_out') then (
        select count(*) filter(where x.kind='switch_in')=1 and count(*) filter(where x.kind='switch_out')=1
        from public.invest_external_cashflows x where x.user_id=c.user_id and x.batch_id=c.batch_id
          and x.observed_on=c.observed_on and abs(x.amount_minor)=abs(c.amount_minor)
          and x.kind in ('switch_in','switch_out')) else false end as paired_switch,
      case when c.kind in ('dividend','reinvest') then (
        select count(*) filter(where x.kind='dividend')=1 and count(*) filter(where x.kind='reinvest')=1
        from public.invest_external_cashflows x where x.user_id=c.user_id and x.holding_id=c.holding_id
          and (c.folio_key is not null and x.folio_key=c.folio_key
            or c.folio_key is null and x.folio_key is null and x.batch_id=c.batch_id)
          and x.observed_on=c.observed_on and abs(x.amount_minor)=abs(c.amount_minor)
          and x.kind in ('dividend','reinvest')) else false end as paired_reinvest
    from public.invest_external_cashflows c join owned h on h.user_id=c.user_id and h.id=c.holding_id
    where c.observed_on between date_from and date_to
      and not exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)
  ), report_cashflows as materialized (
    select t.id,t.holding_id,t.trade_on as day,t.side as kind,
      case t.side when 'buy' then t.units else -t.units end units_delta,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else -(t.gross_minor-t.fee_minor) end holding_flow_minor,
      case t.side when 'buy' then t.gross_minor+t.fee_minor else -(t.gross_minor-t.fee_minor) end portfolio_flow_minor,
      'ledger'::text as provenance,t.trade_no event_order
    from trades_slice t
    union all
    select c.id,c.holding_id,c.observed_on,c.kind,c.units,
      case c.kind when 'buy' then abs(c.amount_minor) when 'sell' then -abs(c.amount_minor)
        when 'switch_in' then abs(c.amount_minor) when 'switch_out' then -abs(c.amount_minor)
        when 'dividend' then case when c.paired_reinvest then 0 else -abs(c.amount_minor) end
        when 'reinvest' then 0 else null end,
      case c.kind when 'buy' then abs(c.amount_minor) when 'sell' then -abs(c.amount_minor)
        when 'switch_in' then case when c.paired_switch then 0 end
        when 'switch_out' then case when c.paired_switch then 0 end
        when 'dividend' then case when c.paired_reinvest then 0 else -abs(c.amount_minor) end
        when 'reinvest' then 0 else null end,
      'reported_cas',c.event_no
    from reported_flow_pairs c
  ), cashflow_slice as (
    select * from report_cashflows order by day,provenance,event_order limit 500
  ), instruments as (
    select distinct pricing_id from owned
  ), prices_slice as (
    select p.* from public.invest_prices p join instruments i on i.pricing_id=p.instrument_id
    where p.price_on between date_from and date_to
    order by p.price_on desc,p.instrument_id,p.source limit 1000
  ), exposure_versions as (
    select distinct on (d.instrument_id,d.dimension) d.instrument_id,d.dimension,d.disclosed_on
      from public.invest_exposures d join instruments i on i.pricing_id=d.instrument_id
      where d.disclosed_on<=date_to order by d.instrument_id,d.dimension,d.disclosed_on desc
  ), benchmark_prices as (
    select p.instrument_id,p.price_on,p.price,i.label from public.invest_prices p
      join public.invest_instruments i on i.id=p.instrument_id
      where p.source='index' and p.price_on between date_from and date_to
      order by p.price_on desc,p.instrument_id limit 1000
  ), exposure_slice as (
    select d.* from public.invest_exposures d join exposure_versions v
      on v.instrument_id=d.instrument_id and v.dimension=d.dimension and v.disclosed_on=d.disclosed_on
      order by d.instrument_id,d.dimension,d.weight desc,d.key limit 1000
  ), possible_history as (
    select coalesce(bool_and(h.units is not distinct from
      (select coalesce(sum(t.units_delta),0) from report_cashflows t where t.holding_id=h.id)),false)
      and date_to=owner_day
      and coalesce(bool_and(h.kind<>'mutual_fund' or (h.grade<>'stale' and
        lemma_money.cas_return_basis_known(h.user_id,h.account_id,h.isin))),false)
      and not exists(select 1 from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
        where t.trade_on<date_from)
      and not exists(select 1 from public.invest_external_cashflows c join owned h on h.id=c.holding_id and h.user_id=c.user_id
        where c.observed_on<date_from or (c.kind in ('dividend','reinvest','other','switch_in','switch_out')
          and exists(select 1 from public.invest_trades t where t.user_id=c.user_id and t.holding_id=c.holding_id)))
      and not exists(select 1 from report_cashflows where holding_flow_minor is null) as sufficient
    from owned h
  )
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'fromOn',p_from,'toOn',date_to,'currency','INR',
    'complete',(select sufficient from possible_history) and (select count(*) from report_cashflows)<500,
    'holdings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',h.id,'version',h.version,'accountId',h.account_id,'instrumentId',h.instrument_id,'pricingId',h.pricing_id,
      'label',h.label,'kind',h.kind,'assetClass',h.asset_class,'units',h.valuation->'units','price',h.valuation->'price',
      'costMinor',h.cost_minor,'costKnown',h.cost_known,'valueMinor',h.valuation->'value_minor','grade',h.valuation->'grade',
      'asOf',h.valuation->'as_of','lockedUntil',h.locked_until,'isin',h.isin) order by h.value_minor desc,h.id)
      from holdings_slice h),'[]'),
    'instruments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'holdingId',h.id,'instrumentId',h.instrument_id,'symbol',split_part(i.reference_key,':',2),
      'exchange',upper(split_part(i.reference_key,':',1)),'taxClass',h.tax_class,
      'verifiedAt',q.price_on,'grade',case when q.price_on is not null then 'confirmed' else 'missing' end)
      order by h.id) from holdings_slice h join public.invest_instruments i on i.id=h.pricing_id
      left join lateral(select max(p.price_on) price_on from public.invest_prices p
        where p.instrument_id=i.id and p.source='exchange' and p.price_on<=date_to) q on true
      where i.reference_key ~ '^(nse|bse):[A-Z0-9&.-]{1,30}$'),'[]'),
    'trades',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',t.id,'holdingId',t.holding_id,'entryId',t.entry_id,'on',t.day,'side',t.side,
      'units',t.units::text,'price',t.price::text,'feeMinor',t.fee_minor,'grossMinor',t.gross_minor,
      'netMinor',t.net_minor,'source',t.history_source)
      order by t.day,t.history_source,t.event_order) from complete_trade_slice t),'[]'),
    'cashFlows',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',f.id,'holdingId',f.holding_id,'on',f.day,'kind',f.kind,'unitsDelta',f.units_delta::text,
      'holdingFlowMinor',f.holding_flow_minor,'portfolioFlowMinor',f.portfolio_flow_minor,'source',f.provenance)
      order by f.day,f.provenance,f.event_order) from cashflow_slice f),'[]'),
    'lots',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',l.id,'holdingId',l.holding_id,'tradeId',l.trade_id,'acquiredOn',l.acquired_on,
      'unitsRemaining',l.quantity_open::text,'costMinor',l.cost_minor,
      'originalCostMinor',l.original_cost_minor) order by l.holding_id,l.acquired_on,l.fifo_seq)
      from lots_slice l),'[]'),
    'disposals',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',d.id,'holdingId',d.holding_id,'tradeId',d.trade_id,'lotId',d.lot_id,
      'kind',d.kind,'taxClass',d.tax_class,'on',d.trade_on,'acquiredOn',d.acquired_on,'units',d.units::text,
      'costMinor',d.cost_minor,'proceedsMinor',d.proceeds_minor,'gainMinor',d.proceeds_minor-d.cost_minor)
      order by d.trade_on,d.id) from disposals_slice d),'[]'),
    'prices',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',p.holding_instrument_id,'on',p.price_on,'price',p.price::text,'source',p.source)
      order by p.price_on,p.holding_instrument_id,p.source)
      from (select distinct h.instrument_id as holding_instrument_id,q.price_on,q.price,q.source
        from prices_slice q join owned h on h.pricing_id=q.instrument_id) p),'[]'),
    'benchmarks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',b.instrument_id,'label',b.label,'points',b.points) order by b.label)
      from (select p.instrument_id,p.label,pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',p.price_on,'level',p.price)
        order by p.price_on) points from benchmark_prices p group by p.instrument_id,p.label) b),'[]'),
    'exposures',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'instrumentId',x.instrument_id,'on',x.disclosed_on,'stocks',x.stocks) order by x.instrument_id,x.disclosed_on)
      from (select h.instrument_id,d.disclosed_on,pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stockId',d.key,'weight',d.weight) order by d.weight desc,d.key) stocks
        from exposure_slice d join lateral (select distinct instrument_id from owned where pricing_id=d.instrument_id) h on true
        where d.dimension='security' group by h.instrument_id,d.disclosed_on) x),'[]'),
    'history',(select pg_catalog.jsonb_build_object('assetClasses',array['equity','debt','gold','cash'],
      'rows',pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',v.history_on,'returns',v.real_returns,'cpi',v.cpi)
        order by v.history_on),'provider',v.provider)
      from (select chosen.* from public.invest_market_history chosen
        where chosen.history_on between date_from and date_to and chosen.provider=(
          select x.provider from public.invest_market_history x where x.history_on between date_from and date_to
          group by x.provider order by count(*) desc,x.provider limit 1)
        order by chosen.history_on desc limit 1000) v group by v.provider),
    'coverage',pg_catalog.jsonb_build_object(
      'holdingCount',(select count(*) from owned),'includedHoldings',(select coalesce(pg_catalog.jsonb_agg(id order by id),'[]') from holdings_slice),
      'tradesComplete',(select sufficient from possible_history) and (select count(*) from report_cashflows)<500,
      'portfolioCashflowsComplete',(select sufficient from possible_history)
        and not exists(select 1 from report_cashflows where portfolio_flow_minor is null)
        and (select count(*) from report_cashflows)<500,
      'truncated',(select count(*) from report_cashflows)>=500 or (select count(*) from owned)>50
        or (select count(*) from prices_slice)>=1000 or (select count(*) from disposals_slice)>=500,
      'disclosureMonth',(select pg_catalog.to_char(max(disclosed_on),'YYYY-MM') from exposure_slice),
      'tradeCount',(select count(*) from public.invest_trades t
        join owned h on h.id=t.holding_id and h.user_id=t.user_id where t.trade_on between date_from and date_to),
      'hasPriorActivity',exists(select 1 from public.invest_trades t join owned h on h.id=t.holding_id and h.user_id=t.user_id
        where t.trade_on<date_from),
      'lotsComplete',not exists(select 1 from owned h where h.units is distinct from
        (select coalesce(sum(l.quantity_open),0) from public.invest_lots l where l.user_id=h.user_id and l.holding_id=h.id)),
      'pricesTruncated',(select count(*) from prices_slice)=1000,
      'exposuresTruncated',(select count(*) from exposure_slice)=1000,
      'disposalsTruncated',(select count(*) from disposals_slice)=500,'holdingsAsOfCurrent',true))
  into output;
  if pg_catalog.to_regprocedure('lemma_money.factor_report(date,date)') is not null then
    execute 'select lemma_money.factor_report($1,$2)' into factors using date_from,date_to;
    if factors is not null then
      factors:=factors||pg_catalog.jsonb_build_object('totalReturnInstrumentIds',coalesce((
        select pg_catalog.jsonb_agg(distinct h.instrument_id) from public.invest_holdings h
        join public.invest_instruments i on (i.id=h.instrument_id or h.isin is not null and i.isin=h.isin)
        where h.user_id=owner_id and (p_holding is null or h.id=p_holding)
          and to_jsonb(i)->'amfi_accumulating'='true'::jsonb
          and (to_jsonb(i)->>'amfi_option_on')::date<=date_to),'[]'));
    end if;
  end if;
  return output||pg_catalog.jsonb_build_object('factors',factors);
end;
$$;
