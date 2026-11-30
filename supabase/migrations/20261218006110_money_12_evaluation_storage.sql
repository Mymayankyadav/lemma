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
      watermark,p_context||pg_catalog.jsonb_build_object('timeZone',lemma_money.settings(p_owner)->>'timeZone'),
      'app',expiry,array['facts','options','rules']) returning id into snapshot_id;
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
