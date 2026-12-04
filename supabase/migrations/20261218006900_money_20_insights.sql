alter table public.money_review_items add column metadata jsonb not null default '{}' check (jsonb_typeof(metadata)='object');
alter table public.money_review_items add column origin_key text;
alter table public.money_review_items add column source_watermark text;
create unique index money_review_items_origin on public.money_review_items(user_id,origin_key);

create function lemma_money.enqueue_insights(p_owner uuid) returns void
language sql set search_path = '' as $$
  insert into public.money_jobs(user_id,kind,idempotency_key,not_before)
  values(p_owner,'insights','insights:'||lemma_money.watermark(p_owner),pg_catalog.now()+interval '1 minute')
  on conflict(user_id,idempotency_key) do nothing;
$$;
revoke all on function lemma_money.enqueue_insights(uuid) from public, anon, authenticated, service_role;

create function lemma_money.enqueue_money_insight_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name in ('money_observations','money_jobs') then
    perform lemma_money.enqueue_insights(new.user_id);
  elsif new.resource not in ('money_grants','money_proposals','money_decisions','money_review_items','money_executions','invest_plans') then
    perform lemma_money.enqueue_insights(new.user_id);
  end if;
  return new;
end;
$$;
revoke all on function lemma_money.enqueue_money_insight_change() from public, anon, authenticated, service_role;
create trigger money_history_insights_queue after insert on public.money_action_history
  for each row execute function lemma_money.enqueue_money_insight_change();
create trigger money_observations_insights_queue after insert on public.money_observations
  for each row execute function lemma_money.enqueue_money_insight_change();
create trigger money_forecast_daily_insights after insert on public.money_jobs
  for each row when (new.kind='forecast') execute function lemma_money.enqueue_money_insight_change();

create function public.money_insights_claim(p_lease_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job public.money_jobs%rowtype;
  watermark text;
  day date;
  output jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or p_lease_id is null then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select * into job from public.money_jobs j where j.kind='insights' and j.not_before<=pg_catalog.clock_timestamp()
    and (j.status='queued' or j.status='running' and j.lease_until<=pg_catalog.clock_timestamp())
    and j.attempts<j.max_attempts order by j.not_before desc,j.id limit 1 for update skip locked;
  if job.id is null then return null; end if;
  watermark:=lemma_money.watermark(job.user_id);
  if job.idempotency_key<>'insights:'||watermark then
    update public.money_jobs set status='done',lease_id=null,lease_until=null,updated_at=pg_catalog.clock_timestamp()
      where id=job.id;
    return pg_catalog.jsonb_build_object('id',job.id,'status','superseded');
  end if;
  update public.money_jobs set status='running',lease_id=p_lease_id,lease_until=pg_catalog.clock_timestamp()+interval '1 minute',
    attempts=attempts+1,updated_at=pg_catalog.clock_timestamp() where id=job.id;
  day:=lemma_money.owner_day(job.user_id);
  select pg_catalog.jsonb_build_object(
    'id',job.id,'owner',job.user_id,'watermark',watermark,'asOfOn',day,
    'entries',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',e.id,'on',e.value_on,
      'occurredAt',e.occurred_at,'kind',e.kind,'amountMinor',p.amount_minor,'merchant',coalesce(e.merchant_text,c.name_text),
      'counterpartyId',e.counterparty_id,'accountId',p.account_id,'reference',e.ref_text,'method',e.method,
      'categoryId',f.splits#>>'{0,categoryId}','version',e.version) order by e.value_on,e.id)
      from (select * from public.money_entries where user_id=job.user_id and status='posted'
        and value_on between day-365 and day and kind not in ('opening','reversal')
        order by value_on desc,id limit 300) e
      join lateral (select account_id,amount_minor from public.money_postings where user_id=e.user_id and entry_id=e.id
        and account_id is not null order by amount_minor,id limit 1) p on true
      left join public.money_classifications f on f.user_id=e.user_id and f.entry_id=e.id
      left join public.money_counterparties c on c.user_id=e.user_id and c.id=e.counterparty_id),'[]'),
    'observations',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'source',
      case o.kind when 'statement_row' then 'statement' when 'card_row' then 'statement' when 'sms' then 'sms'
        when 'notification' then 'notification' when 'receipt' then 'receipt' when 'manual' then 'manual' else 'provider' end,
      'direction',case when o.amount_minor<0 then 'debit' else 'credit' end,'amountMinor',abs(o.amount_minor),
      'on',o.value_on,'observedAt',o.observed_at,'accountId',o.account_id,'accountMask',o.account_hint,
      'merchant',o.counterparty_text,'reference',o.ref_text,'rawHash',o.raw_hash,'pending',false,
      'entryId',(select l.entry_id from public.money_links l where l.user_id=o.user_id and l.observation_id=o.id
        and l.role in ('primary','confirms') order by l.created_at,l.id limit 1),
      'adjustableAmount',false) order by o.value_on,o.id)
      from (select * from public.money_observations o where o.user_id=job.user_id and o.value_on between day-90 and day
        and o.amount_minor is not null and (
          o.kind in ('statement_row','card_row') and exists(select 1 from public.money_import_batches b
            where b.user_id=o.user_id and b.id=o.batch_id and b.status='committed')
          or o.kind not in ('statement_row','card_row') and not exists(select 1 from public.money_links l
            where l.user_id=o.user_id and l.observation_id=o.id
              and l.role in ('primary','confirms','amount_adjust','refund_evidence')))
        order by o.value_on desc,o.id limit 250) o),'[]'),
    'categories',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'key',c.key) order by c.key)
      from (select * from public.money_categories where user_id=job.user_id and not archived order by key limit 100) c),'[]'),
    'categoryRules',lemma_money.category_rule_payload(job.user_id,true),
    'reconciliations',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r.id,'status',r.status,
      'differenceMinor',r.difference_minor,'unmatchedEntries',r.unmatched_entries,'unmatchedRows',r.unmatched_rows)
      order by r.created_at desc,r.id) from (select * from public.money_reconciliations where user_id=job.user_id
        and status='open' order by created_at desc,id limit 30) r),'[]'),
    'series',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',s.label,'status',s.status,'kind',s.kind)
      order by s.label,s.id) from (select * from public.money_series where user_id=job.user_id and status in ('active','proposed')
      order by label,id limit 100) s),'[]'))
  into output;
  return output;
