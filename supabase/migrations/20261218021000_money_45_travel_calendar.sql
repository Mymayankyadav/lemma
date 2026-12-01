-- Study Calendar stores only the generic busy block. The decision reference
-- stays in the private Money domain and is read only when its owner asks for it.
create table public.money_travel_calendar_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  decision_id uuid not null,
  calendar_block_id uuid not null,
  primary key(user_id,decision_id),
  unique(user_id,calendar_block_id),
  foreign key(user_id,decision_id) references public.money_decisions(user_id,id) on delete cascade,
  foreign key(user_id,calendar_block_id) references public.calendar_blocks(user_id,id) on delete cascade
);
alter table public.money_travel_calendar_links enable row level security;
revoke insert, update, delete, truncate on public.money_travel_calendar_links from anon, authenticated;

create function public.money_travel_calendar_link(p_decision uuid default null,p_block uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  if (p_decision is null)=(p_block is null) then raise exception 'Choose one travel link' using errcode='22023'; end if;
  return (select pg_catalog.jsonb_build_object('decisionId',l.decision_id,'blockId',b.id,
      'version',b.version,'date',(b.starts_at at time zone b.time_zone)::date,'startsAt',b.starts_at)
    from public.money_travel_calendar_links l join public.calendar_blocks b
      on b.user_id=l.user_id and b.id=l.calendar_block_id
    where l.user_id=owner_id and ((p_decision is not null and l.decision_id=p_decision) or
      (p_block is not null and l.calendar_block_id=p_block)));
end;
$$;
revoke all on function public.money_travel_calendar_link(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_travel_calendar_link(uuid,uuid) to authenticated;

