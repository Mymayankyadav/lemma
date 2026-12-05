-- BUG1820: guard disclosed review schedules against intervening grades.
create or replace function public.correct_review(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $review$
declare v_owner uuid:=auth.uid();v_role text:=pg_catalog.current_setting('role',true);
 v_op text;v_operation uuid;v_id bigint;v_card_id uuid;v_undone_at timestamptz;
 v_card public.cards%rowtype;v_patch jsonb;v_reason text;v_state jsonb;
 v_param uuid;v_previous jsonb;v_result jsonb;v_action bigint;v_field text;
begin
 if v_owner is null or v_role not in('authenticated','service_role') then
  raise exception 'Authenticated owner required';end if;
 if pg_catalog.jsonb_typeof(p) is distinct from 'object'
  or p->>'resource' is distinct from 'review_corrections'
  or p->>'schemaVersion' is distinct from '1'
  or pg_catalog.jsonb_typeof(p->'operationId') is distinct from 'string' then
  raise exception 'Invalid review command envelope';end if;
 v_op:=p->>'operation';
 if v_op not in('correct','void') or v_op is null then
  raise exception 'Unsupported review operation';end if;
 v_operation:=(p->>'operationId')::uuid;
 if (p->'target'->>'id') !~ '^[1-9][0-9]*$' then
  raise exception 'Positive review ID required';end if;
 v_id:=(p->'target'->>'id')::bigint;
 v_patch:=coalesce(p->'patch','{}'::jsonb);
 if pg_catalog.jsonb_typeof(v_patch) is distinct from 'object' then
  raise exception 'Review patch must be an object';end if;
 select key into v_field from pg_catalog.jsonb_object_keys(v_patch) as fields(key)
  where key not in('reason','replacementState','schedulerParams',
   'rating','reviewedAt','confidence','durationMs') limit 1;
 if v_field is not null or
   (v_op='void' and v_patch-'{reason,replacementState,schedulerParams}'::text[] <> '{}'::jsonb)
  then raise exception 'Unsupported review correction field';end if;
 v_reason:=pg_catalog.btrim(v_patch->>'reason');
 v_state:=v_patch->'replacementState';
 if v_reason is null or pg_catalog.length(v_reason) not between 1 and 600
  or pg_catalog.jsonb_typeof(v_state) is distinct from 'object'
  or not (v_state ?& array['state','due','stability','difficulty',
    'last_review','step','reps','lapses'])
  or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_state))<>8
  then raise exception 'Reason and complete disclosed replacement state required';end if;
 if v_patch?'schedulerParams' and
  pg_catalog.jsonb_typeof(v_patch->'schedulerParams') is distinct from 'object'
  then raise exception 'Scheduler parameter snapshot must be an object';end if;
 perform pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended(v_owner::text||':'||v_operation::text,0));
 select result into v_previous from public.command_receipts
   where user_id=v_owner and operation_id=v_operation;
 if found then
  if v_previous->'_request'=p then return v_previous-'_request';end if;
  return pg_catalog.jsonb_build_object('status','conflict','operationId',v_operation,
   'reason','Changed payload with reused operationId','changed','[]'::jsonb);
 end if;
 select card_id into v_card_id from public.reviews
   where id=v_id and user_id=v_owner;
 if not found then raise exception 'Review not found for owner';end if;
 -- Serialize with record_review and undo_review using the same lock order.
 select * into v_card from public.cards
   where id=v_card_id and user_id=v_owner for update;
 if not found then raise exception 'Card not found for owner';end if;
 select undone_at into v_undone_at from public.reviews
   where id=v_id and card_id=v_card.id and user_id=v_owner for update;
 if not found then raise exception 'Review not found for owner';end if;
 if v_undone_at is not null then raise exception 'Review already voided';end if;

 -- A legacy request has no observed version. A later active answer means
 -- its disclosed replacement cannot safely be applied without a refresh.
 -- Real answers receive their IDs while holding the card lock.
 if (p?'expectedVersion' and p->'expectedVersion' is distinct from pg_catalog.to_jsonb(v_card.version))
   or (not (p?'expectedVersion') and exists (
    select 1 from public.reviews
     where user_id=v_owner and card_id=v_card.id and id>v_id and undone_at is null
   )) then
  return pg_catalog.jsonb_build_object('status','conflict','operationId',v_operation,
   'reason','Refresh the card and review history, then prepare a replacement with the observed card version as expectedVersion',
   'currentVersion',v_card.version,'changed','[]'::jsonb);
 end if;
 if v_role<>'service_role' then
  perform pg_catalog.set_config('lemma.source','app',true);
 end if;
 perform pg_catalog.set_config('lemma.tool','correct_review',true);
 perform pg_catalog.set_config('lemma.summary',pg_catalog.left('Correct review: '||v_reason,200),true);
 insert into public.review_parameter_sets(user_id,scheduler_version,params)
  values(v_owner,'manual-replacement-v1',
   pg_catalog.jsonb_build_object('method','disclosed_replacement',
    'reason',v_reason,'priorReviewId',v_id,
    'schedulerParams',coalesce(v_patch->'schedulerParams','{}'::jsonb),
    'replacementState',v_state))
  returning id into v_param;
 update public.reviews set
  rating=case when v_op='correct' and v_patch?'rating'
    then (v_patch->>'rating')::smallint else rating end,
  reviewed_at=case when v_op='correct' and v_patch?'reviewedAt'
    then (v_patch->>'reviewedAt')::timestamptz else reviewed_at end,
  confidence=case when v_op='correct' and v_patch?'confidence'
    then v_patch->>'confidence' else confidence end,
  duration_ms=case when v_op='correct' and v_patch?'durationMs'
    then (v_patch->>'durationMs')::integer else duration_ms end,
  undone_at=case when v_op='void' then pg_catalog.clock_timestamp()
    else undone_at end,
  scheduler_version='manual-replacement-v1',params_id=v_param,
  operation_id=v_operation where id=v_id and user_id=v_owner;
 update public.cards set
  state=(v_state->>'state')::smallint,
  due=(v_state->>'due')::timestamptz,
  stability=(v_state->>'stability')::real,
  difficulty=(v_state->>'difficulty')::real,
  last_review=(v_state->>'last_review')::timestamptz,
  step=(v_state->>'step')::integer,
  reps=(v_state->>'reps')::integer,lapses=(v_state->>'lapses')::integer
 where id=v_card.id and user_id=v_owner;
 select no into v_action from public.actions
  where txid=pg_catalog.txid_current() and user_id=v_owner;
 if v_action is null then raise exception 'Missing review correction action';end if;
 v_result:=pg_catalog.jsonb_build_object('status','ok','operationId',v_operation,
   'actionNo',v_action,'changed',pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('resource','reviews','id',v_id),
    pg_catalog.jsonb_build_object('resource','cards','id',v_card.id)),
   'parameterSnapshotId',v_param,'method','disclosed_replacement');
 insert into public.command_receipts(user_id,operation_id,resource,result)
  values(v_owner,v_operation,'review_corrections',
    v_result||pg_catalog.jsonb_build_object('_request',p));
 return v_result;
end $review$;
