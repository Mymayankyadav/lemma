-- OS-L106. A file input ends with its run, or when the file is replaced.
create function lemma_life.workflow_input_current(b lemma_life.workflow_input_bindings)
returns boolean language sql security definer set search_path='' as $$
  select b.revoked is null
    and (b.run_id is null or exists(select from lemma_life.workflow_runs r
      where r.task_id=b.task_id and r.run_id=b.run_id and r.state not in ('done','failed','stopped','expired')
        and least(r.deadline,r.grant_expires)>clock_timestamp()))
    and not exists(select from lemma_life.drive_task_file_versions v
      join lemma_life.drive_task_file_versions newer on newer.file_id=v.file_id
      where v.id=b.version_id and newer.version>v.version and newer.admitted is not null)
$$;
revoke all on function lemma_life.workflow_input_current(lemma_life.workflow_input_bindings)
  from public,anon,authenticated,service_role;

-- Another approved input that is still open keeps its grants.
create function lemma_life.workflow_input_close(b lemma_life.workflow_input_bindings)
returns void language sql security definer set search_path='' as $$
  update lemma_life.drive_task_grants g set revoked=clock_timestamp()
    from lemma_life.drive_task_file_versions held join lemma_life.drive_task_files item on item.id=held.file_id
    where held.id=b.version_id and g.task_id=b.task_id and g.participant_id=b.reader_id and g.resource='file'
      and g.resource_ref=item.ref and g.access='read' and g.revoked is null
      and not exists(select from lemma_life.workflow_input_bindings other
        join lemma_life.drive_task_file_versions v on v.id=other.version_id
        where other.task_id=b.task_id and other.reader_id=b.reader_id and other.generation=b.generation
          and other.id<>b.id and v.file_id=held.file_id and (g.file_version is null or g.file_version=v.version)
          and other.approved and lemma_life.workflow_input_current(other))
$$;
revoke all on function lemma_life.workflow_input_close(lemma_life.workflow_input_bindings)
  from public,anon,authenticated,service_role;

create function lemma_life.workflow_input_run_ended()
returns trigger language plpgsql security definer set search_path='' as $$
declare b lemma_life.workflow_input_bindings;
begin
  for b in update lemma_life.workflow_input_bindings set revoked=clock_timestamp()
    where task_id=new.task_id and run_id=new.run_id and revoked is null returning *
  loop
    perform lemma_life.workflow_input_close(b);
  end loop;
  return null;
end $$;
revoke all on function lemma_life.workflow_input_run_ended() from public,anon,authenticated,service_role;
create trigger workflow_input_run_ended after update of state on lemma_life.workflow_runs
  for each row when (new.state in ('done','failed','stopped','expired') and old.state is distinct from new.state)
  execute function lemma_life.workflow_input_run_ended();

-- A new Drive grant first closes the inputs that have ended.
create function lemma_life.workflow_input_granted()
returns trigger language plpgsql security definer set search_path='' as $$
declare b lemma_life.workflow_input_bindings;
begin
  for b in update lemma_life.workflow_input_bindings past set revoked=clock_timestamp()
    from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id
    where v.id=past.version_id and f.ref=new.resource_ref and past.task_id=new.task_id
      and past.reader_id=new.participant_id and past.approved and past.revoked is null
      and not lemma_life.workflow_input_current(past) returning past.*
  loop
    perform lemma_life.workflow_input_close(b);
  end loop;
  return new;
end $$;
revoke all on function lemma_life.workflow_input_granted() from public,anon,authenticated,service_role;
create trigger workflow_input_granted before insert on lemma_life.drive_task_grants
  for each row when (new.resource='file' and new.access='read')
  execute function lemma_life.workflow_input_granted();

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
   where b.task_id=t.id and b.reader_id=m.id and b.generation=t.generation and b.revoked is null
    and not (b.approved and lemma_life.workflow_input_current(b)))
  and not exists(select from lemma_life.workflow_input_bindings b
   join lemma_life.drive_task_file_versions asked on asked.id=b.version_id and asked.task_id=t.id and asked.ref=p_version
   where b.task_id=t.id and b.reader_id=m.id and b.reader_epoch=m.epoch and b.generation=t.generation
    and b.approved and lemma_life.workflow_input_current(b)
    and (b.run_id is null or exists(select from lemma_life.workflow_runs r
     where r.task_id=t.id and r.run_id=b.run_id and r.state in ('running','waiting','pending'))))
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

