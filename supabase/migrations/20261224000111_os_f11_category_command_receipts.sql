-- Fail closed on Money command conflict/rejection; a returned receipt is not necessarily an applied change.
-- Both paths start with ai_lock_intake_run. Rebuild the inverse from the
-- locked ledger at decision time, even when the proposal has waited for chat.
create function lemma_life.ai_apply_category(p_run public.ai_runs,p_id uuid,p_decided_by text)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  p public.money_proposals;
  item jsonb;
  original public.money_classifications;
  merchant text;
  accounts uuid[];
  seen bigint[] := '{}';
  n bigint;
  undo_effects jsonb := '[]';
  until_at timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('lemma-money:'||p_run.user_id,0));
  select * into p from public.money_proposals where (user_id,id,run_id,kind)=(p_run.user_id,p_id,p_run.run_id,'categorise')
    for update;
  if not found then raise exception 'Not a request of this run' using errcode='42501'; end if;
  if p.status<>'pending' or p.decided_by is not null or p.expires_at<=clock_timestamp() then
    raise exception 'Category already decided or expired' using errcode='22023';
  end if;
  perform 1 from public.money_grants g where (g.user_id,g.id,g.oauth_client_id)=(p_run.user_id,p.grant_id,p_run.oauth_client_id::text)
    and g.revoked_at is null and g.expires_at>clock_timestamp()
    and 'money.propose'=any(g.scopes) and 'review'=any(g.purposes) for update;
  if not found then raise exception 'Category proposals require a Money review/propose grant' using errcode='42501'; end if;
  if lemma_life.ai_never_auto('money','categorise') then raise exception 'Category needs owner review' using errcode='42501'; end if;
  perform lemma_money.proposal_patch('categorise',p.patch);
  for item in select value from jsonb_array_elements(p.patch->'items') loop
    n := (item->>'entryNo')::bigint;
    if n is null or n=any(seen) then raise exception 'Invalid or repeated entry' using errcode='22023'; end if;
    seen := array_append(seen,n);
    select c.* into original from public.money_classifications c join public.money_entries e
      on (e.user_id,e.id)=(c.user_id,c.entry_id)
      where e.user_id=p_run.user_id and e.entry_no=n for update of c;
    -- The proposal builder normalizes category keys to one complete split.
    -- No other part of the posting may change on either AI decision path.
    if not found or jsonb_array_length(original.splits)<>1
      or item->'splits' is distinct from jsonb_set(original.splits,'{0,categoryId}',item#>'{splits,0,categoryId}')
      or not exists(select 1 from public.money_categories k where k.user_id=p_run.user_id
        and k.id::text=item#>>'{splits,0,categoryId}' and not k.archived) then
      raise exception 'Category needs owner review' using errcode='42501';
    end if;
    -- Use the owner-scoped merchant shown in the Inbox preview on both paths.
    select coalesce(e.merchant_text,cp.name_text,''),array(select x.account_id from public.money_postings x
      where (x.user_id,x.entry_id)=(e.user_id,e.id) and x.account_id is not null)
      into strict merchant,accounts from public.money_entries e
      left join public.money_counterparties cp on (cp.user_id,cp.id)=(e.user_id,e.counterparty_id)
      where (e.user_id,e.id)=(p_run.user_id,original.entry_id);
    if lemma_life.ai_money_excluded(p_run.user_id,merchant,accounts) then
      raise exception 'Category needs owner review' using errcode='42501';
    end if;
    undo_effects := undo_effects||jsonb_build_array(jsonb_build_object(
      'id',original.id,'splits',original.splits,'version',original.version+1));
  end loop;
  if lemma_money.command(p_run.user_id,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
    'resource','money_proposals','operation','approve','target',jsonb_build_object('id',p.id),
    'expectedVersion',p.version,'patch','{}'::jsonb),'app',p_run.client)->>'status' is distinct from 'applied' then
    raise exception 'Money decision was not applied' using errcode='22023';
  end if;
  until_at := clock_timestamp()+interval '7 days';
  update public.money_proposals set decided_by=p_decided_by,ai_category_undo_until=until_at,ai_category_undo=undo_effects
    where (user_id,id)=(p_run.user_id,p.id);
  return until_at;
end
$$;
revoke all on function lemma_life.ai_apply_category(public.ai_runs,uuid,text) from public,anon,authenticated,service_role;

create or replace function lemma_life.ai_propose_category(p_owner uuid,p_oauth_client uuid,p_args jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  r public.ai_runs;
  g public.money_grants;
  p public.money_proposals;
  policy public.approval_policies;
  receipt public.ai_propose_receipts;
  origin_ref text := p_args->>'origin_item_ref';
  key text := p_args->>'idempotency_key';
  v_confidence numeric := (p_args->>'confidence')::numeric;
  payload jsonb := p_args->'payload';
  digest bytea;
  item jsonb;
  original public.money_classifications;
  category uuid;
  normalized jsonb := '[]';
  seen bigint[] := '{}';
  n bigint;
  can_auto boolean := true;
  until_at timestamptz;
  request_id text;
begin
  if p_args->>'kind' is distinct from 'categorise' or coalesce(p_args->>'family','money') <> 'money'
    or key is null or char_length(key) not between 1 and 128 or char_length(coalesce(p_args->>'reason',''))>600
    or v_confidence not between 0 and 1 or lemma_life.ai_never_auto('money','categorise') then
    raise exception 'Invalid category proposal' using errcode='22023';
  end if;
  r := lemma_life.ai_lock_intake_run(p_owner,(p_args->>'run_id')::uuid,p_oauth_client);
  perform pg_advisory_xact_lock(hashtextextended('lemma-money:'||p_owner,0));
  g := lemma_money.active_grant(null,p_owner,p_oauth_client::text);
  select * into g from public.money_grants mg where mg.id=g.id and mg.user_id=p_owner
    and mg.oauth_client_id=p_oauth_client::text and mg.revoked_at is null and mg.expires_at>clock_timestamp()
    and 'money.propose'=any(mg.scopes) and 'review'=any(mg.purposes) for update;
  if g.id is null then raise exception 'Category proposals require a Money review/propose grant' using errcode='42501'; end if;
  if origin_ref is not null and not lemma_life.ai_origin_exists(p_owner,origin_ref) then
    raise exception 'Unknown origin item' using errcode='22023';
  end if;
  digest := sha256(convert_to(p_args::text,'UTF8'));
  select * into receipt from public.ai_propose_receipts a where (a.user_id,a.idempotency_key)=(p_owner,key);
  if found then
    if receipt.digest is distinct from digest then raise exception 'Idempotency key used with different input' using errcode='22023'; end if;
    select * into p from public.money_proposals m where m.user_id=p_owner and 'money:'||m.id=receipt.request_id;
    return jsonb_build_object('request_id',receipt.request_id,'status',case when p.status='accepted' then 'approved' else p.status end,
      'decided_by',p.decided_by,'undo_until',p.ai_category_undo_until,'replayed',true);
  end if;
  perform lemma_money.proposal_patch('categorise',payload);
  -- Only an existing owner's entry can be classified. Preserve every split field;
  -- ambiguous multi-split category-only requests stay pending for explicit review.
  for item in select value from jsonb_array_elements(payload->'items') loop
    perform lemma_money.only_keys(item,array['entryNo','categoryKey','splits'],'category item');
    n := (item->>'entryNo')::bigint;
    if n is null or n=any(seen) then raise exception 'Invalid or repeated entry' using errcode='22023'; end if;
    seen := array_append(seen,n);
    select c.* into original from public.money_classifications c join public.money_entries e
      on (e.user_id,e.id)=(c.user_id,c.entry_id)
      where e.user_id=p_owner and e.entry_no=n for update of c;
    if original.id is null then raise exception 'Entry unavailable' using errcode='P0002'; end if;
    if item ? 'splits' then
      can_auto := false;
      normalized := normalized||jsonb_build_array(item);
    else
      select k.id into category from public.money_categories k where k.user_id=p_owner and k.key=item->>'categoryKey' and not archived;
      if category is null then raise exception 'Category unavailable' using errcode='P0002'; end if;
      if jsonb_array_length(original.splits)<>1 then
        can_auto := false;
        normalized := normalized||jsonb_build_array(item);
      else
        normalized := normalized||jsonb_build_array(jsonb_build_object('entryNo',n,'splits',
          jsonb_build_array(jsonb_set(original.splits->0,'{categoryId}',to_jsonb(category)))));
      end if;
    end if;
  end loop;
  p := lemma_money.create_proposal(p_owner,gen_random_uuid(),jsonb_build_object('kind','categorise',
    'payload',jsonb_build_object('items',normalized),'reason',coalesce(p_args->>'reason','')),g.id,r.client);
  request_id := 'money:'||p.id;
  update public.money_proposals m set run_id=r.run_id,confidence=v_confidence,origin_item_ref=origin_ref
    where (m.user_id,m.id)=(p_owner,p.id);
  insert into public.ai_propose_receipts(user_id,idempotency_key,request_id,digest) values(p_owner,key,request_id,digest);
  if split_part(origin_ref,':',1)='capture' then
    update public.quick_captures set proposal_ids=proposal_ids||p.id
      where user_id=p_owner and id=split_part(origin_ref,':',2)::uuid and cardinality(proposal_ids)<100;
  end if;
  perform 1 from public.approval_policies a where a.user_id=p_owner for share;
  policy := lemma_life.ai_matching_policy(p_owner,'money','categorise',origin_ref);
  if can_auto and v_confidence>=0.9 and policy.mode in ('auto','auto_and_tell')
    and (policy.daily_cap is null or (select count(*) from public.money_proposals m where m.user_id=p_owner
      and m.decided_by='policy:'||policy.id and m.decided_at >= date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC')<policy.daily_cap)
    and not lemma_life.ai_never_auto('money','categorise') then
    begin
      until_at := lemma_life.ai_apply_category(r,p.id,'policy:'||policy.id);
    exception when others then
      until_at := null; -- entire approval subtransaction rolls back; proposal stays pending
    end;
  end if;
  return jsonb_build_object('request_id',request_id,'status',case when until_at is null then 'pending' else 'approved' end,
    'decided_by',case when until_at is not null then 'policy:'||policy.id end,'undo_until',until_at);
end
$$;

create or replace function lemma_life.ai_undo_category(p_owner uuid,p_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare p public.money_proposals; item jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('lemma-money:'||p_owner,0));
  select * into p from public.money_proposals m where (m.user_id,m.id)=(p_owner,p_id) for update;
  if p.kind is distinct from 'categorise' or p.status is distinct from 'accepted' or p.ai_category_undo_until is null
    or p.ai_category_undo_until<=clock_timestamp() or p.ai_category_undone_at is not null
    or p.ai_category_undo is null then raise exception 'Nothing to undo' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p.ai_category_undo) loop
    -- The original version+1 must still be current; never overwrite a later owner edit.
    if lemma_money.command(p_owner,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_classifications','operation','classify','target',jsonb_build_object('id',item->>'id'),
      'expectedVersion',(item->>'version')::integer,'patch',jsonb_build_object('splits',item->'splits')),'app',null)->>'status' is distinct from 'applied' then
      raise exception 'Category changed since AI approval' using errcode='22023';
    end if;
  end loop;
  update public.money_proposals set ai_category_undone_at=clock_timestamp() where (user_id,id)=(p_owner,p_id);
  return jsonb_build_object('request_id','money:'||p_id,'undone',true);
end
$$;
