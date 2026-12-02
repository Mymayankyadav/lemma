create table public.money_command_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  resource text not null,
  request_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key(user_id,operation_id)
);
alter table public.money_command_receipts enable row level security;
revoke all on public.money_command_receipts from public, anon, authenticated, service_role;

create function lemma_money.only_keys(p jsonb, p_allowed text[], p_field text) returns void
language plpgsql immutable set search_path = '' as $$
declare unknown_key text;
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then
    raise exception '% must be an object', p_field using errcode='22023';
  end if;
  select key into unknown_key from pg_catalog.jsonb_object_keys(p) k(key)
    where not (key=any(p_allowed)) order by key limit 1;
  if found then raise exception 'Unknown % field: %',p_field,unknown_key using errcode='22023'; end if;
end;
$$;
revoke all on function lemma_money.only_keys(jsonb,text[],text) from public, anon, authenticated, service_role;

create function lemma_money.text_value(p jsonb,p_key text,p_limit integer,p_required boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare v text;
begin
  if p -> p_key is null or p -> p_key = 'null'::jsonb then
    if p_required then raise exception '% is required',p_key using errcode='22023'; end if;
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p -> p_key) <> 'string' then
    raise exception '% must be text',p_key using errcode='22023';
  end if;
  v := pg_catalog.btrim(pg_catalog.regexp_replace(normalize(p ->> p_key,NFKC),'[[:cntrl:][:space:]]+',' ','g'));
  if pg_catalog.char_length(v)>p_limit then
    raise exception '% is too long',p_key using errcode='22023';
  end if;
  if p_required and v='' then raise exception '% is required',p_key using errcode='22023'; end if;
  return nullif(v,'');
end;
$$;
revoke all on function lemma_money.text_value(jsonb,text,integer,boolean) from public, anon, authenticated, service_role;

create function lemma_money.minor(p jsonb,p_key text,p_required boolean default true)
returns bigint language plpgsql immutable set search_path = '' as $$
declare v numeric;
begin
  if p -> p_key is null or p -> p_key='null'::jsonb then
    if p_required then raise exception '% is required',p_key using errcode='22023'; end if;
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p -> p_key) <> 'number' or p ->> p_key !~ '^-?(0|[1-9][0-9]{0,15})$' then
    raise exception '% must be an integer number of paise',p_key using errcode='22023';
  end if;
  v := (p ->> p_key)::numeric;
  if pg_catalog.abs(v)>9007199254740991 then
    raise exception '% exceeds the integer paise range',p_key using errcode='22023';
  end if;
  return v::bigint;
end;
$$;
revoke all on function lemma_money.minor(jsonb,text,boolean) from public, anon, authenticated, service_role;

create function lemma_money.civil_date(p jsonb,p_key text,p_default date default null)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if p -> p_key is null or p -> p_key='null'::jsonb then return p_default; end if;
  if pg_catalog.jsonb_typeof(p -> p_key) <> 'string' or p ->> p_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception '% must be an ISO civil date',p_key using errcode='22023';
  end if;
  return (p ->> p_key)::date;
end;
$$;
revoke all on function lemma_money.civil_date(jsonb,text,date) from public, anon, authenticated, service_role;

create function lemma_money.instant(p jsonb,p_key text,p_default timestamptz default null)
returns timestamptz language plpgsql immutable set search_path = '' as $$
begin
  if p -> p_key is null or p -> p_key='null'::jsonb then return p_default; end if;
  if pg_catalog.jsonb_typeof(p -> p_key) <> 'string'
    or p ->> p_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception '% must include its UTC offset',p_key using errcode='22023';
  end if;
  return (p ->> p_key)::timestamptz;
end;
$$;
revoke all on function lemma_money.instant(jsonb,text,timestamptz) from public, anon, authenticated, service_role;

create function lemma_money.require_version(p_actual integer,p_expected integer) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_actual is null then raise exception 'Money record not found' using errcode='P0002'; end if;
  if p_actual is distinct from p_expected then
    raise exception 'Money record changed' using errcode='P4101',detail=p_actual::text;
  end if;
end;
$$;
revoke all on function lemma_money.require_version(integer,integer) from public, anon, authenticated, service_role;

create function lemma_money.change(p_resource text,p_id uuid,p_version integer) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('resource',p_resource,'id',p_id,'version',p_version);
$$;
revoke all on function lemma_money.change(text,uuid,integer) from public, anon, authenticated, service_role;

create function lemma_money.default_category(p_owner uuid,p_kind text) returns uuid
language plpgsql set search_path = '' as $$
declare category_id uuid;
begin
  insert into public.money_categories(user_id,kind,key,label_text)
    values(p_owner,p_kind,'uncategorised.'||p_kind,'Uncategorised')
    on conflict(user_id,key) do nothing;
  select id into category_id from public.money_categories where user_id=p_owner
    and key='uncategorised.'||p_kind and kind=p_kind and not archived;
  if category_id is null then
    raise exception 'Choose an active category' using errcode='22023';
  end if;
  return category_id;
