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

create function lemma_money.record_alert(p_owner uuid,item jsonb) returns uuid
language plpgsql set search_path = '' as $$
<<local_state>>
declare
  alert_id uuid:=(item->>'id')::uuid;
  alert_source text:=item->>'source';
  source_kind text;
  source_key text:=lemma_money.text_value(item,'sender',80,true);
  body_hash text:=item->>'bodyHash';
  occurred_at timestamptz:=lemma_money.instant(item,'occurredAt');
  account_id uuid;
  source_id uuid;
  mask text:=item->>'accountMask';
  amount bigint:=lemma_money.minor(item,'amountMinor');
  owner_zone text:=lemma_money.settings(p_owner)->>'timeZone';
begin
  perform lemma_money.only_keys(item,array['id','source','sender','accountMask','amountMinor','currency','occurredAt',
    'reference','merchantText','bodyHash','templateVersion'],'alert');
  if alert_id is null or alert_source is null or alert_source not in ('sms','notification')
    or item->>'currency' is distinct from 'INR' or item->>'templateVersion' is distinct from 'in-bank-v1'
    or amount=0 or occurred_at is null or occurred_at>pg_catalog.now()+interval '2 hours'
    or occurred_at<pg_catalog.now()-interval '370 days' or body_hash is null or body_hash !~ '^[a-f0-9]{64}$'
    or mask is not null and mask !~ '^[0-9]{2,4}$' or source_key !~ '^[A-Za-z0-9_.-]+$' then
    raise exception 'Invalid structured bank alert' using errcode='22023';
  end if;
  source_kind:=case alert_source when 'sms' then 'sms_intake' else 'notification_intake' end;
  select case when count(*)=1 then min(a.id::text)::uuid end into account_id
    from public.money_accounts a where a.user_id=p_owner and a.status='active' and a.mask=local_state.mask;
  if exists(select 1 from public.money_observations o where o.user_id=p_owner and o.raw_hash=body_hash
    and o.kind=alert_source) then return alert_id; end if;
  select s.id into source_id from public.money_sources s where s.user_id=p_owner and s.kind=source_kind
    and s.account_id is not distinct from local_state.account_id order by s.created_at,s.id limit 1;
  if source_id is null then
    insert into public.money_sources(user_id,kind,label,account_id)
      values(p_owner,source_kind,case alert_source when 'sms' then 'Bank SMS' else 'Bank notification' end,account_id)
      returning id into source_id;
  end if;
  insert into public.money_observations(id,user_id,source_id,account_id,kind,observed_at,value_on,amount_minor,
    account_hint,ref_text,counterparty_text,raw_hash,grade)
  values(alert_id,p_owner,source_id,account_id,alert_source,occurred_at,(occurred_at at time zone owner_zone)::date,
    amount,mask,lemma_money.text_value(item,'reference',120),lemma_money.text_value(item,'merchantText',120),body_hash,'alert');
  return alert_id;
end;
$$;
revoke all on function lemma_money.record_alert(uuid,jsonb) from public, anon, authenticated, service_role;

create function public.money_ingest_alerts(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  accepted uuid[]:='{}';
  item jsonb;
  item_id uuid;
begin
  perform lemma_money.only_keys(p,array['ownerId','items'],'alert batch');
  if pg_catalog.jsonb_typeof(p->'ownerId') is distinct from 'string'
    or (p->>'ownerId')::uuid is distinct from owner_id then
    raise exception 'Bank alert owner disagrees with the signed app session' using errcode='42501';
  end if;
  if pg_catalog.jsonb_typeof(p->'items') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'items')>50 then
    raise exception 'Send at most 50 structured bank alerts' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  if not (lemma_money.settings(owner_id)->>'intakeEnabled')::boolean then
    raise exception 'Enable bank alert intake first' using errcode='42501';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p->'items') loop
    begin
      item_id:=lemma_money.record_alert(owner_id,item);
      accepted:=pg_catalog.array_append(accepted,item_id);
    exception when data_exception or integrity_constraint_violation then
      continue;
    end;
  end loop;
  if cardinality(accepted)>0 then perform lemma_money.enqueue_forecast(owner_id); end if;
  return pg_catalog.jsonb_build_object('acceptedIds',accepted);
