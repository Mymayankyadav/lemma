-- OS-L96. These are task records, never part of the portable plan body.
create table lemma_life.workflow_input_bindings (
  id uuid primary key,
  task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
  generation integer not null,
  draft uuid not null,
  plan_id text not null check (plan_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  revision integer not null check (revision > 0),
  port text not null check (port ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  alias text not null check (alias ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  kind text not null check (kind in ('document','capture')),
  version_id uuid not null references lemma_life.drive_task_file_versions(id) on delete cascade,
  reader_id uuid not null references lemma_life.drive_task_participants(id) on delete cascade,
  reader_epoch integer not null,
  approved boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  revoked timestamptz,
  replaced boolean not null default false,
  run_id uuid,
  foreign key(task_id,run_id) references lemma_life.workflow_runs(task_id,run_id) on delete cascade
);
alter table lemma_life.workflow_input_bindings enable row level security;
revoke insert, update, delete, truncate on lemma_life.workflow_input_bindings from anon, authenticated;
create unique index workflow_input_one_port on lemma_life.workflow_input_bindings(task_id,draft,port)
 where revoked is null and run_id is null;

create function lemma_life.workflow_input_task(p_task text, p_withdraw boolean default false)
returns lemma_life.drive_tasks language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks;
begin
  t:=lemma_life.drive_task_lock(lemma_life.first_party_owner(),p_task);
  if not p_withdraw and (t.state='paused' or not lemma_life.drive_chat_enabled(t.user_id)
    or not exists(select from public.settings s where s.user_id=t.user_id
      and s.flags @> '{"workflows":true,"fileIntake":true}')) then
    raise exception 'Task files unavailable' using errcode='42501';
  end if;
  return t;
end $$;
revoke all on function lemma_life.workflow_input_task(text,boolean) from public,anon,authenticated,service_role;

create function public.workflow_input_options(p_task text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; manager text; reader text; files jsonb;
begin
  t:=lemma_life.workflow_input_task(p_task);
  select m.display_name into manager from lemma_life.drive_task_participants m
    join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
    where m.task_id=t.id and m.state='active' and m.role='workspace' order by m.joined,m.id limit 1;
  select m.display_name into reader from lemma_life.drive_task_participants m
    join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
    where m.task_id=t.id and m.state='active' and m.role='main';
  if reader is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('ref',v.ref,'version',v.version,'name',f.name,
    'mime',v.mime,'size',v.size,'expires',least(v.expires,t.retention_until),'admitted',v.admitted is not null,
    'manager',coalesce(a.display_name,manager)) order by f.name,v.version desc),'[]') into files
  from lemma_life.drive_task_file_versions v
  join lemma_life.drive_task_files f on f.id=v.file_id and f.task_id=t.id
  left join lemma_life.drive_task_participants a on a.id=v.admitted_by
  where v.task_id=t.id and v.generation=t.generation and v.deleted is null and v.cleanup_claim is null
    and v.expires>clock_timestamp() and (v.admitted is not null or manager is not null)
    and not exists(select from lemma_life.drive_task_file_versions newer where newer.file_id=v.file_id
      and newer.version>v.version and newer.admitted is not null)
    and not exists(select from lemma_life.drive_file_checks chk where chk.version_id=v.id
      and chk.generation=t.generation and chk.stage='admission' and chk.decision='reject');
  return jsonb_build_object('files',files,'manager',manager,'reader',reader,'until',t.retention_until);
end $$;
revoke all on function public.workflow_input_options(text) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_options(text) to authenticated;

-- Only a single staged, owner-offered object is writable. An admission or a
-- read URL can still only come from the existing trusted workspace service.
create function public.workflow_input_staging(p_path text)
returns boolean language sql security definer set search_path='' as $$
  select exists(select from lemma_life.workflow_input_bindings b
    join lemma_life.drive_tasks t on t.id=b.task_id and t.generation=b.generation
    join lemma_life.drive_task_file_versions v on v.id=b.version_id and v.task_id=t.id
    join lemma_life.drive_task_participants m on m.id=v.offered_by and m.principal='owner'
    where t.user_id=lemma_life.first_party_owner() and t.state in ('planning','active')
      and t.retention_until>clock_timestamp() and b.revoked is null and v.staging_path=p_path
      and lemma_life.drive_chat_enabled(t.user_id)
      and exists(select from public.settings s where s.user_id=t.user_id and s.flags @> '{"workflows":true,"fileIntake":true}')
      and public.drive_file_upload_target(v.ref)->>'path'=p_path)
$$;
revoke all on function public.workflow_input_staging(text) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_staging(text) to authenticated;
do $storage$
begin
  if to_regclass('storage.objects') is not null then
    create policy workflow_input_stage_once on storage.objects for insert to authenticated
      with check(bucket_id='drive-workspace' and public.workflow_input_staging(name));
  end if;
end $storage$;

create function public.workflow_input_access(p_task text, p_id uuid, p_phase text, p_run uuid default null)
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
revoke all on function public.workflow_input_access(text,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_access(text,uuid,text,uuid) to authenticated;

create function public.workflow_input_bind(p_task text,p_id uuid,p_draft uuid,p_mapping jsonb,p_read boolean,
  p_version text default null,p_offer jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; reader lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions;
  prior lemma_life.workflow_input_bindings; result jsonb; target text;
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
    update lemma_life.workflow_input_bindings set revoked=clock_timestamp(),replaced=true
      where task_id=t.id and draft=p_draft and port=p_mapping->>'port' and revoked is null;
    insert into lemma_life.workflow_input_bindings(id,task_id,generation,draft,plan_id,revision,port,alias,kind,
      version_id,reader_id,reader_epoch,approved)
    values(p_id,t.id,t.generation,p_draft,p_mapping->>'plan',(p_mapping->>'revision')::int,
      p_mapping->>'port',p_mapping->>'alias',p_mapping->>'kind',v.id,reader.id,reader.epoch,p_read);
  end if;
  result:=public.workflow_input_access(p_task,p_id,'preview');
  if p_offer is not null and result->>'state'='Waiting for manager' and public.workflow_input_staging(v.staging_path) then
    if not exists(select from storage.objects o where o.bucket_id='drive-workspace' and o.name=v.staging_path) then
      target:=v.staging_path;
    end if;
  end if;
  return jsonb_build_object('binding',result,'staging',target);
end $$;
revoke all on function public.workflow_input_bind(text,uuid,uuid,jsonb,boolean,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_bind(text,uuid,uuid,jsonb,boolean,text,jsonb) to authenticated;

-- Export only the owner's task mappings. Paths, byte contents and read
-- capabilities stay in the private workspace. Account removal cascades.
create function public.workflow_input_export()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'task',t.ref,'plan',b.plan_id,'revision',b.revision,
    'port',b.port,'alias',b.alias,'type',b.kind,'created',b.created_at,'revoked',b.revoked,'run',b.run_id,
    'version',v.version,'approved',b.approved) order by b.created_at,b.id),'[]')
  from lemma_life.workflow_input_bindings b join lemma_life.drive_tasks t on t.id=b.task_id
  join lemma_life.drive_task_file_versions v on v.id=b.version_id where t.user_id=lemma_life.first_party_owner()
$$;
revoke all on function public.workflow_input_export() from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_export() to authenticated;

create function public.workflow_input_draft(p_task text, p_draft uuid, p_plan text, p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; result jsonb;
begin
  t:=lemma_life.workflow_input_task(p_task);
  select coalesce(jsonb_agg(public.workflow_input_access(p_task,b.id,'preview') order by b.created_at),'[]')
    into result from lemma_life.workflow_input_bindings b where b.task_id=t.id and b.draft=p_draft
      and b.plan_id=p_plan and b.revision=p_revision and b.revoked is null and b.run_id is null;
  return result;
end $$;
revoke all on function public.workflow_input_draft(text,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.workflow_input_draft(text,uuid,text,integer) to authenticated;
