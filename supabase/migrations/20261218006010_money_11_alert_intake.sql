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