end;
$$;
revoke all on function public.money_ingest_alerts(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_ingest_alerts(jsonb) to authenticated;

create function lemma_money.command_evidence(p_owner uuid,p_resource text,p_op text,p_id uuid,p_expected integer,
  p_patch jsonb,p_source text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
<<local_state>>
declare
  original public.money_import_batches%rowtype;
  batch public.money_import_batches%rowtype;
  line public.money_import_rows%rowtype;
  obs public.money_observations%rowtype;
  entry_id uuid;
  target_line uuid;
  entry_changes jsonb:='[]'::jsonb;
  disposition text;
  ledger_open numeric;
  ledger_close numeric;
  unmatched_rows integer;
  unmatched_entries integer;
  closes boolean;
  reversal uuid;
  reason text;
begin
  if p_resource='money_observations' then
    perform lemma_money.require_version(0,p_expected);
    if p_source='app' and not (lemma_money.settings(p_owner)->>'intakeEnabled')::boolean then
      raise exception 'Enable bank alert intake first' using errcode='42501';
    end if;
    target_line:=lemma_money.record_alert(p_owner,p_patch||pg_catalog.jsonb_build_object('id',p_id));
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(p_resource,target_line,1)));
  end if;

  select * into original from public.money_import_batches where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(original.version,p_expected);
  if p_op in ('resolve','resolve_row') then
    perform lemma_money.only_keys(p_patch,array['rowId','disposition','entryId','linkedEntryId'],'patch');
    disposition:=p_patch->>'disposition';
    target_line:=(p_patch->>'rowId')::uuid;
    entry_id:=coalesce((p_patch->>'entryId')::uuid,(p_patch->>'linkedEntryId')::uuid);
    if original.status not in ('parsed','needs_review') or disposition not in ('create','link','ignore','review') then
      raise exception 'This statement row cannot be resolved' using errcode='22023';
    end if;
    select * into line from public.money_import_rows where user_id=p_owner and batch_id=p_id and id=target_line for update;
    if not found then raise exception 'Statement row not found' using errcode='P0002'; end if;
    select * into obs from public.money_observations where user_id=p_owner and id=line.observation_id;
    if disposition='link' and (entry_id is null or not exists(
      select 1 from public.money_postings x join public.money_entries e on e.user_id=x.user_id and e.id=x.entry_id
      where x.user_id=p_owner and e.id=entry_id and x.account_id=original.account_id and x.amount_minor=obs.amount_minor
        and e.status='posted' and abs(e.value_on-obs.value_on)<=3
        and not exists(select 1 from public.money_links l where l.user_id=p_owner and l.entry_id=e.id and l.statement_row)
        and not exists(select 1 from public.money_import_rows r where r.user_id=p_owner and r.batch_id=p_id
          and r.id<>line.id and r.linked_entry_id=e.id)
    )) then raise exception 'Choose an eligible entry with the same account and amount' using errcode='22023'; end if;
    update public.money_import_rows r set disposition=local_state.disposition,
      linked_entry_id=case when local_state.disposition='link' then local_state.entry_id end,
      version=version+1,updated_at=pg_catalog.now() where r.user_id=p_owner and r.id=target_line;
    update public.money_import_batches set version=version+1,updated_at=pg_catalog.now(),status=case
      when exists(select 1 from public.money_import_rows r where r.user_id=p_owner and r.batch_id=p_id and r.disposition='review')
      then 'needs_review' else 'parsed' end where user_id=p_owner and id=p_id returning * into batch;
  elsif p_op='commit' then
    perform lemma_money.only_keys(p_patch,array[]::text[],'patch');
    if original.status<>'parsed' or exists(select 1 from pg_catalog.jsonb_array_elements(original.proofs) f
      where f.value->'passed' is distinct from 'true'::jsonb)
      or exists(select 1 from public.money_import_rows r where r.user_id=p_owner and r.batch_id=p_id and r.disposition='review') then
      raise exception 'Resolve every review row and statement proof before importing' using errcode='22023';
    end if;
    for line in select * from public.money_import_rows where user_id=p_owner and batch_id=p_id order by row_number for update loop
      if line.disposition='ignore' then continue; end if;
      select * into obs from public.money_observations where user_id=p_owner and id=line.observation_id;
      entry_id:=line.linked_entry_id;
      if line.disposition='create' then
        entry_id:=lemma_money.create_entry(p_owner,pg_catalog.gen_random_uuid(),pg_catalog.jsonb_build_object(
          'accountId',original.account_id,'valueOn',obs.value_on,'amountMinor',obs.amount_minor,
          'merchantText',obs.counterparty_text,'refText',obs.ref_text),'import',p_client,original.grade);
        update public.money_import_rows set created_entry_id=entry_id,version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=line.id;
        if pg_catalog.jsonb_array_length(entry_changes)<49 then entry_changes:=entry_changes||pg_catalog.jsonb_build_array(
          lemma_money.change('money_entries',entry_id,1)); end if;
      elsif not exists(select 1 from public.money_entries e join public.money_postings j on j.user_id=e.user_id and j.entry_id=e.id
        where e.user_id=p_owner and e.id=entry_id and e.status='posted' and j.account_id=original.account_id and j.amount_minor=obs.amount_minor) then
        raise exception 'A matched entry changed. Review this statement again.' using errcode='22023';
      end if;
      insert into public.money_links(user_id,observation_id,entry_id,batch_id,role,statement_row)
        values(p_owner,obs.id,entry_id,p_id,case line.disposition when 'create' then 'primary' else 'confirms' end,true);
      if original.grade='confirmed' and line.disposition='link' then
        update public.money_entries set grade='confirmed',version=version+1,updated_at=pg_catalog.now()
          where user_id=p_owner and id=entry_id and grade<>'confirmed';
      end if;
    end loop;
    ledger_open:=lemma_money.ledger_balance(p_owner,original.account_id,original.from_on-1);
    ledger_close:=lemma_money.ledger_balance(p_owner,original.account_id,original.to_on);
    select count(*) into unmatched_rows from public.money_import_rows r where r.user_id=p_owner and r.batch_id=p_id and r.disposition='ignore';
    select count(distinct e.id) into unmatched_entries from public.money_entries e
      join public.money_postings p on p.user_id=e.user_id and p.entry_id=e.id
      where e.user_id=p_owner and p.account_id=original.account_id and e.posted_at is not null
        and e.value_on between original.from_on and original.to_on and e.kind not in ('opening','reversal')
        and not exists(select 1 from public.money_links l where l.user_id=p_owner and l.entry_id=e.id and l.batch_id=p_id);
    closes:=ledger_open=original.opening_minor and ledger_close=original.closing_minor and unmatched_rows=0 and unmatched_entries=0;
    insert into public.money_reconciliations(user_id,account_id,batch_id,period_from,period_to,statement_opening_minor,
      statement_closing_minor,ledger_opening_minor,ledger_closing_minor,difference_minor,unmatched_rows,unmatched_entries,status,proof)
    values(p_owner,original.account_id,p_id,original.from_on,original.to_on,original.opening_minor,original.closing_minor,
      ledger_open,ledger_close,ledger_close-original.closing_minor,unmatched_rows,unmatched_entries,
      case when closes then 'balanced' else 'open' end,original.proofs);
    update public.money_import_batches set status='committed',committed_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into batch;
    if not closes then
      insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority)
      values(p_owner,'reconcile_difference',p_id,'Review statement difference',
        'An opening balance, closing balance or unmatched row differs from the recorded ledger.',10);
    end if;
  elsif p_op='rollback' then
    perform lemma_money.only_keys(p_patch,array['reason','reasonText'],'patch');
    reason:=coalesce(lemma_money.text_value(p_patch,'reasonText',600),lemma_money.text_value(p_patch,'reason',600),'Statement rollback');
    if original.status<>'committed' then raise exception 'Only a committed statement can be rolled back' using errcode='22023'; end if;
    for line in select * from public.money_import_rows where user_id=p_owner and batch_id=p_id order by row_number loop
      entry_id:=coalesce(line.created_entry_id,line.linked_entry_id);
      if entry_id is null then continue; end if;
      delete from public.money_links where user_id=p_owner and batch_id=p_id and money_links.entry_id=local_state.entry_id;
      if line.created_entry_id is not null and exists(
        select 1 from public.money_entries where user_id=p_owner and id=entry_id and status='posted'
      ) then
        reversal:=lemma_money.reverse_entry(p_owner,entry_id,reason,'import',p_client);
        if pg_catalog.jsonb_array_length(entry_changes)<48 then entry_changes:=entry_changes||pg_catalog.jsonb_build_array(
          lemma_money.change('money_entries',entry_id,(select version from public.money_entries where user_id=p_owner and id=entry_id)),
          lemma_money.change('money_entries',reversal,1)); end if;
      end if;
      if not exists(select 1 from public.money_links l join public.money_observations o on o.user_id=l.user_id and o.id=l.observation_id
        where l.user_id=p_owner and l.entry_id=local_state.entry_id and o.grade='confirmed') then
        update public.money_entries set grade='reported',updated_at=pg_catalog.now(),version=version+1
          where user_id=p_owner and id=entry_id and grade='confirmed';
      end if;
    end loop;
    update public.money_reconciliations set status='rolled_back',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and batch_id=p_id;
    update public.money_review_items set status='dismissed',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and ref_id=p_id and kind='reconcile_difference' and status='open';
    update public.money_import_batches set status='rolled_back',rolled_back_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into batch;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change(p_resource,p_id,batch.version))||entry_changes,
    'before',pg_catalog.to_jsonb(original),'after',pg_catalog.to_jsonb(batch));
end;
$$;
revoke all on function lemma_money.command_evidence(uuid,text,text,uuid,integer,jsonb,text,text) from public, anon, authenticated, service_role;

create function lemma_money.enqueue_money_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.resource in ('money_accounts','money_entries','money_classifications','money_import_batches','money_obligations',
    'money_series','money_reservations','money_envelopes','money_policies','money_settings') then
    perform lemma_money.enqueue_forecast(new.user_id);
  end if;
  return new;
end;
$$;
revoke all on function lemma_money.enqueue_money_change() from public, anon, authenticated, service_role;
create trigger money_history_queue after insert on public.money_action_history
  for each row execute function lemma_money.enqueue_money_change();
