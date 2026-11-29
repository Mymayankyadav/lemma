create function lemma_money.digest(p text) returns text
language sql immutable strict set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p,'UTF8')),'hex');
$$;
revoke all on function lemma_money.digest(text) from public, anon, authenticated, service_role;

create function lemma_money.import_preview(p_owner uuid,p jsonb,p_grade text) returns jsonb
language plpgsql set search_path = '' as $$
<<local_state>>
declare
  data_row jsonb;
  prior_batch public.money_import_batches%rowtype;
  batch public.money_import_batches%rowtype;
  account public.money_accounts%rowtype;
  source_id uuid;
  observation_id uuid;
  number_row integer:=0;
  invalid_date_row integer;
  invalid_running_row integer;
  row_date date;
  previous_date date;
  from_day date:=lemma_money.civil_date(p,'fromOn');
  to_day date:=lemma_money.civil_date(p,'toOn');
  opening bigint:=lemma_money.minor(p,'openingMinor');
  closing bigint:=lemma_money.minor(p,'closingMinor');
  running numeric:=opening;
  amount bigint;
  stated bigint;
  file_hash text:=lower(lemma_money.text_value(p,'fileHash',64,true));
  proofs jsonb;
  row_status text;
  candidates uuid[];
  reference text;
begin
  perform lemma_money.only_keys(p,array['accountId','fileName','fileHash','template','openingMinor','closingMinor',
    'fromOn','toOn','rows','proofs','objectPath'],'import');
  if pg_catalog.octet_length(p::text)>1200000 or pg_catalog.jsonb_typeof(p->'rows') is distinct from 'array' then
    raise exception 'Provide a bounded set of statement rows' using errcode='22023';
  end if;
  if pg_catalog.jsonb_array_length(p->'rows') not between 1 and 1500 or file_hash !~ '^[a-f0-9]{64}$'
    or from_day is null or to_day is null or to_day-from_day not between 0 and 400 then
    raise exception 'Statement dates, file hash or number of rows are invalid' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||p_owner,0));
  select * into account from public.money_accounts where user_id=p_owner and id=(p->>'accountId')::uuid and status='active';
  if not found then raise exception 'Choose an active account for this statement' using errcode='22023'; end if;
  select * into prior_batch from public.money_import_batches where user_id=p_owner and money_import_batches.file_hash=local_state.file_hash;
  if found then
    if prior_batch.account_id<>account.id then raise exception 'This file already belongs to another account' using errcode='22023'; end if;
    return lemma_money.import_json(p_owner,prior_batch,50);
  end if;

  insert into public.money_sources(user_id,kind,label,account_id)
  values(p_owner,'statement_import','Statement import',account.id) on conflict(user_id,kind,account_id) do nothing;
  select s.id into source_id from public.money_sources s where s.user_id=p_owner and s.kind='statement_import' and s.account_id=account.id;
  insert into public.money_import_batches(user_id,source_id,account_id,file_name,file_hash,template,opening_minor,
    closing_minor,from_on,to_on,grade,object_path)
  values(p_owner,source_id,account.id,lemma_money.text_value(p,'fileName',180,true),file_hash,
    lemma_money.text_value(p,'template',120,true),opening,closing,from_day,to_day,p_grade,
    case when p_grade='confirmed' then lemma_money.text_value(p,'objectPath',500) end) returning * into batch;

  for data_row in select value from pg_catalog.jsonb_array_elements(p->'rows') loop
    perform lemma_money.only_keys(data_row,array['id','valueOn','amountMinor','balanceMinor','narrationText','reference','disposition','linkedEntryId'],'import row');
    number_row:=number_row+1;
    row_date:=lemma_money.civil_date(data_row,'valueOn');
    amount:=lemma_money.minor(data_row,'amountMinor');
    stated:=lemma_money.minor(data_row,'balanceMinor',false);
    reference:=lemma_money.text_value(data_row,'reference',120);
    if row_date is null or amount=0 then raise exception 'Every statement row needs a date and nonzero amount' using errcode='22023'; end if;
    if (row_date not between from_day and to_day or row_date<account.opened_on or row_date<previous_date) and invalid_date_row is null then
      invalid_date_row:=number_row;
    end if;
    running:=running+amount;
    if stated is not null and running<>stated and invalid_running_row is null then invalid_running_row:=number_row; end if;
    previous_date:=row_date;
    insert into public.money_observations(user_id,batch_id,source_id,account_id,kind,value_on,amount_minor,
      balance_after_minor,ref_text,counterparty_text,raw_hash,grade)
    values(p_owner,batch.id,source_id,account.id,case when account.liquidity='liability' then 'card_row' else 'statement_row' end,
      row_date,amount,stated,reference,lemma_money.text_value(data_row,'narrationText',120),
      lemma_money.digest('statement:'||file_hash||':'||number_row),p_grade) returning id into observation_id;

    -- A reference, amount and owner account must all agree for an automatic
    -- link. Multiple possible matches and unreferenced same-day matches wait.
    select array_agg(m.id) into candidates from (
      select e.id from public.money_entries e where e.user_id=p_owner and e.status='posted'
        and abs(e.value_on-row_date)<=3 and e.kind not in ('opening','reversal')
        and (reference is null and e.value_on=row_date or reference is not null and e.ref_text=reference)
        and exists(select 1 from public.money_postings j where j.user_id=p_owner and j.entry_id=e.id
          and j.account_id=account.id and j.amount_minor=amount)
        and not exists(select 1 from public.money_links l where l.user_id=p_owner and l.entry_id=e.id and l.statement_row)
        and not exists(select 1 from public.money_import_rows r where r.user_id=p_owner and r.batch_id=batch.id and r.linked_entry_id=e.id)
      order by e.value_on,e.id limit 2
    ) m;
    row_status:=case when cardinality(candidates)=1 and reference is not null then 'link'
      when cardinality(candidates)>0 then 'review' else 'create' end;
    insert into public.money_import_rows(user_id,batch_id,observation_id,row_number,disposition,linked_entry_id)
    values(p_owner,batch.id,observation_id,number_row,row_status,case when row_status='link' then candidates[1] end);
  end loop;
  proofs:=pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('key','p1','label','Running balances','passed',invalid_running_row is null,
      'detail',case when invalid_running_row is null then 'All supplied running balances agree.' else 'Check the first difference.' end,'row',invalid_running_row)),
    pg_catalog.jsonb_build_object('key','p2','label','Closing balance','passed',running=closing,
      'detail','Opening plus signed rows equals '||running::text||' paise.'),
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('key','p3','label','Statement dates','passed',invalid_date_row is null,
      'detail',case when invalid_date_row is null then 'Rows are in period and date order.' else 'A row is out of period or date order.' end,'row',invalid_date_row)),
    pg_catalog.jsonb_build_object('key','p4','label','File deduplication','passed',true,'detail','The file checksum is unique for this account owner.'));
  update public.money_import_batches set proofs=local_state.proofs,status=case
    when invalid_running_row is not null or invalid_date_row is not null or running<>closing then 'failed'
    when exists(select 1 from public.money_import_rows where user_id=p_owner and batch_id=batch.id and disposition='review') then 'needs_review'
    else 'parsed' end where user_id=p_owner and id=batch.id returning * into batch;
  return lemma_money.import_json(p_owner,batch,50);
end;
$$;
revoke all on function lemma_money.import_preview(uuid,jsonb,text) from public, anon, authenticated, service_role;

create function public.money_import_preview(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return lemma_money.import_preview(lemma_money.owner(),p,'reported');
end;
$$;
revoke all on function public.money_import_preview(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_import_preview(jsonb) to authenticated;

create function public.money_import_preview_service(p_user uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  return lemma_money.import_preview(p_user,p,'confirmed');
end;
$$;
revoke all on function public.money_import_preview_service(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_import_preview_service(uuid,jsonb) to service_role;