end;
$$;
revoke all on function lemma_money.default_category(uuid,text) from public, anon, authenticated, service_role;

create function lemma_money.classification_splits(p_owner uuid,p_patch jsonb,p_real_amount numeric,p_kind text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  input_split jsonb;
  result jsonb := '[]'::jsonb;
  category_id uuid;
  amount bigint;
  tags jsonb;
begin
  if p_patch ? 'splits' and p_patch ? 'categoryId' and p_patch -> 'categoryId'<>'null'::jsonb then
    raise exception 'Select either categoryId or splits' using errcode='22023';
  end if;
  if not (p_patch ? 'splits') then
    category_id := coalesce((p_patch ->> 'categoryId')::uuid,lemma_money.default_category(p_owner,p_kind));
    p_patch := pg_catalog.jsonb_build_object('splits',pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('categoryId',category_id,'amountBaseMinor',-p_real_amount)));
  end if;
  if pg_catalog.jsonb_typeof(p_patch -> 'splits') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_patch -> 'splits') not between 1 and 50 then
    raise exception 'Provide 1 to 50 classification splits' using errcode='22023';
  end if;
  for input_split in select value from pg_catalog.jsonb_array_elements(p_patch -> 'splits') loop
    perform lemma_money.only_keys(input_split,array['categoryId','amountBaseMinor','amountMinor','noteText','tags'],'split');
    category_id := (input_split ->> 'categoryId')::uuid;
    if not exists(select 1 from public.money_categories where id=category_id and user_id=p_owner and not archived) then
      raise exception 'Category not found' using errcode='22023';
    end if;
    amount := case when input_split ? 'amountBaseMinor' then lemma_money.minor(input_split,'amountBaseMinor')
      else lemma_money.minor(input_split,'amountMinor') end;
    tags := coalesce(input_split -> 'tags','[]'::jsonb);
    if pg_catalog.jsonb_typeof(tags) is distinct from 'array'
      or pg_catalog.jsonb_array_length(tags)>10 or exists(
        select 1 from pg_catalog.jsonb_array_elements(tags) t(v)
        where pg_catalog.jsonb_typeof(t.v) <> 'string' or pg_catalog.char_length(t.v #>> '{}') not between 1 and 40
      ) then raise exception 'Use up to 10 short tags' using errcode='22023'; end if;
    result := result || pg_catalog.jsonb_build_array(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'categoryId',category_id,'amountBaseMinor',amount,'noteText',
      lemma_money.text_value(input_split,'noteText',2000),'tags',tags)));
  end loop;
  if p_real_amount+(select pg_catalog.sum((s.value ->> 'amountBaseMinor')::numeric)
    from pg_catalog.jsonb_array_elements(result) s(value))<>0 then
    raise exception 'Classification splits must balance the entry' using errcode='22023';
  end if;
  return result;
end;
$$;
revoke all on function lemma_money.classification_splits(uuid,jsonb,numeric,text) from public, anon, authenticated, service_role;

create function lemma_money.create_entry(p_owner uuid,p_id uuid,p_patch jsonb,p_source text,p_client text,p_grade text default 'reported')
returns uuid language plpgsql set search_path = '' as $$
declare
  account public.money_accounts%rowtype;
  posting_amount bigint := lemma_money.minor(p_patch,'amountMinor');
  value_date date := lemma_money.civil_date(p_patch,'valueOn',lemma_money.today());
  entry_kind text := coalesce(p_patch->>'kind',case when posting_amount<0 then 'purchase' else 'income' end);
  category_kind text := case when posting_amount<0 then 'expense' else 'income' end;
begin
  perform lemma_money.only_keys(p_patch,array['accountId','valueOn','occurredAt','amountMinor','currency','counterpartyText',
    'merchantText','counterpartyId','method','categoryId','splits','noteText','refText','kind'],'patch');
  -- Resolve an undated chat spend inside the ledger, after its original request was fingerprinted.
  if p_source='mcp_money' and p_patch->>'valueOn' is null then
    value_date:=lemma_money.owner_day(p_owner);
  end if;
  select * into account from public.money_accounts where user_id=p_owner
    and id=(p_patch ->> 'accountId')::uuid and status='active' for update;
  if not found or value_date<account.opened_on then
    raise exception 'Choose an active account and a date on or after its opening' using errcode='22023';
  end if;
  if (posting_amount<0 and entry_kind not in ('purchase','fee'))
    or (posting_amount>0 and entry_kind not in ('income','interest','dividend')) then
    raise exception 'The interest or expense kind disagrees with its ledger direction' using errcode='22023';
  end if;
  if posting_amount=0 or coalesce(p_patch ->> 'currency','INR')<>'INR' then
    raise exception 'Enter a nonzero INR amount' using errcode='22023';
  end if;
  if p_source='mcp_money' and (account.kind not in ('cash','upi_lite') or posting_amount not between -500000 and -1
    or p_patch ?| array['counterpartyId','categoryId','splits','refText','kind']) then
    raise exception 'Chat may record only up to ₹5,000 of spending in cash or UPI Lite' using errcode='42501';
  end if;
  insert into public.money_entries(id,user_id,kind,value_on,occurred_at,counterparty_id,merchant_text,
    description_text,method,ref_text,grade,created_via,created_by_client)
  values(p_id,p_owner,entry_kind,value_date,lemma_money.instant(p_patch,'occurredAt'),
    (p_patch ->> 'counterpartyId')::uuid,coalesce(lemma_money.text_value(p_patch,'counterpartyText',120),
    lemma_money.text_value(p_patch,'merchantText',120)),lemma_money.text_value(p_patch,'noteText',2000),
    p_patch ->> 'method',lemma_money.text_value(p_patch,'refText',120),p_grade,p_source,p_client);
  insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor)
    values(p_owner,p_id,account.ledger_account_id,account.id,posting_amount);
  insert into public.money_classifications(user_id,entry_id,splits,decided_by)
    values(p_owner,p_id,lemma_money.classification_splits(p_owner,p_patch,posting_amount,category_kind),'user');
  update public.money_entries set status='posted',posted_at=pg_catalog.now() where user_id=p_owner and id=p_id;
  perform lemma_money.assert_entry(p_owner,p_id);
  return p_id;