create or replace function public.workflow_input_bind(p_task text,p_id uuid,p_draft uuid,p_mapping jsonb,p_read boolean,
  p_version text default null,p_offer jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; reader lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions;
  prior lemma_life.workflow_input_bindings; result jsonb; target text; moment timestamptz:=clock_timestamp();
begin
  t:=lemma_life.workflow_input_task(p_task);
  select m.* into reader from lemma_life.drive_task_participants m join public.life_clients c
    on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
    where m.task_id=t.id and m.state='active' and m.role='main';
  if not found or num_nonnulls(p_version,p_offer)<>1 or p_read is null then
    raise exception 'Input unavailable' using errcode='42501';
  end if;
  select * into prior from lemma_life.workflow_input_bindings where id=p_id and task_id=t.id;
  if found then
    if (prior.draft,prior.plan_id,prior.revision,prior.alias,prior.port,prior.kind,prior.approved,prior.reader_id)
      is distinct from (p_draft,p_mapping->>'plan',(p_mapping->>'revision')::int,p_mapping->>'alias',
      p_mapping->>'port',p_mapping->>'kind',p_read,reader.id) then
      raise exception 'Changed binding' using errcode='22023';
    end if;
    select * into strict v from lemma_life.drive_task_file_versions where id=prior.version_id;
    if (p_version is not null and p_version<>v.ref) or (p_offer is not null and v.sha256 is distinct from p_offer->>'sha256') then
      raise exception 'Changed input' using errcode='22023';
    end if;
  else
    if p_offer is not null then
      if not exists(select from lemma_life.drive_task_participants m join public.life_clients c
        on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
        where m.task_id=t.id and m.state='active' and m.role='workspace') then
        raise exception 'Manager required' using errcode='42501';
      end if;
      p_version:=lemma_life.drive_owner_offer(t,p_offer)->>'version';
    end if;
    select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=p_version
      and generation=t.generation and deleted is null and cleanup_claim is null and expires>clock_timestamp();
    if not found or (case p_mapping->>'kind'
      when 'capture' then v.mime in ('image/jpeg','image/png','image/webp')
      when 'document' then v.mime in ('application/pdf','text/plain') else false end) is not true then
      raise exception 'Incompatible input' using errcode='42501';
    end if;
    update lemma_life.workflow_input_bindings set revoked=moment,replaced=true
      where task_id=t.id and draft=p_draft and port=p_mapping->>'port' and revoked is null;
    insert into lemma_life.workflow_input_bindings(id,task_id,generation,draft,plan_id,revision,port,alias,kind,
      version_id,reader_id,reader_epoch,approved)
    values(p_id,t.id,t.generation,p_draft,p_mapping->>'plan',(p_mapping->>'revision')::int,
      p_mapping->>'port',p_mapping->>'alias',p_mapping->>'kind',v.id,reader.id,reader.epoch,p_read);
    -- The same file without the tick is held by the new input. Allowing it
    -- later needs no second Drive grant.
    perform lemma_life.workflow_input_close(b) from lemma_life.workflow_input_bindings b
      join lemma_life.drive_task_file_versions past on past.id=b.version_id
      where b.task_id=t.id and b.draft=p_draft and b.port=p_mapping->>'port' and b.replaced and b.revoked=moment
        and (p_read or past.file_id<>v.file_id);
  end if;
  result:=public.workflow_input_access(p_task,p_id,'preview');
  if p_offer is not null and result->>'state'='Waiting for manager' and public.workflow_input_staging(v.staging_path) then
    if not exists(select from storage.objects o where o.bucket_id='drive-workspace' and o.name=v.staging_path) then
      target:=v.staging_path;
    end if;
  end if;
  return jsonb_build_object('binding',result,'staging',target);
end $$;
grant execute on function public.workflow_input_bind(text,uuid,uuid,jsonb,boolean,text,jsonb) to authenticated;
