create function lemma_money.saved_decision_option_json(s public.money_decision_options) returns jsonb
language sql immutable set search_path='' as $$
  select pg_catalog.jsonb_build_object('id',s.id,'version',s.version,'kind',s.kind,'label',s.label,
    'amountMinor',s.amount_minor,'minutes',s.minutes,'asOf',s.updated_at)||s.details;
$$;
revoke all on function lemma_money.saved_decision_option_json(public.money_decision_options) from public, anon, authenticated, service_role;

create function public.money_decision_options_read(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if p_kind is not null and p_kind not in ('meal','transport') then
    raise exception 'Choose meal or transport options' using errcode='22023';
  end if;
  return (select coalesce(pg_catalog.jsonb_agg(lemma_money.saved_decision_option_json(row)
    order by row.updated_at desc,row.id),'[]')
    from (select * from public.money_decision_options s where s.user_id=owner_id and not s.archived
      and (p_kind is null or (s.kind='route')=(p_kind='transport'))
      order by s.updated_at desc,s.id limit 40) row);
end;
$$;
revoke all on function public.money_decision_options_read(text) from public, anon, authenticated, service_role;
grant execute on function public.money_decision_options_read(text) to authenticated;