end;
$$;
revoke all on function lemma_money.create_entry(uuid,uuid,jsonb,text,text,text) from public, anon, authenticated, service_role;

create function lemma_money.reverse_entry(p_owner uuid,p_id uuid,p_reason text,p_source text,p_client text)
returns uuid language plpgsql set search_path = '' as $$
declare
  original public.money_entries%rowtype;
  reversal_id uuid := pg_catalog.gen_random_uuid();
begin
  select * into original from public.money_entries where user_id=p_owner and id=p_id for update;
  if not found or original.status<>'posted' then
    raise exception 'Only a posted entry can be reversed' using errcode='22023';
  end if;
  if original.kind in ('opening','invest_buy','invest_sell') then
    raise exception 'Use an opening or investment correction to preserve account and lot history' using errcode='22023';
  end if;
  insert into public.money_entries(id,user_id,kind,value_on,reverses_entry_id,reversal_reason_text,
    grade,created_via,created_by_client)
  values(reversal_id,p_owner,'reversal',greatest(lemma_money.today(),original.value_on),p_id,p_reason,
    'reported',p_source,p_client);
  insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor,currency,
    instrument_id,quantity,lot_id)
  select user_id,reversal_id,ledger_account_id,account_id,-amount_minor,currency,instrument_id,-quantity,lot_id
  from public.money_postings where user_id=p_owner and entry_id=p_id;
  insert into public.money_classifications(user_id,entry_id,splits,decided_by)
  select c.user_id,reversal_id,pg_catalog.jsonb_agg(s.value || pg_catalog.jsonb_build_object(
    'amountBaseMinor', -(s.value ->> 'amountBaseMinor')::bigint) order by s.n),'user'
  from public.money_classifications c cross join lateral pg_catalog.jsonb_array_elements(c.splits) with ordinality s(value,n)
  where c.user_id=p_owner and c.entry_id=p_id group by c.user_id;
  update public.money_entries set status='posted',posted_at=pg_catalog.now() where user_id=p_owner and id=reversal_id;
  update public.money_entries set status='reversed',updated_at=pg_catalog.now(),version=version+1
    where user_id=p_owner and id=p_id;
  perform lemma_money.assert_entry(p_owner,reversal_id);
  return reversal_id;
end;
$$;
revoke all on function lemma_money.reverse_entry(uuid,uuid,text,text,text) from public, anon, authenticated, service_role;

