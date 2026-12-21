-- Owner grants are exact, short lived and session-bound. Native activity and site
-- totals have no server representation. Account cleanup discovers both user_id tables.
create table public.habit_measure_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  scope jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index habit_measure_grants_owner on public.habit_measure_grants(user_id,expires_at);
create table public.habit_manual_checkins (
  user_id uuid not null references auth.users(id) on delete cascade,
  alias text not null check (alias ~ '^[A-Za-z][A-Za-z0-9_]{0,47}$'),
  checked_on date not null check (isfinite(checked_on)),
  revision uuid not null default gen_random_uuid(),
  primary key(user_id,alias,checked_on)
);
alter table public.habit_measure_grants enable row level security;
alter table public.habit_manual_checkins enable row level security;
revoke all on public.habit_measure_grants, public.habit_manual_checkins from public,anon,authenticated,service_role;
grant select on public.habit_measure_grants, public.habit_manual_checkins to authenticated;
create policy habit_measure_grant_owner on public.habit_measure_grants for select to authenticated using (
  user_id=(select lemma_life.first_party_owner())
  and session_id::text=(select current_setting('request.jwt.claims',true)::jsonb->>'session_id')
  and expires_at>statement_timestamp()
);
create policy habit_manual_owner on public.habit_manual_checkins for select to authenticated
  using (user_id=(select lemma_life.first_party_owner()));

