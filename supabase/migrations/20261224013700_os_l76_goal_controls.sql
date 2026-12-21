-- The legacy table and reader keep their exact twelve-key rule definitions.
-- Only explicit pause/resume writes receive a marker. A backfill is never
-- inferred to be a control, even when its definition otherwise matches.
create table public.habit_goal_controls (
  user_id uuid not null,
  rule_id text not null,
  version integer not null,
  kind text not null check(kind in ('pause','resume')),
  source_version integer not null check(source_version>0 and source_version<version),
  primary key (user_id,rule_id,version),
  foreign key (user_id,rule_id,version)
    references public.habit_goal_revisions(user_id,rule_id,version) on delete cascade,
  foreign key (user_id,rule_id,source_version)
    references public.habit_goal_revisions(user_id,rule_id,version) on delete cascade
);
alter table public.habit_goal_controls enable row level security;
revoke all on public.habit_goal_controls from public,anon,authenticated,service_role;
grant select on public.habit_goal_controls to authenticated;
create policy habit_goal_control_owner on public.habit_goal_controls for select to authenticated
  using (user_id=(select lemma_life.first_party_owner()));

create function public.habit_read_goals_v2(p_id text)
returns table(definition jsonb) language sql stable security invoker set search_path='' as $$
  select case when c.version is null then r.definition else
    r.definition || jsonb_build_object('control',jsonb_build_object('kind',c.kind,'sourceVersion',c.source_version))
    end
  from public.habit_goal_revisions r
  left join public.habit_goal_controls c using (user_id,rule_id,version)
  where r.user_id=(select lemma_life.first_party_owner()) and (p_id is null or r.rule_id=p_id)
  order by r.rule_id,r.version
$$;

-- Derive the source and complete payload again under the append/delete lock.
-- A different head or period since the owner's review requires a fresh read.
create function public.habit_control_goal_v2(p_rule jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  goal text:=p_rule->>'id';
  action text:=p_rule->'control'->>'kind';
  source_row public.habit_goal_revisions;
  current_version integer;
  instant timestamptz;
  anchor date;
  stored jsonb;
begin
  if actor is null or jsonb_typeof(p_rule) is distinct from 'object'
    or goal is null or goal !~ '^[A-Za-z0-9_-]{1,64}$'
    or action is null or action not in ('pause','resume') then return false; end if;
  perform lemma_life.drive_owner_writable(actor);
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||goal,0));
  instant:=clock_timestamp();
  select max(r.version) into current_version from public.habit_goal_revisions r
    where r.user_id=actor and r.rule_id=goal;
  if current_version is null or current_version>=999999999 then return false; end if;
  select r.* into source_row from public.habit_goal_revisions r
    where r.user_id=actor and r.rule_id=goal
      and not exists(select from public.habit_goal_controls c
        where c.user_id=r.user_id and c.rule_id=r.rule_id and c.version=r.version)
      and r.effective_on<=((instant at time zone (r.definition->>'zone'))-
        make_interval(hours=>(r.definition->>'rolloverHour')::integer))::date
    order by r.version desc limit 1;
  if not found then return false; end if;
  anchor:=((instant at time zone (source_row.definition->>'zone'))-
    make_interval(hours=>(source_row.definition->>'rolloverHour')::integer))::date;
  if source_row.definition->'cycle'->>'kind'='week' then
    if coalesce(source_row.definition->'cycle'->>'startsOn','') !~ '^[0-6]$' then return false; end if;
    anchor:=anchor-((extract(dow from anchor)::integer-
      (source_row.definition->'cycle'->>'startsOn')::integer+7)%7);
  end if;
  stored:=source_row.definition||jsonb_build_object('version',current_version+1,
    'effectiveOn',anchor,'paused',action='pause');
  if p_rule is distinct from stored||jsonb_build_object('control',
    jsonb_build_object('kind',action,'sourceVersion',source_row.version)) then return false; end if;
  insert into public.habit_goal_revisions(user_id,rule_id,version,effective_on,definition)
    values(actor,goal,current_version+1,anchor,stored);
  insert into public.habit_goal_controls(user_id,rule_id,version,kind,source_version)
    values(actor,goal,current_version+1,action,source_row.version);
  return true;
end
$$;

revoke all on function public.habit_read_goals_v2(text),public.habit_control_goal_v2(jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.habit_read_goals_v2(text),public.habit_control_goal_v2(jsonb)
  to authenticated;
