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