end;
$$;
revoke all on function public.money_insights_claim(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_insights_claim(uuid) to service_role;

create function public.money_insights_save(p_job_id uuid,p_lease_id uuid,p_watermark text,p_suggestions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.money_jobs%rowtype;
  item jsonb;
  kind text;
  ref uuid;
  extra jsonb;
  origin_key_value text;
  priority numeric;
  inserted integer:=0;
  linked integer:=0;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or p_lease_id is null then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if pg_catalog.jsonb_typeof(p_suggestions) is distinct from 'array' or pg_catalog.jsonb_array_length(p_suggestions)>30
    or pg_catalog.octet_length(p_suggestions::text)>40000 then
    raise exception 'Provide at most 30 bounded review suggestions' using errcode='22023';
  end if;
  select * into job from public.money_jobs j where j.id=p_job_id and j.kind='insights';
  if job.id is null then return '{"status":"unavailable"}'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||job.user_id,0));
  select * into job from public.money_jobs j where j.id=p_job_id and j.kind='insights'
    and j.status='running' and j.lease_id=p_lease_id and j.lease_until>pg_catalog.clock_timestamp() for update;
  if job.id is null then return '{"status":"unavailable"}'; end if;
  if p_watermark is distinct from lemma_money.watermark(job.user_id) then
    update public.money_jobs set status='done',lease_id=null,lease_until=null,updated_at=pg_catalog.clock_timestamp()
      where id=job.id;
    return '{"status":"superseded"}';
  end if;

  for item in select value from pg_catalog.jsonb_array_elements(p_suggestions) loop
    perform lemma_money.only_keys(item,array['kind','refId','label','detail','priority','meta'],'review suggestion');
    kind:=item->>'kind';
    ref:=(item->>'refId')::uuid;
    extra:=coalesce(item->'meta','{}');
    priority:=coalesce((item->>'priority')::numeric,0);
    if kind is null or ref is null or pg_catalog.jsonb_typeof(extra) is distinct from 'object'
       or pg_catalog.octet_length(extra::text)>8000 or priority<0 or priority>100000 then
      raise exception 'Invalid review suggestion' using errcode='22023';
    end if;
    if kind='match_uncertain' then
      if not exists(select 1 from public.money_observations where user_id=job.user_id and id=ref) then continue; end if;
      if lemma_money.link_attested_exact_match(job.user_id,ref,extra) then
        linked:=linked+1;
        continue;
      end if;
    elsif kind in ('category_uncertain','duplicate_suspect','series_confirm') then
      if not exists(select 1 from public.money_entries where user_id=job.user_id and id=ref and status='posted') then continue; end if;
    elsif kind='reconcile_difference' then
      if not exists(select 1 from public.money_reconciliations where user_id=job.user_id and id=ref and status='open') then continue; end if;
    else raise exception 'Unknown Money review suggestion kind' using errcode='22023'; end if;
    extra:=extra-array['automaticProposed','sourceSha256'];
    origin_key_value:=lemma_money.digest(kind||':'||ref||':'||extra::text);
    insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority,metadata,origin_key,source_watermark)
    values(job.user_id,kind,ref,lemma_money.text_value(item,'label',120,true),coalesce(lemma_money.text_value(item,'detail',400),''),
      priority,extra,origin_key_value,p_watermark)
    on conflict(user_id,origin_key) do update set source_watermark=excluded.source_watermark,
      updated_at=pg_catalog.now(),version=money_review_items.version+1
      where money_review_items.status='open'
        and money_review_items.source_watermark is distinct from excluded.source_watermark;
    if found then inserted:=inserted+1; end if;
  end loop;
  update public.money_jobs set status='done',lease_id=null,lease_until=null,updated_at=pg_catalog.clock_timestamp()
    where id=job.id;
  return pg_catalog.jsonb_build_object('status','done','suggestions',inserted,'linked',linked);
