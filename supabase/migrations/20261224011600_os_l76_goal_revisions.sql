-- Append-only owner rules. Observations, event identifiers, results and streaks
-- remain local. The user_id column is covered by the existing account purge.
create table public.habit_goal_revisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  rule_id text not null check(rule_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  version integer not null check(version>0),
  effective_on date not null check(isfinite(effective_on)),
  definition jsonb not null check(jsonb_typeof(definition)='object' and octet_length(definition::text)<=131072),
  created_at timestamptz not null default now(),
  primary key(user_id,rule_id,version)
);
alter table public.habit_goal_revisions enable row level security;
revoke all on public.habit_goal_revisions from public,anon,authenticated,service_role;
grant select on public.habit_goal_revisions to authenticated;
create policy habit_goal_owner on public.habit_goal_revisions for select to authenticated
  using (user_id=(select lemma_life.first_party_owner()));

create function public.habit_append_goal(p_rule jsonb,p_confirm_backfill boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_life.first_party_owner();
  rule_id_arg text:=p_rule->>'id';
  number_arg integer;
  start_day date;
  previous public.habit_goal_revisions;
  today date;
begin
  if owner_id is null or jsonb_typeof(p_rule) is distinct from 'object' then return false; end if;
  if not p_rule ?& array['id','version','effectiveOn','zone','rolloverHour','cycle','eligibleDays',
      'coverage','streak','paused','bindings','condition']
    or (select count(*) from jsonb_object_keys(p_rule))<>12
    or jsonb_typeof(p_rule->'version')<>'number' or p_rule->>'version' !~ '^[1-9][0-9]{0,8}$'
    or jsonb_typeof(p_rule->'id')<>'string' or rule_id_arg !~ '^[A-Za-z0-9_-]{1,64}$'
    or jsonb_typeof(p_rule->'effectiveOn')<>'string' or p_rule->>'effectiveOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not pg_input_is_valid(p_rule->>'effectiveOn','date')
    or p_rule->>'coverage' is distinct from 'complete' or p_rule->>'streak' not in ('eligible','off')
    or jsonb_typeof(p_rule->'paused')<>'boolean'
    or jsonb_typeof(p_rule->'bindings')<>'array' or jsonb_typeof(p_rule->'eligibleDays')<>'array'
    or jsonb_typeof(p_rule->'condition')<>'object' or jsonb_typeof(p_rule->'cycle')<>'object'
    or jsonb_typeof(p_rule->'rolloverHour')<>'number' or p_rule->>'rolloverHour' !~ '^([0-9]|1[0-9]|2[0-3])$'
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_rule->>'zone')
    then return false; end if;
  if jsonb_array_length(p_rule->'bindings') not between 1 and 32
    or jsonb_array_length(p_rule->'eligibleDays') not between 1 and 7 then return false; end if;
  number_arg:=(p_rule->>'version')::integer;
  start_day:=(p_rule->>'effectiveOn')::date;
  perform lemma_life.drive_owner_writable(owner_id);
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':'||rule_id_arg,0));
  select * into previous from public.habit_goal_revisions where user_id=owner_id and rule_id=rule_id_arg
    order by version desc limit 1;
  if number_arg<>coalesce(previous.version,0)+1 then return false; end if;
  today:=((statement_timestamp() at time zone (p_rule->>'zone'))-
    make_interval(hours=>(p_rule->>'rolloverHour')::integer))::date;
  if start_day<today and p_confirm_backfill is not true
    and not (p_rule->'cycle'->>'kind'='week' and start_day>=today-6
      and (number_arg=1 or p_rule->'paused' is distinct from previous.definition->'paused'))
    then return false; end if;
  insert into public.habit_goal_revisions(user_id,rule_id,version,effective_on,definition)
    values(owner_id,rule_id_arg,number_arg,start_day,p_rule);
  return true;
end
$$;

create function public.habit_delete_goal(p_id text) returns boolean
language plpgsql security definer set search_path='' as $$
declare owner_id uuid:=lemma_life.first_party_owner();
begin
  if owner_id is null or p_id is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':'||p_id,0));
  delete from public.habit_goal_revisions where user_id=owner_id and rule_id=p_id;
  return found;
end
$$;
revoke all on function public.habit_append_goal(jsonb,boolean), public.habit_delete_goal(text)
  from public,anon,authenticated,service_role;
grant execute on function public.habit_append_goal(jsonb,boolean), public.habit_delete_goal(text) to authenticated;
