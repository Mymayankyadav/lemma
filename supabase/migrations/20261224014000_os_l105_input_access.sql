-- OS-L105. Read access follows the input's approval, and Revoke ends it in
-- the same call. Signatures and grants are unchanged.
create or replace function public.workflow_input_access(p_task text, p_id uuid, p_phase text, p_run uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; b lemma_life.workflow_input_bindings; v lemma_life.drive_task_file_versions;
  f lemma_life.drive_task_files; m lemma_life.drive_task_participants; state text; expiry timestamptz;
begin
  if p_phase is null or p_phase not in ('preview','launch','resume','read','revoke') then
    raise exception 'Unknown input check' using errcode='22023';
  end if;
  t:=lemma_life.workflow_input_task(p_task,p_phase='revoke');
  select * into b from lemma_life.workflow_input_bindings where id=p_id and task_id=t.id for update;
  if not found then raise exception 'Input not found' using errcode='42501'; end if;
  if p_phase='revoke' then
    update lemma_life.workflow_input_bindings set revoked=coalesce(revoked,clock_timestamp())
      where id=b.id returning * into b;
    update lemma_life.drive_task_grants g set revoked=clock_timestamp()
      from lemma_life.drive_task_file_versions held join lemma_life.drive_task_files item on item.id=held.file_id
      where held.id=b.version_id and g.task_id=t.id and g.participant_id=b.reader_id and g.resource='file'
        and g.resource_ref=item.ref and g.access='read' and g.revoked is null;
  end if;
  select * into strict v from lemma_life.drive_task_file_versions where id=b.version_id and task_id=t.id;
  select * into strict f from lemma_life.drive_task_files where id=v.file_id and task_id=t.id;
  select * into strict m from lemma_life.drive_task_participants where id=b.reader_id and task_id=t.id;
  expiry:=least(t.retention_until,v.expires);
  if b.replaced or exists(select from lemma_life.drive_task_file_versions newer
    where newer.file_id=f.id and newer.version>v.version and newer.admitted is not null) then
    state:='Replaced — review again';
  elsif b.revoked is not null or v.deleted is not null or v.cleanup_claim is not null or expiry<=clock_timestamp()
    or b.generation<>t.generation or v.generation<>t.generation or m.state<>'active' or m.role<>'main'
    or m.epoch<>b.reader_epoch or exists(select from lemma_life.drive_file_checks c where c.version_id=v.id
      and c.stage='admission' and c.generation=t.generation and c.decision='reject') then
    state:='Expired — choose again';
  elsif v.admitted is null then state:='Waiting for manager';
  elsif not b.approved then state:='Waiting for read access';
  elsif not lemma_life.drive_file_scope_live(t,m.id,v.id,'read') then
    state:=case when exists(select from lemma_life.drive_task_grants g
      where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
        and g.generation=t.generation and g.access='read'
        and (g.file_version is null or g.file_version=v.version))
      then 'Expired — choose again' else 'Waiting for read access' end;
  else
    state:='Ready';
    select least(expiry,max(g.expires)) into expiry from lemma_life.drive_task_grants g
     where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
      and g.generation=t.generation and g.access='read' and g.revoked is null
      and (g.file_version is null or g.file_version=v.version and lemma_life.drive_live_session(t));
    if p_phase in ('launch','resume','read') then
      if p_run is null or (b.run_id is null and p_phase<>'launch')
        or (b.run_id is not null and b.run_id<>p_run)
        or not exists(select from lemma_life.workflow_runs r
          join lemma_life.workflow_occurrences o using(task_id,run_id)
          join lemma_life.workflow_plans p using(task_id,plan_id,revision)
          where r.task_id=t.id and r.run_id=p_run and r.generation=t.generation
            and r.participant_id=m.id and r.participant_epoch=m.epoch
            and r.deadline>clock_timestamp() and r.grant_expires>clock_timestamp()
            and r.state in ('running','waiting','pending') and o.plan_id=b.plan_id and o.revision=b.revision
            and exists(select from jsonb_array_elements(p.body->'input_schema') i where i->>'name'=b.port
              and i->>'value_type'=b.kind)
            and exists(select from jsonb_array_elements(p.body->'resources') res where res->>'kind'='file'
              and res->>'alias'=b.alias and exists(select from jsonb_array_elements(res->'ports') port
                where port->>'value_type'=b.kind))) then
        state:='Expired — choose again';
      elsif b.run_id is null then
        update lemma_life.workflow_input_bindings set run_id=p_run where id=b.id;
      end if;
    end if;
  end if;
  return jsonb_build_object('id',b.id,'task',t.ref,'alias',b.alias,'port',b.port,'version',v.ref,
    'state',state,'expires',expiry,'reader',m.display_name,'number',v.version,'name',f.name);
end $$;
grant execute on function public.workflow_input_access(text,uuid,text,uuid) to authenticated;

create or replace function public.drive_file_read(p_owner uuid,p_task text,p_client uuid,p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; result jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 -- A workflow input holds its file until the owner allows the read. Another
 -- allowed input for this exact version, before or during its run, is enough.
 if exists(select from lemma_life.workflow_input_bindings b
   join lemma_life.drive_task_file_versions held on held.id=b.version_id
   join lemma_life.drive_task_file_versions asked on asked.file_id=held.file_id and asked.task_id=t.id and asked.ref=p_version
   where b.task_id=t.id and b.reader_id=m.id and b.generation=t.generation and b.revoked is null and not b.approved)
  and not exists(select from lemma_life.workflow_input_bindings b
   join lemma_life.drive_task_file_versions asked on asked.id=b.version_id and asked.task_id=t.id and asked.ref=p_version
   where b.task_id=t.id and b.reader_id=m.id and b.reader_epoch=m.epoch and b.generation=t.generation
    and b.revoked is null and b.approved and (b.run_id is null or exists(select from lemma_life.workflow_runs r
     where r.task_id=t.id and r.run_id=b.run_id and r.state in ('running','waiting','pending')
      and r.deadline>clock_timestamp())))
 then return null; end if;
 select jsonb_build_object('path',v.object_path,'expires',least(v.expires,t.retention_until,max(g.expires))) into result
 from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id
 join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref and g.access='read' and g.generation=t.generation
   and (g.file_version is null or (g.file_version=v.version and lemma_life.drive_live_session(t))) and g.revoked is null and g.expires>clock_timestamp()
 where v.task_id=t.id and v.ref=p_version and v.admitted is not null and v.deleted is null and v.expires>clock_timestamp()
 group by v.object_path,v.expires;
 return result;
end
$$;
grant execute on function public.drive_file_read(uuid,text,uuid,text) to service_role;

-- Every open input of this task, from any draft or any run that has not
-- ended. It stays available with Revoke while the task is paused.
create function public.workflow_input_open(p_task text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; result jsonb;
begin
  t:=lemma_life.workflow_input_task(p_task,true);
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'port',b.port,'name',f.name,'number',v.version,
      'reader',m.display_name,'allowed',b.approved,'run',b.run_id,'expires',least(t.retention_until,v.expires))
      order by b.created_at,b.id),'[]') into result
    from lemma_life.workflow_input_bindings b
    join lemma_life.drive_task_file_versions v on v.id=b.version_id and v.task_id=t.id
    join lemma_life.drive_task_files f on f.id=v.file_id
    join lemma_life.drive_task_participants m on m.id=b.reader_id
    where b.task_id=t.id and b.generation=t.generation and b.revoked is null
      and (not b.approved or b.run_id is null or exists(select from lemma_life.workflow_runs r where r.task_id=t.id
        and r.run_id=b.run_id and r.state not in ('done','stopped','failed','expired')));
  return result;
end $$;
revoke all on function public.workflow_input_open(text) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_open(text) to authenticated;