create function public.habit_set_checkin(p_alias text,p_day date,p_present boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null or p_present is null or p_day is null or not isfinite(p_day)
    or p_alias is null or p_alias !~ '^[A-Za-z][A-Za-z0-9_]{0,47}$' then return false; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  if p_present then
    insert into public.habit_manual_checkins(user_id,alias,checked_on)
      values(owner_id,p_alias,p_day) on conflict do nothing;
  else
    delete from public.habit_manual_checkins where user_id=owner_id and alias=p_alias and checked_on=p_day;
  end if;
  return true;
end
$$;

create function public.habit_approve_measure(p_scope jsonb,p_expires_at timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  grant_id uuid;
  expected_unit text;
  days integer;
begin
  if owner_id is null or p_expires_at is null or p_expires_at<=clock_timestamp()
    or p_expires_at>clock_timestamp()+interval '31 days'
    or jsonb_typeof(p_scope) is distinct from 'object' then return null; end if;
  -- Requiring every member to be a string also rules out nulls and nested objects.
  if not (p_scope ?& array['measure_id','unit','alias','start_on','end_on','zone','window','purpose','placement','binding'])
    or (select count(*) from jsonb_object_keys(p_scope))<>10
    or exists(select 1 from jsonb_each(p_scope) as f where jsonb_typeof(f.value)<>'string')
    or p_scope->>'alias' !~ '^[A-Za-z][A-Za-z0-9_]{0,47}$'
    or p_scope->>'purpose' not in ('goal','workflow','widget')
    or p_scope->>'placement' not in ('goal','run','tutor','today','notification')
    or p_scope->>'binding' !~ '^[a-f0-9]{64}$'
    or p_scope->>'window' not in ('day','week','rolling')
    or p_scope->>'start_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_scope->>'end_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not pg_input_is_valid(p_scope->>'start_on','date')
    or not pg_input_is_valid(p_scope->>'end_on','date')
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_scope->>'zone')
    then return null; end if;
  days := (p_scope->>'end_on')::date - (p_scope->>'start_on')::date;
  if days not between 1 and 31 or (p_scope->>'window'='day' and days<>1)
    or (p_scope->>'window'='week' and days<>7) then return null; end if;
  expected_unit := case p_scope->>'measure_id'
    when 'money.expense' then 'minor_inr' when 'focus.seconds' then 'seconds'
    when 'manual.checkins' then 'count' when 'study.completed' then 'count' when 'time.logs' then 'count' end;
  if expected_unit is null or p_scope->>'unit'<>expected_unit then return null; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  delete from public.habit_measure_grants where user_id=owner_id and expires_at<=clock_timestamp();
  insert into public.habit_measure_grants(user_id,session_id,scope,expires_at)
    values(owner_id,(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid,p_scope,p_expires_at)
    returning id into grant_id;
  return grant_id;
end
$$;

-- Revocation is independent of the feature flag. An owner may also remove all
-- their older grants for one alias. Original ledgers and study records survive.
create function public.habit_remove_measure(p_grant uuid,p_erase boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare owner_id uuid := lemma_life.first_party_owner(); chosen jsonb;
begin
  if owner_id is null then return false; end if;
  delete from public.habit_measure_grants where id=p_grant and user_id=owner_id returning scope into chosen;
  if not found then return false; end if;
  if p_erase then
    delete from public.habit_measure_grants where user_id=owner_id
      and scope->>'measure_id'=chosen->>'measure_id' and scope->>'alias'=chosen->>'alias';
    if chosen->>'measure_id'='manual.checkins' then
      delete from public.habit_manual_checkins where user_id=owner_id and alias=chosen->>'alias';
    end if;
  end if;
  return true;
end
$$;

-- Exactly one aggregate per authorization. A week grant cannot be narrowed to
-- expose a single day. Session identity and scope are never supplied by a widget.
create function public.habit_read_measure(p_grant uuid,p_scope jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  expires timestamptz;
  source_id text;
  d1 date; d2 date; lo timestamptz; hi timestamptz;
  amount numeric; revision text; incomplete boolean;
  masked boolean;
begin
  if owner_id is null or exists(select 1 from public.account_deletion_requests where user_id=owner_id)
    then return jsonb_build_object('coverage','denied'); end if;
  select expires_at into expires from public.habit_measure_grants
    where id=p_grant and user_id=owner_id and scope=p_scope and expires_at>clock_timestamp()
      and session_id::text=current_setting('request.jwt.claims')::jsonb->>'session_id'
    for share;
  if not found then return jsonb_build_object('coverage','denied'); end if;
  source_id := p_scope->>'measure_id';
  d1 := (p_scope->>'start_on')::date;
  d2 := (p_scope->>'end_on')::date;
  lo := d1::timestamp at time zone (p_scope->>'zone');
  hi := d2::timestamp at time zone (p_scope->>'zone');
  if lo>=hi or lo>statement_timestamp() then return jsonb_build_object('coverage','partial'); end if;

  if source_id='money.expense' then
    select blur_amounts or (hide_on_today and p_scope->>'placement' in ('today','notification'))
      into masked from public.money_settings where user_id=owner_id;
    if masked is distinct from false then return jsonb_build_object('coverage','hidden'); end if;
    -- One current version per Entry.id (PK). Project once before grouping.
    -- Entry amounts are signed real-account postings. Never sum splits.
    with entries as materialized (
      select lemma_money.entry_json(owner_id,e) as entry
      from public.money_entries e
      where e.user_id=owner_id and e.value_on>=d1 and e.value_on<d2
        and e.status='posted' and e.reverses_entry_id is null
        and not exists(select 1 from public.money_entries r where r.user_id=owner_id
          and r.reverses_entry_id=e.id and r.status='posted')
    )
    select coalesce(sum(abs((entry->>'amountMinor')::numeric)),0),
      bool_or(entry->>'amountMinor' is null or entry->>'grade' in ('stale','missing')),
      string_agg((entry->>'id')||':'||(entry->>'version'),',' order by entry->>'id')
    into amount,incomplete,revision from entries where entry->>'kind'='expense'
      and entry->>'currency'='INR' and entry->>'status'='posted' and entry->>'reversesEntryId' is null
      and (entry->>'valueOn')::date>=d1 and (entry->>'valueOn')::date<d2;
  elsif source_id='manual.checkins' then
    select count(*), string_agg(revision_id::text,',' order by checked_on)
    into amount,revision from (select c.revision revision_id,c.checked_on from public.habit_manual_checkins c
      where c.user_id=owner_id and c.alias=p_scope->>'alias' and c.checked_on>=d1 and c.checked_on<d2) checks;
  elsif source_id in ('study.completed','time.logs') then
    select count(*), string_agg(e.id::text||':'||e.version::text,',' order by e.id)
    into amount,revision from public.study_entries e
    where e.user_id=owner_id and e.status='saved' and e.voided_at is null
      and e.saved_at>=lo and e.saved_at<hi
      and (source_id='time.logs' or e.checkpoint_id is not null);
  elsif source_id='focus.seconds' then
    -- Subtract each entry's own exclusions, then union overlapping absolute spans.
    with spans as (
      select e.id,e.version,
        range_agg(tstzrange(greatest(lo,i.started_at),least(hi,i.ended_at),'[)')) -
        coalesce((select range_agg(tstzrange((x->>'from')::timestamptz,(x->>'to')::timestamptz,'[)'))
                  from jsonb_array_elements(e.excluded_intervals) x),'{}'::tstzmultirange) as ranges
      from public.study_entries e join public.study_intervals i on (i.user_id,i.entry_id)=(e.user_id,e.id)
      where e.user_id=owner_id and e.status='saved' and e.voided_at is null
        and i.kind='focus' and i.started_at<hi and i.ended_at>lo
      group by e.id
    ), occupied as (select unnest(range_agg(ranges)) as span from spans)
    select coalesce(floor(sum(extract(epoch from upper(span)-lower(span)))),0),
      (select string_agg(id::text||':'||version::text,',' order by id) from spans)
      into amount,revision from occupied;
  else
    return jsonb_build_object('coverage','unavailable');
  end if;
  if expires<=clock_timestamp() then return jsonb_build_object('coverage','denied'); end if;
  if incomplete or amount is null or amount not between 0 and 9007199254740991
    then return jsonb_build_object('coverage','partial'); end if;
  return jsonb_build_object('coverage','complete','value',amount,'unit',p_scope->>'unit',
    'as_of',floor(extract(epoch from statement_timestamp())*1000),
    'version',md5(coalesce(revision,'')||':'||amount::text));
end
$$;

revoke all on function public.habit_approve_measure(jsonb,timestamptz), public.habit_read_measure(uuid,jsonb),
  public.habit_remove_measure(uuid,boolean), public.habit_set_checkin(text,date,boolean) from public,anon,authenticated,service_role;
grant execute on function public.habit_approve_measure(jsonb,timestamptz), public.habit_read_measure(uuid,jsonb),
  public.habit_remove_measure(uuid,boolean), public.habit_set_checkin(text,date,boolean) to authenticated;
