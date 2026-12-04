create or replace function public.money_match_learning_inputs(p_job_id uuid,p_lease_id uuid,p_watermark text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid;
  today date;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or p_lease_id is null then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select j.user_id into owner_id from public.money_jobs j where j.id=p_job_id and j.kind='insights'
    and j.status='running' and j.lease_id=p_lease_id and j.lease_until>pg_catalog.statement_timestamp()
    and j.idempotency_key='insights:'||p_watermark;
  if owner_id is null or p_watermark is distinct from lemma_money.watermark(owner_id) then return null; end if;
  today:=lemma_money.owner_day(owner_id);
  return (with reviewed as materialized (
    select a observation,l.entry_id
    from public.money_observations a
    join public.money_links l on l.user_id=a.user_id and l.observation_id=a.id
      and l.decided_by='review' and l.role='confirms'
    where a.user_id=owner_id and a.kind in ('sms','notification') and a.grade='alert'
      and a.value_on between today-180 and today and a.account_id is not null and a.amount_minor<>0
      and exists(select 1 from public.money_review_items r join public.money_action_history h
        on h.user_id=r.user_id and h.target_id=r.id and h.resource='money_review_items' and h.operation='accept'
        and h.source='app'
        where r.user_id=a.user_id and r.ref_id=a.id and r.kind='match_uncertain' and r.status='done')
    order by a.value_on desc,a.id limit 50
  ), labelled as (
    select (r.observation).id incoming_id,lemma_money.match_learning_row(r.observation) incoming,
      lemma_money.match_learning_row(peer.observation) statement,peer.entry_id=r.entry_id matched
    from reviewed r
    join public.money_links accepted on accepted.user_id=owner_id and accepted.entry_id=r.entry_id and accepted.statement_row
    join public.money_observations accepted_row on accepted_row.user_id=owner_id and accepted_row.id=accepted.observation_id
    join public.money_import_batches accepted_batch on accepted_batch.user_id=owner_id and accepted_batch.id=accepted_row.batch_id
      and accepted_batch.status='committed' and accepted_batch.grade='confirmed'
    join lateral (
      select s observation,l.entry_id
      from public.money_observations s
      join public.money_links l on l.user_id=s.user_id and l.observation_id=s.id and l.statement_row
      join public.money_import_batches b on b.user_id=s.user_id and b.id=s.batch_id and b.status='committed' and b.grade='confirmed'
      join public.money_entries e on e.user_id=s.user_id and e.id=l.entry_id and e.status='posted' and e.grade='confirmed'
      where s.user_id=owner_id and s.kind in ('statement_row','card_row') and s.grade='confirmed'
        and s.account_id=(r.observation).account_id and s.amount_minor=(r.observation).amount_minor
        and s.currency=(r.observation).currency and s.value_on between (r.observation).value_on-3 and (r.observation).value_on+3
        and (l.entry_id=r.entry_id or accepted_row.ref_text ~ '^[A-Za-z0-9]{6,}$'
          and s.ref_text ~ '^[A-Za-z0-9]{6,}$' and upper(s.ref_text)<>upper(accepted_row.ref_text))
        and not exists(select 1 from public.money_entries reverse where reverse.user_id=e.user_id
          and reverse.reverses_entry_id=e.id and reverse.status='posted')
      order by (l.entry_id=r.entry_id) desc,abs(s.value_on-(r.observation).value_on),s.id limit 3
    ) peer on true
  ), unreviewed as materialized (
    select a observation from public.money_observations a
    where a.user_id=owner_id and a.kind in ('sms','notification') and a.grade='alert'
      and a.value_on between today-180 and today and a.account_id is not null and a.amount_minor<>0
      and not exists(select 1 from public.money_links l where l.user_id=a.user_id and l.observation_id=a.id
        and l.role in ('primary','confirms','amount_adjust','refund_evidence'))
    order by a.value_on,a.id limit 80
  ), unlabelled as (
    select (a.observation).id incoming_id,lemma_money.match_learning_row(a.observation) incoming,
      lemma_money.match_learning_row(peer.statement) statement
    from unreviewed a
    join lateral (
      select s statement from public.money_observations s
      join public.money_links l on l.user_id=s.user_id and l.observation_id=s.id and l.statement_row
      join public.money_import_batches b on b.user_id=s.user_id and b.id=s.batch_id
        and b.status='committed' and b.grade='confirmed'
      join public.money_entries e on e.user_id=s.user_id and e.id=l.entry_id and e.status='posted' and e.grade='confirmed'
      where s.user_id=owner_id and s.kind in ('statement_row','card_row') and s.grade='confirmed'
        and s.account_id=(a.observation).account_id and s.currency=(a.observation).currency
        and s.amount_minor=(a.observation).amount_minor and s.value_on between (a.observation).value_on-3 and (a.observation).value_on+3
        and ((a.observation).ref_text is null or s.ref_text is null)
        and not exists(select 1 from public.money_entries inverse where inverse.user_id=e.user_id
          and inverse.reverses_entry_id=e.id and inverse.status='posted')
        and not exists(select 1 from public.money_review_items r where r.user_id=owner_id
          and r.ref_id=(a.observation).id and r.kind='match_uncertain' and r.status='dismissed'
          and r.metadata->>'existingObservationId'=s.id::text)
      order by abs(s.value_on-(a.observation).value_on),s.id limit 2
    ) peer on true
  ), current_dismissals as (
    select r.ref_id,r.metadata->>'existingObservationId' statement_id
    from public.money_review_items r where r.user_id=owner_id and r.kind='match_uncertain' and r.status='dismissed'
      and r.metadata->>'existingObservationId' is not null
    order by r.updated_at desc,r.id limit 100
  )
  select pg_catalog.jsonb_build_object(
    'examples',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'incoming',l.incoming,'statement',l.statement,'matched',l.matched) order by l.incoming_id,l.matched desc,l.statement->>'id')
      from labelled l where exists(select 1 from labelled a where a.incoming_id=l.incoming_id and a.matched)),'[]'),
    'unlabelled',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'incoming',u.incoming,'statement',u.statement) order by u.incoming->>'on',u.incoming_id,u.statement->>'id')
      from unlabelled u),'[]'),
    'rejected',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(d.ref_id,d.statement_id))
      from current_dismissals d),'[]')
  ));
end;
$$;
