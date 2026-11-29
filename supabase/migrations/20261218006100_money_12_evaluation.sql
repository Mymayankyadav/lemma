create function lemma_money.evaluation_context(p_owner uuid,p jsonb,p_chat boolean default false) returns jsonb
language plpgsql stable set search_path = '' as $$
<<evaluation_state>>
declare
  kind text:=p ->> 'kind';
  amount bigint:=lemma_money.minor(p,'amountMinor');
  label text:=lemma_money.text_value(p,'title',200,true);
  category_id uuid:=(p->>'categoryId')::uuid;
  account_id uuid:=(p->>'accountId')::uuid;
  supply_id uuid:=(p->>'supplyId')::uuid;
  day date:=lemma_money.owner_day(p_owner);
  cash jsonb:=lemma_money.safe_to_spend(p_owner);
  available jsonb:=lemma_money.available_now(p_owner);
  reserve bigint:=(lemma_money.settings(p_owner)->>'reserveMinor')::bigint;
  remaining numeric;
  hard boolean;
  blocked boolean;
  wait_days integer;
  hard_cap numeric;
  stock jsonb;
  facts jsonb:='[]'::jsonb;
  current_watermark text:=lemma_money.watermark(p_owner);
  asked integer;
  preference jsonb;
begin
  perform lemma_money.only_keys(p,array['kind','title','amountMinor','accountId','categoryId','supplyId','neededOn',
    'replacement','usableCount','decisionId','options','minutesAvailable','deadlineMinute','deadlineKind'],'evaluation');
  if kind is null or kind not in ('purchase','meal','transport','investment','debt_vs_invest','subscription')
    or amount<0 or pg_catalog.octet_length(p::text)>18000
    or (p ? 'options' and (pg_catalog.jsonb_typeof(p->'options') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p->'options')>6)) then
    raise exception 'Invalid Money decision request' using errcode='22023';
  end if;
  if account_id is not null and not exists(select 1 from public.money_accounts a where a.user_id=p_owner and a.id=account_id
      and a.status='active') then raise exception 'Account not found' using errcode='P0002'; end if;
  if category_id is not null and not exists(select 1 from public.money_categories c where c.user_id=p_owner and c.id=category_id
      and not c.archived) then raise exception 'Category not found' using errcode='P0002'; end if;
  if p ? 'usableCount' and (p->>'usableCount' is null or p->>'usableCount' !~ '^[0-9]{1,4}$') then
    raise exception 'Use a nonnegative whole count' using errcode='22023';
  end if;
  select v.remains,v.hard into remaining,hard
  from (select (e.value->>'budgetMinor')::numeric-(e.value->>'spentMinor')::numeric as remains,
    (e.value->>'hard')::boolean as hard from pg_catalog.jsonb_array_elements(lemma_money.envelopes(p_owner,day)) e(value)
    where e.value->>'categoryId' is null or e.value->>'categoryId'=evaluation_state.category_id::text) v
  order by v.hard desc,v.remains limit 1;
  select coalesce(bool_or((mp.kind in ('purchase_cap','category_cap') and mp.effect='block' and amount>mp.limit_minor)
    or (mp.kind='reserve' and mp.effect='block' and (available->>'value')::numeric-amount<mp.limit_minor)
    or (mp.kind='cooldown' and mp.effect='block' and mp.days>0)),false),
    max(mp.days) filter(where mp.kind='cooldown' and mp.effect in ('warn','block')),
    min(case when mp.kind='reserve' then (available->>'value')::numeric-mp.limit_minor else mp.limit_minor end)
      filter(where mp.effect='block' and mp.kind in ('reserve','purchase_cap','category_cap'))
  into blocked,wait_days,hard_cap from public.money_policies mp where mp.user_id=p_owner and mp.enabled
    and (mp.effect='block' or lemma_money.money_experiment_advice_on(p_owner,mp.id,day))
    and (mp.category_id is null or mp.category_id=evaluation_state.category_id);
  if category_id is null and (exists(select 1 from public.money_envelopes e
    where e.user_id=p_owner and e.category_id is not null and e.hard) or exists(select 1 from public.money_policies mp
    where mp.user_id=p_owner and mp.enabled and mp.category_id is not null and mp.effect='block')) then
    blocked:=true;
  end if;
  if supply_id is not null then
    select pg_catalog.jsonb_build_object('quantity',o.quantity,'ageDays',day-o.observed_on,'dailyRate',s.daily_rate,
      'minimum',(
        select case when p.params->>'minimum' ~ '^[1-9][0-9]{0,3}$' then (p.params->>'minimum')::integer end
        from public.money_policies p where p.user_id=p_owner and p.kind='duplicate_check' and p.enabled
          and (p.effect='block' or lemma_money.money_experiment_advice_on(p_owner,p.id,day))
          and (p.category_id is null or p.category_id=evaluation_state.category_id)
          and (p.params->>'itemClass' is null or p.params->>'itemClass'=s.item_class)
        order by (p.params->>'itemClass' is not null) desc,p.id limit 1),
      'grade',case when o.observed_on=day then 'reported'
        when day-o.observed_on<=case when s.expires_on is null then 60 else 14 end then 'estimated' else 'stale' end)
    into stock from public.supply_items s
    join lateral (select * from public.supply_observations o where o.user_id=p_owner and o.item_id=s.id and o.observed_on<=day
      order by observed_on desc,observed_at desc,id desc limit 1) o on true
    where s.user_id=p_owner and s.id=supply_id and not s.archived;
  end if;
  select count(*) into asked from public.money_decisions d where d.user_id=p_owner and d.created_at>=pg_catalog.now()-interval '1 day'
    and pg_catalog.jsonb_array_length(coalesce(d.proof->'questions','[]'))>0;
  facts:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Price','fact',
    lemma_money.fact(amount,'reported',pg_catalog.now(),array['requested-price'])));
  if cash is not null then
    facts:=facts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Safe to spend','fact',
      case when p_chat then cash||'{"basis":["cashflow-baseline"]}'::jsonb else cash end));
  end if;
  if not p_chat then
    facts:=facts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('label','Protected reserve','fact',
      lemma_money.fact(reserve,'reported',pg_catalog.now(),array['money-settings'])));
  end if;
  if kind in ('meal','transport') and pg_catalog.to_regprocedure('lemma_money.preference_model(uuid,text)') is not null then
    execute 'select lemma_money.preference_model($1,$2)' into preference using p_owner,kind;
  end if;
  return pg_catalog.jsonb_build_object('kind',kind,'title',label,'amountMinor',amount,'facts',facts,
    'watermark',current_watermark,'asOf',pg_catalog.now(),'expiresAt',pg_catalog.now()+interval '10 minutes',
    'grade',coalesce(cash->>'grade','missing'),'engine','simple','policyVersion','money-native-1','stock',stock,
    'hardSpendMinor',hard_cap,'preference',preference,
    'input',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('amountMinor',amount,
      'safeToSpendMinor',cash->'value','envelopeRemainingMinor',remaining,'envelopeHard',hard,'blocked',blocked,
      'blockReason',case when blocked then 'An owner spending rule blocks this option. Check the category and limit.' end,
      'waitingDays',wait_days,'replacement',coalesce((p->>'replacement')::boolean,false),
      'questionsAvailable',not (p ? 'usableCount') and not (p ? 'decisionId') and asked<3)));