create function lemma_money.command_ledger(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
  p_patch jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  original jsonb;
  updated jsonb;
  changed jsonb := '[]'::jsonb;
  a public.money_accounts%rowtype;
  other public.money_accounts%rowtype;
  e public.money_entries%rowtype;
  c public.money_classifications%rowtype;
  k public.money_categories%rowtype;
  counterparty public.money_counterparties%rowtype;
  kind text;
  liquidity text;
  label text;
  category_key text;
  opened_on date;
  date_value date;
  amount bigint;
  real_amount numeric;
  first_id uuid;
  second_id uuid;
  new_splits jsonb;
  note_value text;
  classification_change jsonb;
begin
  if p_resource='money_accounts' then
    if p_op='create' then
      perform lemma_money.require_version(0,p_expected);
      perform lemma_money.only_keys(p_patch,array['kind','label','labelText','mask','currency','liquidity','institutionId',
        'statementDay','dueDay','creditLimitMinor','coverage','openingBalanceMinor','balanceMinor','openingOn','valueOn',
        'includeInAvailable'],'patch');
      kind := case p_patch ->> 'kind' when 'bank' then 'savings' when 'investment' then 'demat' else p_patch ->> 'kind' end;
      liquidity := case p_patch ->> 'liquidity' when 'instant' then 'liquid' when 'delayed' then 'near_liquid' else
        p_patch ->> 'liquidity' end;
      liquidity := case
        when kind in ('credit_card','bnpl','loan','payable') then 'liability'
        when kind in ('demat','mf_folio') and coalesce(liquidity,'liquid')='liquid' then 'market'
        else coalesce(liquidity,case when kind in ('fd','rd','ppf','epf','nps','sgb') then 'locked' else 'liquid' end)
      end;
      label := coalesce(lemma_money.text_value(p_patch,'labelText',120),lemma_money.text_value(p_patch,'label',120));
      opened_on := lemma_money.civil_date(p_patch,'openingOn',lemma_money.civil_date(p_patch,'valueOn',lemma_money.today()));
      amount := coalesce(lemma_money.minor(p_patch,'openingBalanceMinor',false),lemma_money.minor(p_patch,'balanceMinor',false),0);
      if kind in ('credit_card','bnpl','loan','payable') and amount>0 then amount := -amount; end if;
      if not exists(select 1 from public.money_accounts where user_id=p_owner) then
        perform lemma_money.seed_money_categories(p_owner);
      end if;
      if (select count(*) from public.money_accounts where user_id=p_owner and status='active')>=50 then
        raise exception 'Archive an account before creating another' using errcode='22023';
      end if;
      insert into public.money_ledger_accounts(user_id,type,path)
      values(p_owner,case when liquidity='liability' then 'liability' else 'asset' end,'account:'||p_id) returning id into first_id;
      insert into public.money_accounts(id,user_id,institution_id,kind,label_text,mask,currency,liquidity,ledger_account_id,
        opened_on,credit_limit_minor,statement_day,due_day,coverage,include_in_available)
      values(p_id,p_owner,(p_patch ->> 'institutionId')::uuid,kind,label,p_patch ->> 'mask',coalesce(p_patch ->> 'currency','INR'),
        liquidity,first_id,opened_on,lemma_money.minor(p_patch,'creditLimitMinor',false),(p_patch ->> 'statementDay')::smallint,
        (p_patch ->> 'dueDay')::smallint,coalesce(p_patch ->> 'coverage','manual'),
        coalesce((p_patch ->> 'includeInAvailable')::boolean,liquidity='liquid')) returning * into a;
      -- Even zero is a reported starting balance, distinct from missing evidence.
      insert into public.money_ledger_accounts(user_id,type,path) values(p_owner,'equity','equity:opening')
        on conflict(user_id,path) do nothing;
      select id into second_id from public.money_ledger_accounts where user_id=p_owner and path='equity:opening';
      insert into public.money_entries(user_id,kind,value_on,grade,created_via,created_by_client)
        values(p_owner,'opening',opened_on,'reported',p_source,p_client) returning id into first_id;
      insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor) values
        (p_owner,first_id,a.ledger_account_id,p_id,amount),(p_owner,first_id,second_id,null,-amount);
      update public.money_entries set status='posted',posted_at=pg_catalog.now() where user_id=p_owner and id=first_id;
      perform lemma_money.assert_entry(p_owner,first_id);
      changed := pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,1),lemma_money.change('money_entries',first_id,1));
    else
      select * into a from public.money_accounts where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(a.version,p_expected);
      original := pg_catalog.to_jsonb(a);
      if p_op='update' then
        perform lemma_money.only_keys(p_patch,array['label','labelText','mask','coverage','statementDay','dueDay',
          'creditLimitMinor','liquidity','includeInAvailable'],'patch');
        update public.money_accounts m set
          label_text=coalesce(lemma_money.text_value(p_patch,'labelText',120),lemma_money.text_value(p_patch,'label',120),m.label_text),
          mask=case when p_patch ? 'mask' then p_patch ->> 'mask' else m.mask end,
          coverage=coalesce(p_patch ->> 'coverage',m.coverage),
          statement_day=case when p_patch ? 'statementDay' then (p_patch ->> 'statementDay')::smallint else m.statement_day end,
          due_day=case when p_patch ? 'dueDay' then (p_patch ->> 'dueDay')::smallint else m.due_day end,
          credit_limit_minor=case when p_patch ? 'creditLimitMinor' then lemma_money.minor(p_patch,'creditLimitMinor',false) else m.credit_limit_minor end,
          include_in_available=coalesce((p_patch ->> 'includeInAvailable')::boolean,m.include_in_available),
          liquidity=case when m.liquidity='liability' then m.liquidity
            when p_patch ->> 'liquidity'='instant' then 'liquid' when p_patch ->> 'liquidity'='delayed' then 'near_liquid'
            else coalesce(p_patch ->> 'liquidity',m.liquidity) end,
          version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=p_id returning * into a;
      elsif p_op='archive' then
        perform lemma_money.only_keys(p_patch,array['reason','reasonText'],'patch');
        if a.status<>'active' or lemma_money.ledger_balance(p_owner,p_id,'infinity'::date)<>0
           or exists(select 1 from public.money_postings p join public.money_entries e on e.user_id=p.user_id and e.id=p.entry_id
              where p.user_id=p_owner and p.account_id=p_id and e.status='pending') then
          raise exception 'Clear the balance and pending entries before archiving' using errcode='22023';
        end if;
        update public.money_accounts set status='archived',closed_on=greatest(a.opened_on,lemma_money.today()),
          version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=p_id returning * into a;
      elsif p_op='observe_balance' then
        perform lemma_money.only_keys(p_patch,array['asOf','ledgerMinor','balanceMinor','availableMinor','source','observationId'],'patch');
        if p_source='app' and coalesce(p_patch ->> 'source','manual')<>'manual' then
          raise exception 'Provider balances require evidence' using errcode='42501';
        end if;
        insert into public.money_balance_observations(user_id,account_id,as_of,ledger_minor,available_minor,source,observation_id)
        values(p_owner,p_id,lemma_money.instant(p_patch,'asOf',pg_catalog.now()),
          coalesce(lemma_money.minor(p_patch,'ledgerMinor',false),lemma_money.minor(p_patch,'balanceMinor',false)),
          lemma_money.minor(p_patch,'availableMinor',false),coalesce(p_patch ->> 'source','manual'),
          (p_patch ->> 'observationId')::uuid) returning id into first_id;
        changed := pg_catalog.jsonb_build_array(lemma_money.change('money_balance_observations',first_id,1));
      end if;
    end if;
    updated := pg_catalog.to_jsonb(a);
    if changed='[]'::jsonb then changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,a.version)); end if;
  elsif p_resource='money_entries' then
    if p_op='create_manual' then
      perform lemma_money.require_version(0,p_expected);
      perform lemma_money.create_entry(p_owner,p_id,p_patch,p_source,p_client);
      changed := pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,1));
    elsif p_op='create_transfer' then
      perform lemma_money.require_version(0,p_expected);
      perform lemma_money.only_keys(p_patch,array['fromAccountId','toAccountId','amountMinor','valueOn','refText','noteText'],'patch');
      amount:=lemma_money.minor(p_patch,'amountMinor');
      date_value:=lemma_money.civil_date(p_patch,'valueOn',lemma_money.today());
      select * into a from public.money_accounts where user_id=p_owner and status='active'
        and id=(p_patch ->> 'fromAccountId')::uuid for update;
      select * into other from public.money_accounts where user_id=p_owner and status='active'
        and id=(p_patch ->> 'toAccountId')::uuid for update;
      if a.id is null or other.id is null or a.id=other.id or amount<=0 or date_value<greatest(a.opened_on,other.opened_on) then
        raise exception 'Choose two different active accounts, a positive amount and a valid date' using errcode='22023';
      end if;
      insert into public.money_entries(id,user_id,kind,value_on,description_text,ref_text,created_via,created_by_client)
      values(p_id,p_owner,'transfer',date_value,lemma_money.text_value(p_patch,'noteText',2000),
        lemma_money.text_value(p_patch,'refText',120),p_source,p_client);
      insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor) values
        (p_owner,p_id,a.ledger_account_id,a.id,-amount),(p_owner,p_id,other.ledger_account_id,other.id,amount);
      update public.money_entries set status='posted',posted_at=pg_catalog.now() where user_id=p_owner and id=p_id;
      perform lemma_money.assert_entry(p_owner,p_id);
      changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,1));
    else
      select * into e from public.money_entries where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(e.version,p_expected);
      original:=pg_catalog.to_jsonb(e);
      if p_op in ('reverse','replace') then
        if p_op='reverse' then perform lemma_money.only_keys(p_patch,array['reasonText','reason'],'patch'); end if;
        note_value:=coalesce(lemma_money.text_value(p_patch,'reasonText',600),lemma_money.text_value(p_patch,'reason',600));
        if note_value is null then raise exception 'A reversal reason is required' using errcode='22023'; end if;
        first_id:=lemma_money.reverse_entry(p_owner,p_id,note_value,p_source,p_client);
        changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,e.version+1),lemma_money.change(p_resource,first_id,1));
        if p_op='replace' then
          second_id:=lemma_money.create_entry(p_owner,pg_catalog.gen_random_uuid(),p_patch - array['reasonText','reason'],p_source,p_client);
          changed:=changed||pg_catalog.jsonb_build_array(lemma_money.change(p_resource,second_id,1));
        end if;
      elsif p_op in ('classify','add_note','add_tags') then
        select * into c from public.money_classifications where user_id=p_owner and entry_id=p_id for update;
        if not found then raise exception 'Entry has no classification' using errcode='P0002'; end if;
        classification_change:=lemma_money.command_ledger(p_owner,'money_classifications',p_op,c.id,
          c.version,p_patch,p_source,p_client);
        update public.money_entries set version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id;
        changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,e.version+1))
          || (classification_change -> 'changed');
      elsif p_op='mark_refund' then
        perform lemma_money.only_keys(p_patch,array['refundOfEntryId'],'patch');
        first_id:=(p_patch ->> 'refundOfEntryId')::uuid;
        if e.status<>'posted' or e.kind<>'income' or not exists(
          select 1 from public.money_entries where user_id=p_owner and id=first_id and kind='purchase' and status='posted'
        ) then raise exception 'Link a posted credit to a posted purchase' using errcode='22023'; end if;
        if exists (
          with proposed as (
            select s.value ->> 'categoryId' category, -(s.value ->> 'amountBaseMinor')::numeric amount
            from public.money_classifications c cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
            where c.user_id=p_owner and c.entry_id=p_id
            union all
            select s.value ->> 'categoryId',-(s.value ->> 'amountBaseMinor')::numeric
            from public.money_entries r join public.money_classifications c on c.user_id=r.user_id and c.entry_id=r.id
              cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
            where r.user_id=p_owner and r.refund_of_entry_id=first_id and r.status='posted'
          ), paid as (
            select s.value ->> 'categoryId' category,(s.value ->> 'amountBaseMinor')::numeric amount
            from public.money_classifications c cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
            where c.user_id=p_owner and c.entry_id=first_id
          )
          select 1 from proposed group by category having sum(amount) >
            coalesce((select sum(paid.amount) from paid where paid.category=proposed.category),0)
        ) then raise exception 'Refunds would exceed the original category amount' using errcode='22023'; end if;
        update public.money_entries set kind='refund',refund_of_entry_id=first_id,version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id;
        changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,e.version+1));
      end if;
    end if;
    select pg_catalog.to_jsonb(t) into updated from public.money_entries t where user_id=p_owner and id=p_id;
  elsif p_resource='money_classifications' then
    select * into c from public.money_classifications where user_id=p_owner
      and (id=p_id or entry_id=p_id) order by (id=p_id) desc limit 1 for update;
    perform lemma_money.require_version(c.version,p_expected);
    select * into e from public.money_entries where user_id=p_owner and id=c.entry_id for update;
    if e.status<>'posted' or e.kind in ('reversal','refund') or exists(
      select 1 from public.money_entries where user_id=p_owner and refund_of_entry_id=e.id and status='posted'
    ) then
      raise exception 'This classification is bound to a reversal or refund' using errcode='22023';
    end if;
    original:=pg_catalog.to_jsonb(c);
    if p_op='classify' then
      perform lemma_money.only_keys(p_patch,array['splits','categoryId'],'patch');
      select sum(amount_minor) into real_amount from public.money_postings where user_id=p_owner and entry_id=e.id;
      new_splits:=lemma_money.classification_splits(p_owner,p_patch,real_amount,case when real_amount>0 then 'income' else 'expense' end);
    elsif p_op='restore' then
      perform lemma_money.only_keys(p_patch,array['actionNo'],'patch');
      select before_data -> 'splits' into new_splits from public.money_action_history h
        where h.user_id=p_owner and h.resource=p_resource and h.target_id in (c.id,c.entry_id)
          and no=lemma_money.minor(p_patch,'actionNo') and (h.after_data ->> 'version')::integer=c.version;
      if new_splits is null then raise exception 'Undo the most recent classification change first' using errcode='22023'; end if;
    else
      if p_op='add_note' then
        perform lemma_money.only_keys(p_patch,array['noteText'],'patch');
        new_splits:=pg_catalog.jsonb_set(c.splits,'{0,noteText}',coalesce(pg_catalog.to_jsonb(
          lemma_money.text_value(p_patch,'noteText',2000)),'null'::jsonb),true);
      else
        perform lemma_money.only_keys(p_patch,array['tags'],'patch');
        new_splits:=pg_catalog.jsonb_set(c.splits,'{0,tags}',p_patch -> 'tags',true);
        select sum(amount_minor) into real_amount from public.money_postings where user_id=p_owner and entry_id=e.id;
        new_splits:=lemma_money.classification_splits(p_owner,pg_catalog.jsonb_build_object('splits',new_splits),real_amount,
          case when real_amount>0 then 'income' else 'expense' end);
      end if;
    end if;
    update public.money_classifications set splits=new_splits,decided_by='user',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=c.id returning * into c;
    perform lemma_money.assert_entry(p_owner,c.entry_id);
    updated:=pg_catalog.to_jsonb(c);
    changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,c.id,c.version));
  elsif p_resource='money_categories' then
    if p_op='create' then
      perform lemma_money.require_version(0,p_expected);
      perform lemma_money.only_keys(p_patch,array['label','labelText','kind','key','need','glyph','parentId','essential'],'patch');
      label:=coalesce(lemma_money.text_value(p_patch,'labelText',120),lemma_money.text_value(p_patch,'label',120,true));
      category_key:=coalesce(p_patch ->> 'key','user.'||p_id::text);
      insert into public.money_categories(id,user_id,parent_id,kind,key,label_text,need,glyph)
      values(p_id,p_owner,(p_patch ->> 'parentId')::uuid,coalesce(p_patch ->> 'kind','expense'),category_key,label,
        coalesce(p_patch ->> 'need',case when (p_patch ->> 'essential')::boolean then 'essential' else 'flexible' end),
        coalesce(p_patch ->> 'glyph','other')) returning * into k;
    else
      select * into k from public.money_categories where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(k.version,p_expected);
      original:=pg_catalog.to_jsonb(k);
      if p_op='rename' then
        perform lemma_money.only_keys(p_patch,array['label','labelText'],'patch');
        update public.money_categories set label_text=coalesce(lemma_money.text_value(p_patch,'labelText',120),
          lemma_money.text_value(p_patch,'label',120,true)),version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id returning * into k;
      elsif p_op='move' then
        perform lemma_money.only_keys(p_patch,array['parentId'],'patch');
        first_id:=(p_patch ->> 'parentId')::uuid;
        if exists(with recursive category_tree(id) as (
          select p_id union select c.id from public.money_categories c join category_tree t on c.parent_id=t.id
          where c.user_id=p_owner) select 1 from category_tree where id=first_id) then
          raise exception 'A category cannot be its own ancestor' using errcode='22023';
        end if;
        update public.money_categories set parent_id=first_id,version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id returning * into k;
      elsif p_op='set_need' then
        perform lemma_money.only_keys(p_patch,array['need'],'patch');
        update public.money_categories set need=p_patch ->> 'need',version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id returning * into k;
      else
        perform lemma_money.only_keys(p_patch,array[]::text[],'patch');
        if k.key like 'uncategorised.%' or exists(select 1 from public.money_classifications c
          where c.user_id=p_owner and c.splits @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('categoryId',p_id)))
          or exists(select 1 from public.money_categories where user_id=p_owner and parent_id=p_id and not archived) then
          raise exception 'Move the category history and children before archiving' using errcode='22023';
        end if;
        update public.money_categories set archived=true,version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=p_id returning * into k;
      end if;
    end if;
    updated:=pg_catalog.to_jsonb(k);
    changed:=pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,k.version));
  elsif p_resource='money_counterparties' then
    if p_op='create' then
      perform lemma_money.require_version(0,p_expected);
      perform lemma_money.only_keys(p_patch,array['nameText','kind','defaultCategoryId','vpaText','mcc'],'patch');
      insert into public.money_counterparties(id,user_id,name_text,kind,default_category_id,vpa_text,mcc)
      values(p_id,p_owner,lemma_money.text_value(p_patch,'nameText',120,true),coalesce(p_patch ->> 'kind','merchant'),
        (p_patch ->> 'defaultCategoryId')::uuid,lemma_money.text_value(p_patch,'vpaText',120),p_patch ->> 'mcc') returning * into counterparty;
    else
      select * into counterparty from public.money_counterparties where user_id=p_owner and id=p_id for update;
      perform lemma_money.require_version(counterparty.version,p_expected);
      original:=pg_catalog.to_jsonb(counterparty);
      if p_op='add_alias' then
        perform lemma_money.only_keys(p_patch,array['aliasText'],'patch');
        insert into public.money_counterparty_aliases(user_id,counterparty_id,alias_text,source)
        values(p_owner,p_id,lemma_money.text_value(p_patch,'aliasText',120,true),'user') returning id into first_id;
        changed:=pg_catalog.jsonb_build_array(lemma_money.change('money_counterparty_aliases',first_id,1));
      end if;
      perform lemma_money.only_keys(p_patch,case p_op when 'rename' then array['nameText'] when 'add_alias' then
        array['aliasText'] else array['defaultCategoryId'] end,'patch');
      update public.money_counterparties set
        name_text=case when p_op='rename' then lemma_money.text_value(p_patch,'nameText',120,true) else name_text end,
        default_category_id=case when p_op='set_default_category' then (p_patch ->> 'defaultCategoryId')::uuid else default_category_id end,
        version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=p_id returning * into counterparty;
    end if;
    updated:=pg_catalog.to_jsonb(counterparty);
    changed:=changed||pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,counterparty.version));
  end if;
  return pg_catalog.jsonb_build_object('changed',changed,'before',original,'after',updated);
