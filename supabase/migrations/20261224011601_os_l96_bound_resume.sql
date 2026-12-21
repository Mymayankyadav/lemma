-- OS-L96. Restore the exact bindings of a single occurrence. Use the
-- same locked checks for the owner preview and the explicit Resume.
create function lemma_life.workflow_input_for_run(
  p_task text, p_run uuid, p_generation integer, p_epoch integer, p_version integer,
  p_plan text, p_revision integer, p_resume boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t lemma_life.drive_tasks;
  r lemma_life.workflow_runs;
  item lemma_life.workflow_input_bindings;
  plan jsonb;
  field jsonb;
  checked jsonb;
  results jsonb:='[]';
  blocked constant jsonb:='{"ready":false,"rows":[]}';
  ready boolean:=true;
  expected text[]:='{}';
  earliest timestamptz;
begin
  -- The existing task lock takes the owner key-share lock first. Grant
  -- changes, task deletion and run controls follow the same order.
  t:=lemma_life.workflow_input_task(p_task);
  select * into r from lemma_life.workflow_runs
    where task_id=t.id and run_id=p_run for update;
  if not found or r.generation is distinct from p_generation or r.epoch is distinct from p_epoch
    or r.version is distinct from p_version or lemma_life.workflow_run_live(t,r) is not true
    or lemma_life.workflow_unresolved(r.run_id) then return null; end if;

  if r.state='paused' then
    if r.owner_resume_state is null or r.owner_resume_state not in ('running','waiting','pending','needs_owner')
      or r.owner_resume_state is distinct from (r.checkpoint->>'state')
      or not exists(select from lemma_life.workflow_events e
        where e.task_id=t.id and e.run_id=r.run_id and e.version=r.version and e.epoch=r.epoch
          and e.command->>'kind'='owner_pause' and e.command->'generation'=to_jsonb(r.generation)
          and e.command->'checkpoint'=r.checkpoint)
    then return null; end if;
  elsif p_resume or r.owner_resume_state is not null or r.state not in ('running','waiting','pending')
    or r.state is distinct from (r.checkpoint->>'state') then return null;
  end if;

  select p.body into plan from lemma_life.workflow_occurrences o
    join lemma_life.workflow_plans p using(task_id,plan_id,revision)
    where o.task_id=t.id and o.run_id=r.run_id and o.plan_id=p_plan and o.revision=p_revision;
  if not found or jsonb_typeof(plan->'input_schema') is distinct from 'array'
    or jsonb_typeof(plan->'resources') is distinct from 'array' then return null; end if;

  -- A later draft edit can retire an older binding. Never adopt an
  -- unbound draft, another run's row or a replacement at resume time.
  perform b.id from lemma_life.workflow_input_bindings b
    where b.task_id=t.id and b.run_id=r.run_id order by b.id for update;
  if exists(select b.port from lemma_life.workflow_input_bindings b
    where b.task_id=t.id and b.run_id=r.run_id group by b.port having count(*)<>1)
  then return blocked; end if;

  for field in
    select i.port from jsonb_array_elements(plan->'input_schema') with ordinality i(port,pos)
    where i.port->>'value_type' in ('document','capture') and exists(
      select from jsonb_array_elements(plan->'resources') res
        cross join lateral jsonb_array_elements(res->'ports') port
      where res->>'kind'='file' and port->>'value_type'=i.port->>'value_type'
        and port->>'unit'=i.port->>'unit')
    order by i.pos
  loop
    if field->>'name' is null or (field->>'name')=any(expected) then return blocked; end if;
    expected:=array_append(expected,field->>'name');
    select * into item from lemma_life.workflow_input_bindings b
      where b.task_id=t.id and b.run_id=r.run_id and b.port=field->>'name';
    if not found or item.generation<>r.generation or item.reader_id<>r.participant_id
      or item.reader_epoch<>r.participant_epoch or item.plan_id<>p_plan or item.revision<>p_revision
      or item.kind<>field->>'value_type'
      or (select count(*) from jsonb_array_elements(plan->'resources') res
        where res->>'alias'=item.alias)<>1
      or not exists(select from jsonb_array_elements(plan->'resources') res
        cross join lateral jsonb_array_elements(res->'ports') port
        where res->>'kind'='file' and res->>'alias'=item.alias
          and port->>'value_type'=item.kind and port->>'unit'=field->>'unit')
    then return blocked; end if;

    -- Preview checks admission, rejection, replacement, task generation,
    -- reader approval and file grants without invoking a read or launch.
    checked:=public.workflow_input_access(p_task,item.id,'preview');
    results:=results||jsonb_build_array(checked);
    earliest:=least(earliest,(checked->>'expires')::timestamptz);
    if checked->>'state' is distinct from 'Ready' or checked->>'expires' is null then
      ready:=false;
    end if;
  end loop;
  if cardinality(expected)=0 or exists(select from lemma_life.workflow_input_bindings b
    where b.task_id=t.id and b.run_id=r.run_id and not (b.port=any(expected)))
  then return blocked; end if;

  -- The reference sent to the client is opaque. Only the scoped Drive
  -- check takes the internal version UUID. Recheck at the point of use.
  if earliest is null or earliest<=clock_timestamp() or exists(
    select from lemma_life.workflow_input_bindings b where b.task_id=t.id and b.run_id=r.run_id
      and (b.revoked is not null or b.replaced or not b.approved
        or lemma_life.drive_file_scope_live(t,b.reader_id,b.version_id,'read') is not true))
  then ready:=false; end if;
  if p_resume and ready then
    ready:=public.workflow_set_paused(p_task,p_run,p_epoch,p_version,false) is true;
  end if;
  return jsonb_build_object('ready',ready,'rows',results);
end $$;
revoke all on function lemma_life.workflow_input_for_run(text,uuid,integer,integer,integer,text,integer,boolean)
  from public,anon,authenticated,service_role;

create function public.workflow_input_bound(
  p_task text, p_run uuid, p_generation integer, p_epoch integer, p_version integer,
  p_plan text, p_revision integer
) returns jsonb language sql security definer set search_path='' as $$
  select lemma_life.workflow_input_for_run(p_task,p_run,p_generation,p_epoch,p_version,p_plan,p_revision,false)
$$;
revoke all on function public.workflow_input_bound(text,uuid,integer,integer,integer,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_bound(text,uuid,integer,integer,integer,text,integer)
  to authenticated;

create function public.workflow_input_resume(
  p_task text, p_run uuid, p_generation integer, p_epoch integer, p_version integer,
  p_plan text, p_revision integer
) returns boolean language sql security definer set search_path='' as $$
  select coalesce((lemma_life.workflow_input_for_run(
    p_task,p_run,p_generation,p_epoch,p_version,p_plan,p_revision,true
  )->>'ready')::boolean,false)
$$;
revoke all on function public.workflow_input_resume(text,uuid,integer,integer,integer,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_resume(text,uuid,integer,integer,integer,text,integer)
  to authenticated;