end;
$$;
revoke all on function lemma_money.evaluation_context(uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create function lemma_money.save_evaluation(p_owner uuid,p_request jsonb,p_context jsonb,p_proof jsonb,
    p_grant uuid default null,p_snapshot uuid default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  stored public.money_decisions%rowtype;
  snapshot_id uuid:=p_snapshot;
  kind text:=p_context ->> 'kind';
  watermark text:=p_context ->> 'watermark';
  expiry timestamptz:=(p_context ->> 'expiresAt')::timestamptz;
  proof_for_history jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||p_owner,0));
  if watermark is distinct from lemma_money.watermark(p_owner) or expiry<=pg_catalog.now()
    or p_proof->>'watermark' is distinct from watermark
    or p_proof->>'kind' is distinct from kind then
    raise exception 'Money evidence changed. Refresh the evaluation.' using errcode='P4102';
  end if;
  if p_grant is null then
    insert into public.money_snapshots(user_id,purpose,watermark,content,redaction,expires_at,field_set)
    values(p_owner,case when kind in ('debt_vs_invest','subscription') then 'general' else kind end,
      watermark,p_context,'app',expiry,array['facts','options','rules']) returning id into snapshot_id;
  elsif not exists(select 1 from public.money_snapshots s where s.user_id=p_owner and id=snapshot_id
    and s.grant_id=p_grant and s.watermark=watermark and s.expires_at>pg_catalog.now()) then
    raise exception 'Money context expired. Ask for a fresh snapshot.' using errcode='P4102';
  end if;
  proof_for_history:=p_proof||pg_catalog.jsonb_build_object('policyVersion',p_context->'policyVersion',
    'engine',p_context->'engine','snapshotId',snapshot_id,
    'untrusted',pg_catalog.jsonb_build_array('title','options[].label'));
  insert into public.money_decisions(user_id,snapshot_id,kind,title,amount_minor,proof,created_via)
  values(p_owner,snapshot_id,kind,lemma_money.text_value(p_request,'title',200,true),lemma_money.minor(p_request,'amountMinor'),
    proof_for_history,case when p_grant is null then 'app' else 'mcp_money' end) returning * into stored;
  return lemma_money.proof_json(stored);
end;
$$;
revoke all on function lemma_money.save_evaluation(uuid,jsonb,jsonb,jsonb,uuid,uuid) from public, anon, authenticated, service_role;

create function public.money_evaluation_context(p_user uuid,p_request jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or not exists(select 1 from auth.users where id=p_user) then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  return lemma_money.evaluation_context(p_user,p_request);
end;
$$;
revoke all on function public.money_evaluation_context(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_evaluation_context(uuid,jsonb) to service_role;

create function public.money_evaluation_save(p_user uuid,p_request jsonb,p_context jsonb,p_proof jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' or not exists(select 1 from auth.users where id=p_user) then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  return lemma_money.save_evaluation(p_user,p_request,p_context,p_proof);
end;
$$;
revoke all on function public.money_evaluation_save(uuid,jsonb,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_evaluation_save(uuid,jsonb,jsonb,jsonb) to service_role;