end;
$$;
revoke all on function lemma_money.command_ledger(uuid,text,text,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;

create function lemma_money.command(p_owner uuid,p jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  request_id uuid;
  target_id uuid;
  resource_name text;
  operation_name text;
  version_expected integer;
  supported text[];
  command_result jsonb;
  prior public.money_command_receipts%rowtype;
  fingerprint text;
  receipt jsonb;
  action_number bigint;
  error_message text;
  error_detail text;
  error_state text;
  idempotency_scope text := p_source || ':' || coalesce(p_client,'');
begin
  perform lemma_money.only_keys(p,array['operationId','schemaVersion','resource','operation','target','expectedVersion','patch'],'envelope');
  if octet_length(p::text)>262144 or p -> 'schemaVersion' is distinct from '1'::jsonb
     or pg_catalog.jsonb_typeof(p -> 'operationId') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p -> 'resource') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p -> 'operation') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p -> 'expectedVersion') is distinct from 'number'
     or p ->> 'expectedVersion' !~ '^(0|[1-9][0-9]{0,8})$'
     or pg_catalog.jsonb_typeof(p -> 'patch') is distinct from 'object' then
    raise exception 'Invalid Money command envelope' using errcode='22023';
  end if;
  perform lemma_money.only_keys(p -> 'target',array['id'],'target');
  request_id:=(p ->> 'operationId')::uuid;
  target_id:=coalesce((p #>> '{target,id}')::uuid,pg_catalog.gen_random_uuid());
  resource_name:=p ->> 'resource';
  operation_name:=p ->> 'operation';
  version_expected:=(p ->> 'expectedVersion')::integer;
  select operations into supported from public.money_command_resources where resource=resource_name;
  if supported is null or not (operation_name=any(supported)) then
    raise exception 'Unsupported Money operation' using errcode='22023';
  end if;

  -- A per-owner lock also serializes sibling facts such as different credits
  -- against the same refund cap and concurrent imports of the same statement.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:' || p_owner,0));
  fingerprint:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(idempotency_scope||':'||p::text,'UTF8')),'hex');
  select * into prior from public.money_command_receipts where user_id=p_owner and operation_id=request_id;
  if found then
    if prior.request_hash=fingerprint then return prior.result; end if;
    return pg_catalog.jsonb_build_object('operationId',request_id,'status','conflict','changed','[]'::jsonb,
      'actionNo',null,'conflict',pg_catalog.jsonb_build_object('message','operationId reused with a different payload'));
  end if;

  perform pg_catalog.set_config('lemma.source',coalesce(p_client,case when p_source='app' then 'app' else 'system' end),true);
  perform pg_catalog.set_config('lemma.tool','money_command',true);
  perform pg_catalog.set_config('lemma.summary','Money '||operation_name,true);
  begin
    if resource_name in ('money_accounts','money_entries','money_classifications','money_categories','money_counterparties') then
      command_result := lemma_money.command_ledger(p_owner,resource_name,operation_name,target_id,version_expected,p -> 'patch',p_source,p_client);
    else
      command_result := lemma_money.command_domain(p_owner,resource_name,operation_name,target_id,version_expected,p -> 'patch',p_source,p_client);
    end if;
    if command_result is null or pg_catalog.jsonb_array_length(command_result -> 'changed')=0 then
      raise exception 'Command did not make a Money change' using errcode='22023';
    end if;
    insert into public.money_action_history(user_id,resource,operation,target_id,source,client,before_data,after_data)
    values(p_owner,resource_name,operation_name,target_id,p_source,p_client,
      case when resource_name='money_payees' and pg_catalog.jsonb_typeof(command_result -> 'before')='object' then (command_result -> 'before') - 'vpa'::text else command_result -> 'before' end,
      case when resource_name='money_payees' and pg_catalog.jsonb_typeof(command_result -> 'after')='object' then (command_result -> 'after') - 'vpa'::text else command_result -> 'after' end)
    returning no into action_number;
    receipt := pg_catalog.jsonb_build_object('operationId',request_id,'status',coalesce(command_result ->> 'status','applied'),
      'changed',command_result -> 'changed','actionNo',action_number,'conflict',null);
    if command_result ? 'result' then
      receipt:=receipt||pg_catalog.jsonb_build_object('result',command_result -> 'result');
    end if;
  exception when sqlstate 'P4101' then
    get stacked diagnostics error_message=message_text,error_detail=pg_exception_detail;
    receipt:=pg_catalog.jsonb_build_object('operationId',request_id,'status','conflict','changed','[]'::jsonb,'actionNo',null,
      'conflict',pg_catalog.jsonb_build_object('message',error_message,'currentVersion',error_detail::integer));
  when data_exception or integrity_constraint_violation or no_data_found or insufficient_privilege or sqlstate 'P4102' then
    get stacked diagnostics error_message=message_text,error_state=returned_sqlstate;
    if error_state not in ('22023','42501','P0002','P4102') then error_message:='Invalid or unavailable Money fields'; end if;
    receipt:=pg_catalog.jsonb_build_object('operationId',request_id,'status','rejected','changed','[]'::jsonb,'actionNo',null,
      'conflict',null,'message',error_message);
  end;

  -- A grant bearer is shown once. Never retain it in a receipt or journal.
  insert into public.money_command_receipts(user_id,operation_id,resource,request_hash,result)
  values(p_owner,request_id,resource_name,fingerprint,case
    when resource_name='money_grants' then receipt #- '{result,token}'
    when resource_name='money_executions' and operation_name='handoff'
      then receipt #- '{result,vpa}' #- '{result,orders}' #- '{result,payeeLabel}' #- '{result,noteText}'
    else receipt end);
  return receipt;
end;
$$;
revoke all on function lemma_money.command(uuid,jsonb,text,text) from public, anon, authenticated, service_role;

create function public.money_command(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return lemma_money.command(lemma_money.owner(),p,'app',null);
end;
$$;
revoke all on function public.money_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_command(jsonb) to authenticated;

create function public.money_command_service(p_user uuid,p_source text,p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role'
    or p_source is null or p_source not in ('sync','engine','import')
    or p_user is null or not exists(select 1 from auth.users where id=p_user) then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  return lemma_money.command(p_user,p,p_source,null);
end;
$$;
revoke all on function public.money_command_service(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_command_service(uuid,text,jsonb) to service_role;
