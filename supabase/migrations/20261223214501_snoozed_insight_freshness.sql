-- A fresh matching suggestion updates its evidence and explanation while preserving the owner's status and due date.
create or replace function public.money_insights_save(p_job_id uuid,p_lease_id uuid,p_watermark text,p_suggestions jsonb)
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
    on conflict(user_id,origin_key) do update set source_watermark=excluded.source_watermark,detail=excluded.detail,
      updated_at=pg_catalog.now(),version=money_review_items.version+1
      where money_review_items.status in ('open','snoozed')
        and (money_review_items.source_watermark is distinct from excluded.source_watermark
          or money_review_items.detail is distinct from excluded.detail);
    if found then inserted:=inserted+1; end if;
  end loop;
  update public.money_jobs set status='done',lease_id=null,lease_until=null,updated_at=pg_catalog.clock_timestamp()
    where id=job.id;
  return pg_catalog.jsonb_build_object('status','done','suggestions',inserted,'linked',linked);
end;
$$;
