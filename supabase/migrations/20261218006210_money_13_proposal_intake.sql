create function lemma_money.proposal_patch(p_kind text,p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare fields text[];
begin
  fields:=case p_kind
    when 'categorise' then array['items']
    when 'rule' then array['label','enabled','effect','kind','limitMinor','categoryId','days','params']
    when 'envelope' then array['label','name','period','categoryId','budgetMinor','limitMinor','hard','hardness','rollover']
    when 'series_confirm' then array['seriesId','expectedVersion','edits']
    when 'merge_counterparty' then array['fromIds','intoId']
    when 'goal' then array['label','name','targetMinor','targetOn','allocatedMinor','monthlyMinor','priority']
    when 'targets' then array['targets','bands','includeLocked','expectedVersion']
    when 'plan' then array['kind','legs']
    when 'supply_item' then array['label','nameText','area','unit','itemClass','dailyRate','reorderAt','quantity','observedOn','expiresOn']
    when 'reconcile_explain' then array['reconciliationId','items']
    else null end;
  if fields is null or pg_catalog.octet_length(p::text)>12000 then
    raise exception 'Invalid Money proposal kind or size' using errcode='22023';
  end if;
  perform lemma_money.only_keys(p,fields,'proposal');
  if p='{}'::jsonb or (p_kind in ('categorise','reconcile_explain') and (
    pg_catalog.jsonb_typeof(p->'items') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'items') not between 1 and 50
  )) then raise exception 'Provide a bounded proposal payload' using errcode='22023'; end if;
  return p;
end;
$$;
revoke all on function lemma_money.proposal_patch(text,jsonb) from public, anon, authenticated, service_role;

create function lemma_money.create_proposal(p_owner uuid,p_id uuid,p jsonb,p_grant uuid,p_client text)
returns public.money_proposals language plpgsql set search_path = '' as $$
declare
  proposed public.money_proposals%rowtype;
  kind text:=p->>'kind';
  payload jsonb:=coalesce(p->'payload',p->'patch');
  citations jsonb:=coalesce(p->'citations','[]'::jsonb);
begin
  perform lemma_money.only_keys(p,array['kind','title','payload','patch','rationale','reason','citations'],'proposal');
  if pg_catalog.jsonb_typeof(citations) is distinct from 'array' or pg_catalog.octet_length(citations::text)>3600 then
    raise exception 'Use up to 12 short citations' using errcode='22023';
  end if;
  insert into public.money_proposals(id,user_id,kind,title,patch,reason,citations,snapshot_hash,grant_id,created_by_client,expires_at)
  values(p_id,p_owner,kind,coalesce(lemma_money.text_value(p,'title',120),replace(initcap(kind),'_',' ')),
    lemma_money.proposal_patch(kind,payload),coalesce(lemma_money.text_value(p,'rationale',600),lemma_money.text_value(p,'reason',600),''),
    citations,lemma_money.watermark(p_owner),p_grant,p_client,pg_catalog.now()+case when kind='plan' then interval '14 days' else interval '30 days' end)
  returning * into proposed;
  return proposed;
end;
$$;
revoke all on function lemma_money.create_proposal(uuid,uuid,jsonb,uuid,text) from public, anon, authenticated, service_role;
