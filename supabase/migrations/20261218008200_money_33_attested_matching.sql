alter table public.money_links add column decided_by text not null default 'review' check (decided_by in ('review','auto'));
create unique index money_links_single_automatic_match on public.money_links(user_id,entry_id) where decided_by='auto';
insert into public.money_command_resources(resource,operations) values ('money_links',array['unmatch']);

create function lemma_money.exact_match_is_qualified(p_owner uuid,p_source_sha text) returns boolean
language sql stable set search_path='' as $$
  with current_harness as (
    select distinct on (h.stage) h.stage,h.metrics from lemma_money.engine_harness_attestations h
    where h.policy_version='money-prob-1' and h.source_sha256=p_source_sha
      and h.target_alpha=1-(lemma_money.settings(p_owner)->>'certainty')::numeric/100
    order by h.stage,h.created_at desc,h.artifact_sha256 desc
  )
  select p_source_sha ~ '^[a-f0-9]{64}$'
    and (select count(*)=2 and bool_and(
      (metrics->>'matchingPrecision')::numeric between .998 and 1
      and (metrics->>'matchingRecall')::numeric between .99 and 1
      and (metrics->>'duplicateRate')::numeric between 0 and .005) from current_harness)
    and exists(select 1 from public.money_model_state s
      where s.user_id=p_owner and s.model='forecast-live-components' and s.key='owner'
        and s.model_version='money-prob-1' and (s.params->>'observedThrough')::date>=lemma_money.owner_day(p_owner)-21
        and (s.params->>'autoLinks')::integer>=200 and
        ((s.params->>'reversedLinks')::numeric+
          (select count(*) from public.money_action_history a where a.user_id=p_owner and a.resource='money_links'
            and a.operation='unmatch' and a.created_at>=s.updated_at)) <= (s.params->>'autoLinks')::numeric*.005);
$$;
revoke all on function lemma_money.exact_match_is_qualified(uuid,text) from public, anon, authenticated, service_role;

create function lemma_money.link_attested_exact_match(p_owner uuid,p_incoming uuid,p jsonb) returns boolean
language plpgsql set search_path='' as $$
declare
  a public.money_observations%rowtype;
  s public.money_observations%rowtype;
  e public.money_entries%rowtype;
begin
  if p->'automaticProposed' is distinct from 'true'::jsonb or p->'exactReference' is distinct from 'true'::jsonb
    or p->>'role' is distinct from 'primary'
    or not coalesce((p->>'probability')::numeric between .995 and 1,false)
    or not coalesce(lemma_money.exact_match_is_qualified(p_owner,p->>'sourceSha256'),false) then return false; end if;
  select * into a from public.money_observations where user_id=p_owner and id=p_incoming
    and kind in ('sms','notification') and grade='alert' and account_id is not null and value_on is not null
    and amount_minor<>0 and char_length(ref_text)>=6;
  if a.id is null then return false; end if;
  select * into s from public.money_observations where user_id=p_owner and id=(p->>'existingObservationId')::uuid
    and kind in ('statement_row','card_row') and grade='confirmed' and account_id=a.account_id
    and ref_text=a.ref_text and amount_minor=a.amount_minor and currency=a.currency and abs(value_on-a.value_on)<=3;
  if s.id is null then return false; end if;
  select target.* into e from public.money_entries target
    join public.money_links l on l.user_id=target.user_id and l.entry_id=target.id and l.observation_id=s.id and l.statement_row
    join public.money_postings x on x.user_id=target.user_id and x.entry_id=target.id
    where target.user_id=p_owner and target.id=(p->>'entryId')::uuid and target.status='posted' and target.grade='confirmed'
      and x.account_id=a.account_id and x.amount_minor=a.amount_minor and x.currency=a.currency
      and (s.batch_id is null or exists(select 1 from public.money_import_batches b
        where b.user_id=p_owner and b.id=s.batch_id and b.status='committed' and b.grade='confirmed'))
      and not exists(select 1 from public.money_entries inverse where inverse.user_id=p_owner
        and inverse.reverses_entry_id=target.id and inverse.status='posted');
  if e.id is null then return false; end if;
  if exists(select 1 from public.money_observations alternative where alternative.user_id=p_owner
      and alternative.id<>s.id and alternative.kind in ('statement_row','card_row') and alternative.grade='confirmed'
      and alternative.account_id=a.account_id and alternative.amount_minor=a.amount_minor and alternative.currency=a.currency
      and alternative.ref_text=a.ref_text and abs(alternative.value_on-a.value_on)<=3)
    or exists(select 1 from public.money_observations alternative where alternative.user_id=p_owner
      and alternative.id<>a.id and alternative.kind in ('sms','notification') and alternative.grade='alert'
      and alternative.account_id=a.account_id and alternative.amount_minor=a.amount_minor and alternative.currency=a.currency
      and alternative.ref_text=a.ref_text and abs(alternative.value_on-a.value_on)<=3)
    or exists(select 1 from public.money_action_history h where h.user_id=p_owner and h.resource='money_links'
      and h.operation='unmatch' and h.before_data->>'observation_id'=a.id::text) then return false; end if;
  insert into public.money_links(user_id,observation_id,entry_id,role,statement_row,posterior,decided_by)
    values(p_owner,a.id,e.id,'confirms',false,(p->>'probability')::numeric,'auto')
    on conflict do nothing;
  return found;
end;
$$;
revoke all on function lemma_money.link_attested_exact_match(uuid,uuid,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.command_unmatch(p_owner uuid,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare l public.money_links%rowtype;
begin
  if p_source<>'app' then raise exception 'Review automatic matches in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,array[]::text[],'unmatch');
  select * into l from public.money_links where user_id=p_owner and id=p_id and decided_by='auto' for update;
  perform lemma_money.require_version(case when l.id is not null then 1 end,p_expected);
  delete from public.money_links where user_id=p_owner and id=p_id;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_links',p_id,2)),
    'before',to_jsonb(l));
end;
$$;
revoke all on function lemma_money.command_unmatch(uuid,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
