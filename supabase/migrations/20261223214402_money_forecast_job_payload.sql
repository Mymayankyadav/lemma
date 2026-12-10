-- Route forecasts from Kite, alert intake and import commits through the worker's canonical queue.
create or replace function lemma_money.enqueue_forecast(p_owner uuid) returns void
language plpgsql set search_path='' as $$
begin
  perform lemma_money.queue_forecast(p_owner,60);
end;
$$;

create or replace function public.money_engine_claim(p_job_id uuid,p_lease_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  claimed public.money_jobs%rowtype;
  inputs jsonb;
  stamp timestamptz := pg_catalog.clock_timestamp();
begin
  if pg_catalog.current_setting('role',true)<>'service_role' then
    raise exception 'Money worker session required' using errcode='42501';
  end if;
  if p_lease_id is null then raise exception 'Money job lease required' using errcode='22023'; end if;
  with exhausted as (
    select id from public.money_jobs j
    where kind='forecast' and (p_job_id is null or id=p_job_id) and status in ('queued','running')
      and attempts>=max_attempts and coalesce(lease_until,not_before)<=stamp
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
    order by not_before,id limit 25 for update skip locked
  )
  update public.money_jobs j set status='failed',lease_id=null,lease_until=null,updated_at=stamp
  from exhausted x where j.id=x.id;
  select * into claimed from public.money_jobs j
  where j.kind='forecast' and (p_job_id is null or j.id=p_job_id)
    and j.not_before<=stamp and j.attempts<j.max_attempts
    and not exists(select 1 from public.account_deletion_requests d where d.user_id=j.user_id)
    and (j.status='queued' or j.status='running' and j.lease_until<=stamp)
  order by j.not_before,j.id limit 1 for update skip locked;
  if claimed.id is null then return null; end if;
  -- Legacy enqueue_forecast embedded its exact captured watermark in the job key.
  -- Recover it only for that released format; the normal supersession check still applies.
  if claimed.payload->>'watermark' is null and claimed.idempotency_key ~ '^forecast:wm:[0-9a-f]{64}$' then
    claimed.payload:=coalesce(claimed.payload,'{}'::jsonb)||pg_catalog.jsonb_build_object(
      'watermark',pg_catalog.substr(claimed.idempotency_key,10));
  end if;
  if claimed.payload->>'watermark' is distinct from lemma_money.watermark(claimed.user_id) then
    update public.money_jobs set status='done',cursor=null,lease_id=null,lease_until=null,updated_at=stamp where id=claimed.id;
    return pg_catalog.jsonb_build_object('status','superseded','id',claimed.id);
  end if;
  inputs := case when claimed.payload->>'eventModelVersion'='1' then claimed.payload
    else lemma_money.engine_input(claimed.user_id,claimed.payload ->> 'watermark') end;
  update public.money_jobs set status='running',payload=inputs,attempts=attempts+1,
    lease_id=p_lease_id,lease_until=stamp+interval '2 minutes',updated_at=stamp where id=claimed.id;
  return pg_catalog.jsonb_build_object('status','running','id',claimed.id,'payload',inputs,'cursor',claimed.cursor);
end;
$$;
