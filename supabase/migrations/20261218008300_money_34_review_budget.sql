create function lemma_money.require_review_budget(p_owner uuid,p_item uuid) returns void
language plpgsql stable set search_path='' as $$
declare
  handled uuid[];
begin
  select array_agg(distinct a.target_id) into handled from public.money_action_history a where a.user_id=p_owner
    and a.resource='money_review_items' and a.operation in ('accept','complete','dismiss','snooze')
    and a.created_at>=(lemma_money.owner_day(p_owner)::timestamp at time zone (lemma_money.settings(p_owner)->>'timeZone'));
  if cardinality(handled)>=5 and not p_item=any(handled) then
    raise exception 'The five daily Money reviews are complete' using errcode='22023';
  end if;
end;
$$;
revoke all on function lemma_money.require_review_budget(uuid,uuid) from public, anon, authenticated, service_role;

create function lemma_money.reopen_money_review(p_owner uuid,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare
  current_row public.money_review_items%rowtype;
  next_row public.money_review_items%rowtype;
  previous_op text;
begin
  if p_source<>'app' then raise exception 'Review Money suggestions in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,array[]::text[],'review undo');
  select * into current_row from public.money_review_items where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(current_row.version,p_expected);
  select a.operation into previous_op from public.money_action_history a where a.user_id=p_owner
    and a.resource='money_review_items' and a.target_id=p_id
    and a.created_at>=(lemma_money.owner_day(p_owner)::timestamp at time zone (lemma_money.settings(p_owner)->>'timeZone'))
    order by a.no desc limit 1;
  if current_row.status not in ('dismissed','snoozed') or previous_op is null or previous_op not in ('dismiss','snooze') then
    raise exception 'Only a dismissal or snooze from today can be undone' using errcode='22023';
  end if;
  update public.money_review_items set status='open',due_on=null,version=version+1,updated_at=pg_catalog.now()
    where user_id=p_owner and id=p_id returning * into next_row;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_review_items',p_id,next_row.version)),
    'before',to_jsonb(current_row),'after',to_jsonb(next_row));
end;
$$;
revoke all on function lemma_money.reopen_money_review(uuid,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