end;
$$;
revoke all on function public.money_insights_save(uuid,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_insights_save(uuid,uuid,text,jsonb) to service_role;

create function public.money_review_queue(p_limit integer default 5) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p_limit is null or p_limit not between 1 and 5 then
    raise exception 'Use a review batch of 1 to 5 items' using errcode='22023';
  end if;
  return (with handled as (
      select distinct a.target_id from public.money_action_history a where a.user_id=owner_id
        and a.resource='money_review_items' and a.operation in ('accept','complete','dismiss','snooze')
        and a.created_at>=(lemma_money.owner_day(owner_id)::timestamp at time zone (lemma_money.settings(owner_id)->>'timeZone'))
    ), ranked as (
      select r.*,h.target_id is not null as handled, row_number() over(
        partition by h.target_id is not null order by r.priority desc,r.created_at,r.id) as rank
      from public.money_review_items r left join handled h on h.target_id=r.id
      where r.user_id=owner_id and (r.source_watermark is null or r.source_watermark=lemma_money.watermark(owner_id))
        and (r.status='open' and (r.due_on is null or r.due_on<=lemma_money.owner_day(owner_id))
          or r.status='snoozed' and r.due_on<=lemma_money.owner_day(owner_id))
    ), visible as (
      select * from ranked where handled or rank<=greatest(0,5-(select count(*) from handled))
      order by handled desc,priority desc,created_at,id limit p_limit
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',r.id,'version',r.version,'kind',r.kind,'refId',r.ref_id,'label',r.label,'detail',r.detail,
      'priority',r.priority,'dueOn',r.due_on,'status',r.status,'meta',r.metadata||coalesce(rec.item,'{}'),
      'watermark',r.source_watermark) order by r.handled desc,r.priority desc,r.created_at,r.id),'[]')
    from visible r left join lateral (
      select pg_catalog.jsonb_build_object('batchId',q.batch_id,'accountId',q.account_id,'fromOn',q.period_from,'toOn',q.period_to,
        'differenceMinor',q.difference_minor,'unmatchedRows',q.unmatched_rows,'unmatchedEntries',q.unmatched_entries) item
      from public.money_reconciliations q where r.kind='reconcile_difference' and q.user_id=owner_id and q.id=r.ref_id
    ) rec on true);
end;
$$;
revoke all on function public.money_review_queue(integer) from public, anon, authenticated, service_role;
grant execute on function public.money_review_queue(integer) to authenticated;

