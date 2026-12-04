create function public.money_add_travel_calendar_block(p_decision uuid,p_version integer,p_zone text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  decision public.money_decisions%rowtype;
  existing jsonb;
  travel jsonb;
  travel_date date;
  start_wall timestamp;
  selected_start timestamptz;
  selected_end timestamptz;
  departure integer;
  duration integer;
  block_id uuid:=pg_catalog.gen_random_uuid();
  reply jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select * into decision from public.money_decisions d where d.user_id=owner_id and d.id=p_decision for update;
  if not found or decision.kind<>'transport' or decision.status<>'chosen'
    or decision.version is distinct from p_version or decision.chosen_key is null or decision.chosen_key in ('wait','skip') then
    raise exception 'Choose a current travel option first' using errcode='P4102';
  end if;
  existing:=public.money_travel_calendar_link(p_decision,null);
  if existing is not null then return existing; end if;
  if decision.proof->>'watermark' is distinct from lemma_money.watermark(owner_id)
    or coalesce((decision.proof->>'expiresAt')::timestamptz,'-infinity'::timestamptz)<=pg_catalog.now()
    or p_zone is distinct from lemma_money.settings(owner_id)->>'timeZone'
    or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=p_zone) then
    raise exception 'The travel proof has expired or changed' using errcode='P4102';
  end if;
  select o.value->'travel' into travel from pg_catalog.jsonb_array_elements(decision.proof->'options') o(value)
    where o.value->>'key'=decision.chosen_key and o.value->'feasible'='true'::jsonb;
  travel_date:=lemma_money.civil_date(decision.proof,'neededOn');
  if travel_date is null or travel is null or coalesce(travel->>'departureMinute','') !~ '^[0-9]{1,4}$'
    or coalesce(travel->>'arrival50','') !~ '^[0-9]{1,4}(\.[0-9]+)?$' then
    raise exception 'A dated departure and arrival are required' using errcode='22023';
  end if;
  departure:=(travel->>'departureMinute')::integer;
  duration:=pg_catalog.ceil((travel->>'arrival50')::numeric-departure)::integer;
  if departure not between 0 and 1439 or duration not between 1 and 600 then
    raise exception 'Travel duration is outside the Calendar range' using errcode='22023';
  end if;
  start_wall:=travel_date+pg_catalog.make_interval(mins=>departure);
  selected_start:=start_wall at time zone p_zone;
  selected_end:=selected_start+pg_catalog.make_interval(mins=>duration);
  if (selected_start at time zone p_zone)<>start_wall or selected_start<=pg_catalog.now() then
    raise exception 'Choose a valid future departure' using errcode='22023';
  end if;
  if exists(select 1 from public.calendar_blocks b where b.user_id=owner_id and b.status='planned'
    and b.starts_at<selected_end and b.ends_at>selected_start) then
    raise exception 'That time already has a Calendar block' using errcode='P4102';
  end if;
  reply:=public.study_command(pg_catalog.jsonb_build_object('operationId',pg_catalog.gen_random_uuid(),
    'schemaVersion',1,'resource','calendar_blocks','operation','create','expectedVersion',0,
    'target',pg_catalog.jsonb_build_object('id',block_id),
    'patch',pg_catalog.jsonb_build_object('kind','busy','title','Leave','starts_at',selected_start,'ends_at',selected_end,'time_zone',p_zone)));
  if reply->>'status' is distinct from 'ok' or reply#>>'{changed,0,id}' is distinct from block_id::text then
    raise exception 'Calendar did not create the leave block' using errcode='P4102';
  end if;
  insert into public.money_travel_calendar_links(user_id,decision_id,calendar_block_id) values(owner_id,p_decision,block_id);
  return pg_catalog.jsonb_build_object('decisionId',p_decision,'blockId',block_id,'version',1,'date',travel_date,'startsAt',selected_start);
end;
$$;
revoke all on function public.money_add_travel_calendar_block(uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.money_add_travel_calendar_block(uuid,integer,text) to authenticated;
