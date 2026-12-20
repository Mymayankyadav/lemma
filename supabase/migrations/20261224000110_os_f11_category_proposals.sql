-- OS-F11: real Money category proposals. The existing closed kind CHECK is unchanged.
alter table public.money_proposals add column ai_category_undo_until timestamptz;
alter table public.money_proposals add column ai_category_undone_at timestamptz;
alter table public.money_proposals add column ai_category_undo jsonb;

create function lemma_life.ai_propose_category(p_owner uuid,p_oauth_client uuid,p_args jsonb)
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
  undo_effects jsonb := '[]';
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
        undo_effects := undo_effects||jsonb_build_array(jsonb_build_object('id',original.id,'splits',original.splits,'version',original.version+1));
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
  -- Check every entry and every posting in the owner ledger. A single
  -- excluded item leaves the entire proposal for the owner's review.
  if can_auto and exists (
    select 1 from public.money_entries e where e.user_id=p_owner and e.entry_no=any(seen)
      and lemma_life.ai_money_excluded(p_owner,e.merchant_text,array(
        select posting.account_id from public.money_postings posting
        where posting.user_id=p_owner and posting.entry_id=e.id and posting.account_id is not null
      ))
  ) then
    can_auto := false;
  end if;
  if can_auto and v_confidence>=0.9 and policy.mode in ('auto','auto_and_tell')
    and (policy.daily_cap is null or (select count(*) from public.money_proposals m where m.user_id=p_owner
      and m.decided_by='policy:'||policy.id and m.decided_at >= date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC')<policy.daily_cap)
    and not lemma_life.ai_never_auto('money','categorise') then
    begin
      -- Same owner command as manual approval: checks proposal version, snapshot and expiry.
      perform lemma_money.command(p_owner,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
        'resource','money_proposals','operation','approve','target',jsonb_build_object('id',p.id),
        'expectedVersion',p.version,'patch','{}'::jsonb),'app',r.client);
      until_at := clock_timestamp()+interval '7 days';
      update public.money_proposals m set decided_by='policy:'||policy.id,ai_category_undo_until=until_at,ai_category_undo=undo_effects
        where (m.user_id,m.id)=(p_owner,p.id);
    exception when others then
      until_at := null; -- entire approval subtransaction rolls back; proposal stays pending
    end;
  end if;
  return jsonb_build_object('request_id',request_id,'status',case when until_at is null then 'pending' else 'approved' end,
    'decided_by',case when until_at is not null then 'policy:'||policy.id end,'undo_until',until_at);
end
$$;
revoke all on function lemma_life.ai_propose_category(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function lemma_life.ai_undo_category(p_owner uuid,p_id uuid)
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
    perform lemma_money.command(p_owner,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_classifications','operation','classify','target',jsonb_build_object('id',item->>'id'),
      'expectedVersion',(item->>'version')::integer,'patch',jsonb_build_object('splits',item->'splits')),'app',null);
  end loop;
  update public.money_proposals set ai_category_undone_at=clock_timestamp() where (user_id,id)=(p_owner,p_id);
  return jsonb_build_object('request_id','money:'||p_id,'undone',true);
end
$$;
revoke all on function lemma_life.ai_undo_category(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.life_ai_mcp(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy_enabled boolean;
  scope_name text := lemma_life.ai_operation_scope(p_operation);
  grant_id uuid;
  result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'AI intake gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or scope_name is null or jsonb_typeof(p_args) is distinct from 'object' then
    raise exception 'Invalid AI intake call' using errcode = '22023';
  end if;
  select p.enabled into policy_enabled from public.life_policy p where p.user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  grant_id := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
  if actor.status is distinct from 'active' or policy_enabled is distinct from true
    or not lemma_life.ai_intake_enabled(p_owner) or grant_id is null then
    perform public.life_ai_record_denial(p_owner,p_oauth_client,p_request_key,p_operation,'denied');
    return '{"ok":false,"code":"denied"}';
  end if;
  begin
    case p_operation
      when 'runs_start' then
        result := public.ai_runs_start(p_owner,p_args->>'client',p_args->>'trigger',p_oauth_client);
      when 'intake_next' then
        result := jsonb_build_object('items',public.ai_intake_next(p_owner,(p_args->>'run_id')::uuid,(p_args->>'limit')::integer,
          array(select jsonb_array_elements_text(p_args->'kinds')),p_oauth_client));
      when 'intake_annotate' then
        result := public.ai_intake_annotate(p_owner,(p_args->>'run_id')::uuid,(p_args->>'lease_id')::uuid,p_args->>'item_ref',
          coalesce(p_args->'tags','[]'::jsonb),p_args->>'summary',p_args->>'state',p_oauth_client);
      when 'watches_update' then
        result := public.ai_watches_update(p_owner,(p_args->>'run_id')::uuid,(p_args->>'watch_id')::uuid,p_args->>'status',
          array(select jsonb_array_elements_text(coalesce(p_args->'linked_item_refs','[]'))),
          (p_args->>'next_check_hint')::timestamptz,p_oauth_client);
      when 'tags_suggest' then
        result := public.ai_tags_suggest(p_owner,(p_args->>'run_id')::uuid,p_args->>'name',p_args->>'description',p_args->>'color',
          p_args->>'reason',(p_args->>'confidence')::numeric,p_args->>'idempotency_key',p_oauth_client);
      when 'propose' then
        if p_args->>'kind' = 'categorise' then
          result := lemma_life.ai_propose_category(p_owner,p_oauth_client,p_args);
        else
        result := public.ai_propose(p_owner,(p_args->>'run_id')::uuid,p_args->>'kind',p_args->'payload',p_args->>'origin_item_ref',
          p_args->>'reason',(p_args->>'confidence')::numeric,p_args->>'idempotency_key',p_oauth_client,p_args->>'family');
        end if;
      when 'runs_finish' then
        result := public.ai_runs_finish(p_owner,(p_args->>'run_id')::uuid,p_args->>'cursor',p_args->'counts',p_args->>'status',
          p_args->>'error',p_oauth_client);
      when 'decide' then
        result := public.ai_decide_on_request(p_owner,(p_args->>'run_id')::uuid,p_args->>'request_id',p_oauth_client);
      else
        raise exception 'Unknown AI intake operation' using errcode = '22023';
    end case;
  exception when others then
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,'ai_intake',p_operation,'refused');
    return jsonb_build_object('ok',false,'code','refused','reason',left(sqlerrm,200));
  end;
  perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,'ai_intake',p_operation,'served');
  return jsonb_build_object('ok',true,'value',result);
end
$$;

create or replace function public.approval_undo(p_request_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  fx public.ai_request_effects;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','approval_undo',true);
    perform set_config('lemma.summary','Undo an AI-applied request',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  if p_request_id ~ '^money:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return lemma_life.ai_undo_category(u,split_part(p_request_id,':',2)::uuid);
  end if;
  select * into fx from public.ai_request_effects e where (e.user_id,e.request_id) = (u,p_request_id) for update;
  if not found or fx.undo_until is null then raise exception 'Nothing to undo' using errcode = 'P0002'; end if;
  if fx.undone_at is not null then raise exception 'Already undone' using errcode = '22023'; end if;
  if fx.undo_until <= clock_timestamp() then raise exception 'The undo window has passed' using errcode = '22023'; end if;
  perform lemma_life.ai_undo_effect(u,fx.effect);
  update public.ai_request_effects e set undone_at = clock_timestamp() where (e.user_id,e.request_id) = (u,p_request_id);
  return jsonb_build_object('request_id',p_request_id,'undone',true);
end
$$;

create or replace view public.approval_inbox with (security_invoker=true) as
with owner as (select lemma_life.first_party_owner() as id)
select 'study:'||p.id as request_id,'study'::text as family,p.kind,
  left(coalesce(nullif(p.payload->>'title',''),nullif(p.payload->>'front',''),
    initcap(replace(p.kind,'_',' '))),240) as title,
  coalesce(p.reason,'') as summary,p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Study' end as origin_label,
  p.run_id,coalesce(r.client,p.origin) as created_by_client,p.confidence,
  case when p.withdrawn_at is not null and p.status='pending' then 'expired' else p.status end as status,
  false as live,null::timestamptz as expires_at,p.decided_by,null::timestamptz as undo_until,
  p.created_at,
  jsonb_build_object('family','study','kind',p.kind,'id',p.id,'project_id',p.project_id,'payload',p.payload) as preview
from public.proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
union all
select 'money:'||p.id,'money',p.kind,p.title,p.reason,p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Money' end,
  p.run_id,coalesce(r.client,p.created_by_client),p.confidence,
  case when p.ai_category_undone_at is not null then 'rejected' when p.status='accepted' then 'approved'
    when p.status in ('withdrawn','superseded') or (p.status='pending' and p.expires_at<=statement_timestamp()) then 'expired'
    else p.status end,
  false,p.expires_at,p.decided_by,case when p.ai_category_undone_at is null and p.ai_category_undo_until>statement_timestamp() then p.ai_category_undo_until end,p.created_at,
  jsonb_build_object('family','money','kind',p.kind,'id',p.id,'patch',p.patch,'effects',p.effects,'citations',p.citations,
    'version',p.version) || case when p.kind='categorise' then jsonb_build_object('transactions',coalesce((
      select jsonb_agg(jsonb_build_object(
        'entry_no',e.entry_no,'merchant',coalesce(e.merchant_text,cp.name_text,''),'value_on',e.value_on,
        'amount_minor',posting.amount_minor,'currency',posting.currency,
        'categories',case when item.value ? 'splits' then coalesce((
          select jsonb_agg(jsonb_build_object('label',category.label_text,
            'amount_minor',split.value->'amountBaseMinor') order by split.ordinal)
          from jsonb_array_elements(case when jsonb_typeof(item.value->'splits')='array'
            then item.value->'splits' else '[]'::jsonb end) with ordinality split(value,ordinal)
          left join public.money_categories category on category.user_id=p.user_id
            and category.id::text=split.value->>'categoryId'
        ),'[]'::jsonb) else jsonb_build_array(jsonb_build_object('label',(
          select category.label_text from public.money_categories category
            where category.user_id=p.user_id and category.key=item.value->>'categoryKey'
        ),'amount_minor',null)) end
      ) order by item.ordinal)
      from jsonb_array_elements(case when jsonb_typeof(p.patch->'items')='array'
        then p.patch->'items' else '[]'::jsonb end) with ordinality item(value,ordinal)
      -- Preserve an unresolved item as null facts. Never cast untrusted references
      -- or silently omit one item and leave an apparently complete batch preview.
      left join public.money_entries e on e.user_id=p.user_id and e.entry_no::text=item.value->>'entryNo'
      left join public.money_counterparties cp on cp.user_id=p.user_id and cp.id=e.counterparty_id
      -- Match the existing entry read model: the account posting is the amount;
      -- the balanced sum of all ledger postings would hide the transaction as zero.
      left join lateral (select amount_minor,currency from public.money_postings posting
        where posting.user_id=p.user_id and posting.entry_id=e.id and posting.account_id is not null
        order by posting.amount_minor,posting.id limit 1) posting on true
    ),'[]'::jsonb)) else '{}'::jsonb end
from public.money_proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
union all
select 'life:'||p.id,'life',p.kind,p.title,left(coalesce(p.payload->>'reason',p.payload->>'summary',''),300),p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Life' end,
  p.run_id,r.client,p.confidence,case when fx.undone_at is not null then 'rejected' else p.status end,false,null,p.decided_by,
  case when fx.undone_at is null and fx.undo_until>statement_timestamp() then fx.undo_until end,p.created_at,
  jsonb_build_object('family','life','kind',p.kind,'id',p.id,'payload',p.payload)
from public.life_proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
left join public.ai_request_effects fx on (fx.user_id,fx.request_id)=(p.user_id,'life:'||p.id)
union all
-- The new kinds (spending, clarify, tag, watch) live in the additive sidecar, not in the closed kind CHECKs above.
select 'ai:'||a.id,a.family,a.kind,a.title,a.reason,a.origin_item_ref,
  case split_part(a.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else initcap(a.family) end,
  a.run_id,coalesce(r.client,a.created_by_client),a.confidence,
  case when fx.undone_at is not null then 'rejected'
    when a.status='pending' and a.expires_at<=statement_timestamp() then 'expired' else a.status end,
  false,a.expires_at,a.decided_by,
  case when fx.undone_at is null and fx.undo_until>statement_timestamp() then fx.undo_until end,a.created_at,
  jsonb_build_object('family',a.family,'kind',a.kind,'id',a.id,'payload',a.payload,'answer',a.answer)
from public.ai_requests a
join owner o on o.id=a.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(a.user_id,a.run_id)
left join public.ai_request_effects fx on (fx.user_id,fx.request_id)=(a.user_id,'ai:'||a.id)
union all
select 'access:'||a.id,'access',a.scope,'Access request',a.scope,null,c.label,
  null,null,null,
  case when a.decision='denied' then 'rejected'
    when a.decision='cancelled' or (a.decision='pending' and
      (a.deadline_at<=statement_timestamp() or p.enabled is distinct from true
        or a.generation is distinct from p.generation or c.status<>'active')) then 'expired'
    else a.decision end,
  (a.decision='pending' and a.deadline_at>statement_timestamp() and coalesce(p.enabled,false)
    and a.generation=p.generation and c.status='active'),a.deadline_at,
  case when a.decision in ('approved','denied') then 'owner' else null end,null,a.created_at,
  jsonb_build_object('family','access','kind',a.scope,'id',a.id,'scope',a.scope,
    'client_label',c.label,'requested_seconds',a.requested_seconds)
from public.life_access_requests a
join owner o on o.id=a.user_id
join public.life_clients c on (c.user_id,c.id)=(a.user_id,a.client_id)
left join public.life_policy p on p.user_id=a.user_id
union all
select 'browser:'||b.id,'browser','site_access',b.origin,coalesce(b.reason,''),null,'Browser',null,null,null,
  'pending',true,b.expires_at,null,null,b.created_at,
  jsonb_build_object('family','browser','kind','site_access','id',b.id,'site_request_id',b.request_id,
    'origin',b.origin,'access_level',b.access_level,'reason',b.reason,'on_phone',b.on_phone)
from public.ai_browser_approval_rows() b;