create function lemma_money.accept_review_item(p_owner uuid,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  r public.money_review_items%rowtype;
  e public.money_entries%rowtype;
  o public.money_observations%rowtype;
  next_id uuid:=pg_catalog.gen_random_uuid();
  related uuid;
  before_value jsonb;
  changes jsonb:='[]';
  child_result jsonb;
  request jsonb;
  new_grade text;
begin
  if p_source<>'app' then raise exception 'Review Money suggestions in Lemma' using errcode='42501'; end if;
  perform lemma_money.require_review_budget(p_owner,p_id);
  select * into r from public.money_review_items where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(r.version,p_expected);
  if r.status not in ('open','snoozed') or r.source_watermark is not null and
      r.source_watermark<>lemma_money.watermark(p_owner) then
    raise exception 'This suggestion changed. Refresh the Money review.' using errcode='P4102';
  end if;
  before_value:=pg_catalog.to_jsonb(r);
  if r.kind='category_uncertain' then
    perform lemma_money.only_keys(p,array['categoryId'],'review approval');
    related:=coalesce((p->>'categoryId')::uuid,(r.metadata->>'categoryId')::uuid,(r.metadata->>'suggestedCategoryId')::uuid);
    select * into e from public.money_entries where user_id=p_owner and id=r.ref_id and status='posted' for update;
    if e.id is null or related is null then raise exception 'Choose a category for this entry' using errcode='22023'; end if;
    child_result:=lemma_money.command_ledger(p_owner,'money_entries','classify',e.id,e.version,
      pg_catalog.jsonb_build_object('categoryId',related),'app',null);
    changes:=child_result->'changed';
  elsif r.kind='match_uncertain' then
    perform lemma_money.only_keys(p,array['entryId'],'review approval');
    related:=coalesce((p->>'entryId')::uuid,(r.metadata->>'entryId')::uuid,(r.metadata->>'targetEntryId')::uuid);
    select * into o from public.money_observations where user_id=p_owner and id=r.ref_id;
    select * into e from public.money_entries where user_id=p_owner and id=related and status='posted' for update;
    if e.id is null or o.id is null or o.amount_minor is null or o.account_id is null
      or o.value_on is null or abs(e.value_on-o.value_on)>3
      or (o.batch_id is not null and not exists(select 1 from public.money_import_batches
        where user_id=p_owner and id=o.batch_id and status='committed'))
      or not exists(select 1 from public.money_postings x where x.user_id=p_owner and x.entry_id=e.id
        and x.account_id=o.account_id and x.amount_minor=o.amount_minor) then
      raise exception 'Select a matching posted entry in the same account' using errcode='22023';
    end if;
    insert into public.money_links(id,user_id,observation_id,entry_id,batch_id,role,statement_row)
    values(next_id,p_owner,o.id,e.id,o.batch_id,'confirms',o.kind in ('statement_row','card_row'));
    new_grade:=case when o.grade='confirmed' then 'confirmed'
      when o.grade='alert' and e.grade='reported' then 'alert' else e.grade end;
    update public.money_entries set version=version+1,updated_at=pg_catalog.now(),grade=new_grade
      where user_id=p_owner and id=e.id;
    changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_entries',e.id,e.version+1),
      lemma_money.change('money_links',next_id,1));
  elsif r.kind='series_confirm' then
    perform lemma_money.only_keys(p,array['label','kind','amountMinor','cadence','nextOn','accountId'],'review approval');
    request:=coalesce(r.metadata->'series',r.metadata,'{}')||p;
    if request='{}'::jsonb then raise exception 'Confirm recurrence, amount, and date' using errcode='22023'; end if;
    if request->>'cadence'=r.metadata->>'period' and request->>'kind'=r.metadata #>> '{series,kind}' then
      if request->>'amountMinor'=r.metadata #>> '{series,amountMinor}'
        and pg_catalog.jsonb_typeof(r.metadata->'amount')='object' then
        request:=request||pg_catalog.jsonb_build_object('amountModel',r.metadata->'amount');
      end if;
      if request->>'nextOn'=r.metadata #>> '{series,nextOn}'
        and pg_catalog.jsonb_typeof(r.metadata->'timing')='array' then
        request:=request||pg_catalog.jsonb_build_object('timingModel',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'offsets',r.metadata->'timing','offsetUnit','business_days','skipProbability',r.metadata->'skipProbability','anchor',r.metadata->'anchor')));
      end if;
    end if;
    if exists(select 1 from public.money_series s where s.user_id=p_owner and s.status in ('active','proposed')
      and lower(s.label)=lower(request->>'label') and s.kind=request->>'kind') then
      raise exception 'This series is already present' using errcode='22023';
    end if;
    child_result:=lemma_money.command_domain(p_owner,'money_series','create',next_id,0,request,'app',null);
    update public.money_series set status='active' where user_id=p_owner and id=next_id;
    perform lemma_money.queue_forecast(p_owner,0);
    changes:=child_result->'changed';
  elsif r.kind='reconcile_difference' then
    perform lemma_money.only_keys(p,array['items'],'review approval');
    if pg_catalog.jsonb_typeof(p->'items') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'items') not between 1 and 20 then
      raise exception 'List the accepted differences for this reconciliation' using errcode='22023';
    end if;
    declare temp public.money_proposals%rowtype;
    begin
      temp.kind:='reconcile_explain';
      temp.patch:=pg_catalog.jsonb_build_object('reconciliationId',r.ref_id,'items',p->'items');
      changes:=lemma_money.apply_money_proposal(p_owner,temp,'{}');
    end;
  else
    perform lemma_money.only_keys(p,array[]::text[],'review approval');
  end if;
  update public.money_review_items set status='done',version=version+1,updated_at=pg_catalog.now()
    where user_id=p_owner and id=p_id returning * into r;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(
    lemma_money.change('money_review_items',p_id,r.version))||changes,'before',before_value,'after',pg_catalog.to_jsonb(r));
end;
$$;
revoke all on function lemma_money.accept_review_item(uuid,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
