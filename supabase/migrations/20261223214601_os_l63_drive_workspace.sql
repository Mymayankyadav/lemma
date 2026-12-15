-- Private, immutable admitted versions; staged paths are never used for reads.
create table lemma_life.drive_task_files (
 id uuid primary key default gen_random_uuid(),
 ref text not null unique default replace(gen_random_uuid()::text,'-','') check(ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 task_id uuid not null references lemma_life.drive_tasks(id),
 name text not null check(char_length(name) between 1 and 120),
 state text not null default 'staged' check(state in ('staged','admitted','expired')),
 unique(task_id,id)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_files from anon, authenticated;
create table lemma_life.drive_task_file_versions (
 id uuid primary key default gen_random_uuid(),
 ref text not null unique default replace(gen_random_uuid()::text,'-','') check(ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 task_id uuid not null, file_id uuid not null,
 version integer not null check(version>0),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 size integer not null check(size between 1 and 20971520),
 mime text not null check(mime in ('application/pdf','image/jpeg','image/png','image/webp','text/plain')),
 purpose text not null check(purpose in ('source','derived','checkpoint','export')),
 offered_by uuid not null, generation integer not null check(generation>=0),
 staging_path text not null unique, object_path text not null unique,
 staged timestamptz not null, admitted timestamptz, admitted_by uuid,
 expires timestamptz not null check(isfinite(expires)), deleted timestamptz,
 staging_deleted timestamptz, delete_attempts integer not null default 0 check(delete_attempts>=0),
 cleanup_claim uuid, cleanup_claim_path text, cleanup_claimed_at timestamptz,
 check((cleanup_claim is null and cleanup_claim_path is null and cleanup_claimed_at is null) or
       (cleanup_claim is not null and cleanup_claim_path in (staging_path,object_path) and cleanup_claimed_at is not null)),
 unique(file_id,version),
 foreign key(task_id,file_id) references lemma_life.drive_task_files(task_id,id),
 foreign key(task_id,offered_by) references lemma_life.drive_task_participants(task_id,id),
 foreign key(task_id,admitted_by) references lemma_life.drive_task_participants(task_id,id),
 check(staging_path<>object_path),
 check((admitted is null)=(admitted_by is null)),
 check(expires>staged)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_file_versions from anon, authenticated;
create index drive_workspace_expiry on lemma_life.drive_task_file_versions(expires) where deleted is null;
alter table lemma_life.drive_task_files enable row level security;
grant select on lemma_life.drive_task_files to authenticated;
create policy drive_task_files_owner on lemma_life.drive_task_files for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));
alter table lemma_life.drive_task_file_versions enable row level security;
grant select on lemma_life.drive_task_file_versions to authenticated;
create policy drive_task_file_versions_owner on lemma_life.drive_task_file_versions for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));

-- The local SQL harness does not install Storage; production has the schema.
do $bucket$
begin
 if to_regclass('storage.buckets') is not null then
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('drive-workspace','drive-workspace',false,20971520,array['application/pdf','image/jpeg','image/png','image/webp','text/plain']);
 end if;
end $bucket$;

create function public.drive_file_offer(p_owner uuid,p_task text,p_client uuid,p_name text,p_hash text,p_size integer,p_mime text,p_purpose text,p_file text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; f lemma_life.drive_task_files; v lemma_life.drive_task_file_versions; ts timestamptz; path text; next_version integer; grant_expiry timestamptz;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 if p_file is null then
  if m.output_kind is distinct from p_purpose or m.output_generation is distinct from t.generation then raise exception 'Offer not approved' using errcode='42501'; end if;
  insert into lemma_life.drive_task_files(task_id,name) values(t.id,p_name) returning * into f;
  next_version:=1;
  grant_expiry:=t.retention_until;
 else
  select * into f from lemma_life.drive_task_files where task_id=t.id and ref=p_file;
  if not found then raise exception 'Offer not approved' using errcode='42501'; end if;
  select max(g.expires) into grant_expiry from lemma_life.drive_task_grants g
   where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
   and g.access in ('upload','offer') and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp();
  if grant_expiry is null then raise exception 'Offer not approved' using errcode='42501'; end if;
  -- The task row lock serializes all offers, including simultaneous appends.
  select coalesce(max(version),0)+1 into next_version from lemma_life.drive_task_file_versions where file_id=f.id;
 end if;
 ts:=clock_timestamp();
 path:=t.ref||'/'||f.ref||'/'||replace(gen_random_uuid()::text,'-','');
 insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,expires)
 values(t.id,f.id,next_version,p_hash,p_size,p_mime,p_purpose,m.id,t.generation,'staging/'||path,'admitted/'||path,ts,ts+interval '15 minutes') returning * into v;
 return jsonb_build_object('file',f.ref,'version',v.ref,'path',v.staging_path,'expires',v.expires,'authorization_expires',least(v.expires,t.retention_until,grant_expiry));
end
$$;
revoke all on function public.drive_file_offer(uuid,text,uuid,text,text,integer,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_offer(uuid,text,uuid,text,text,integer,text,text,text) to service_role;

-- Recheck the exact staged version before issuing or accepting an upload
-- capability. Only the service can call this; the signed transport binds the version.
create function public.drive_file_upload_target(p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions;
 f lemma_life.drive_task_files; grant_expiry timestamptz;
begin
 select d.* into t from lemma_life.drive_tasks d join lemma_life.drive_task_file_versions w on w.task_id=d.id where w.ref=p_version;
 if not found then return null; end if;
 t:=lemma_life.drive_task_lock(t.user_id,t.ref);
 select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=p_version and generation=t.generation
  and admitted is null and deleted is null and cleanup_claim is null and expires>clock_timestamp();
 if not found then return null; end if;
 select * into m from lemma_life.drive_task_participants where id=v.offered_by and task_id=t.id and state='active';
 if not found then return null; end if;
 if not exists(select 1 from public.life_clients c where c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active') then return null; end if;
 if v.version=1 then
  if m.output_kind is distinct from v.purpose or m.output_generation is distinct from t.generation then return null; end if;
  grant_expiry:=t.retention_until;
 else
  select * into f from lemma_life.drive_task_files where id=v.file_id and task_id=t.id;
  select max(g.expires) into grant_expiry from lemma_life.drive_task_grants g
   where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
   and g.access in ('upload','offer') and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp();
  if grant_expiry is null then return null; end if;
 end if;
 return jsonb_build_object('path',v.staging_path,'expires',least(v.expires,t.retention_until,grant_expiry),'size',v.size,'mime',v.mime);
end
$$;
revoke all on function public.drive_file_upload_target(text) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_upload_target(text) to service_role;

create function public.drive_file_admission_candidate(p_owner uuid,p_task text,p_client uuid,p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 if m.role<>'workspace' then raise exception 'Workspace manager required' using errcode='42501'; end if;
 select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=p_version and generation=t.generation and deleted is null and cleanup_claim is null and expires>clock_timestamp();
 if not found or not exists(select 1 from lemma_life.drive_task_participants p where p.id=v.offered_by and p.state='active') then return null; end if;
 return jsonb_build_object('staging_path',v.staging_path,'object_path',v.object_path,'sha256',v.sha256,'size',v.size,'mime',v.mime,'already_admitted',v.admitted is not null);
end;
$$;
revoke all on function public.drive_file_admission_candidate(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_admission_candidate(uuid,text,uuid,text) to service_role;

create function public.drive_file_admit(p_owner uuid,p_task text,p_client uuid,p_version text,p_hash text,p_size integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions; ts timestamptz;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 if m.role<>'workspace' then raise exception 'Workspace manager required' using errcode='42501'; end if;
 select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=p_version and generation=t.generation for update;
 -- Recheck the clock and claim after acquiring the same row lock as cleanup.
 if not found or v.deleted is not null or v.cleanup_claim is not null or v.expires<=clock_timestamp() or v.sha256 is distinct from p_hash or v.size is distinct from p_size or not exists(select 1 from lemma_life.drive_task_participants p where p.id=v.offered_by and p.state='active') then return false; end if;
 -- The service verifies actual bytes (including an existing immutable object on retry).
 if not exists(select 1 from storage.objects s where s.bucket_id='drive-workspace' and s.name=v.object_path and s.metadata->>'size'=v.size::text and s.metadata->>'mimetype'=v.mime) then return false; end if;
 -- A lost successful response is retryable without extending retention or changing the admitting manager.
 if v.admitted is not null then return true; end if;
 ts:=clock_timestamp();
 update lemma_life.drive_task_file_versions set admitted=ts,admitted_by=m.id,expires=greatest(ts+interval '24 hours',t.retention_until) where id=v.id;
 update lemma_life.drive_task_files set state='admitted' where id=v.file_id;
 return true;
end
$$;
revoke all on function public.drive_file_admit(uuid,text,uuid,text,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_admit(uuid,text,uuid,text,text,integer) to service_role;

create function public.drive_file_read(p_owner uuid,p_task text,p_client uuid,p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; result jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 select jsonb_build_object('path',v.object_path,'expires',least(v.expires,t.retention_until,max(g.expires))) into result
 from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id
 join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref and g.access='read' and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp()
 where v.task_id=t.id and v.ref=p_version and v.admitted is not null and v.deleted is null and v.expires>clock_timestamp()
 group by v.object_path,v.expires;
 return result;
end
$$;
revoke all on function public.drive_file_read(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_read(uuid,text,uuid,text) to service_role;

create function public.drive_file_list(p_owner uuid,p_task text,p_client uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; result jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind','file_version','ref',v.ref,'file',f.ref,'task',t.ref,'name',f.name,'version',v.version,'sha256',v.sha256,'size',v.size,'mime',v.mime,'purpose',v.purpose,'staged',v.staged,'admitted',v.admitted,'admitted_by',manager.ref,'expires',v.expires,'delete_attempts',v.delete_attempts)) order by v.staged),'[]'::jsonb) into result
 from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id left join lemma_life.drive_task_participants manager on manager.id=v.admitted_by
 where v.task_id=t.id and v.expires>clock_timestamp() and v.deleted is null and
 ((v.admitted is null and v.generation=t.generation and (v.offered_by=m.id or m.role='workspace')) or
 (v.admitted is not null and exists(select 1 from lemma_life.drive_task_grants g where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref and g.access='read' and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp())));
 return result;
end
$$;
revoke all on function public.drive_file_list(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.drive_file_list(uuid,text,uuid) to service_role;

create function public.drive_workspace_cleanup_candidates() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('version',c.ref,'path',c.path,'kind',c.kind)),'[]'::jsonb) into result from (
 select v.ref,v.staging_path as path,'staging' as kind,v.staged
 from lemma_life.drive_task_file_versions v
 where (v.cleanup_claim is null or v.cleanup_claimed_at<=clock_timestamp()-interval '10 minutes') and
 (v.admitted is not null or v.expires<=clock_timestamp()) and
 (v.staging_deleted is null or exists(select 1 from storage.objects s where s.bucket_id='drive-workspace' and s.name=v.staging_path))
 union all
 select v.ref,v.object_path,'object',v.staged
 from lemma_life.drive_task_file_versions v
 where (v.cleanup_claim is null or v.cleanup_claimed_at<=clock_timestamp()-interval '10 minutes') and
 v.expires<=clock_timestamp() and
 (v.deleted is null or exists(select 1 from storage.objects s where s.bucket_id='drive-workspace' and s.name=v.object_path))
 order by staged,ref,kind limit 100
 ) c;
 return result;
end
$$;
revoke all on function public.drive_workspace_cleanup_candidates() from public, anon, authenticated, service_role;
grant execute on function public.drive_workspace_cleanup_candidates() to service_role;

-- A candidate list is advisory: only a database claim authorizes Storage deletion.
-- Claim under the same version row lock as admission and recheck current expiry.
-- A ten-minute lease recovers abandoned work; immutable paths cannot be reused.
create function public.drive_workspace_cleanup_claim(p_version text,p_path text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v lemma_life.drive_task_file_versions; token uuid; ts timestamptz;
begin
 select * into v from lemma_life.drive_task_file_versions where ref=p_version for update skip locked;
 if not found then return null; end if;
 ts:=clock_timestamp();
 if v.cleanup_claim is not null and v.cleanup_claimed_at>ts-interval '10 minutes' then return null; end if;
 if p_path=v.staging_path and (v.admitted is not null or v.expires<=ts) and
    (v.staging_deleted is null or exists(select 1 from storage.objects s where s.bucket_id='drive-workspace' and s.name=v.staging_path)) then
  null;
 elsif p_path=v.object_path and v.expires<=ts and
    (v.deleted is null or exists(select 1 from storage.objects s where s.bucket_id='drive-workspace' and s.name=v.object_path)) then
  null;
 else return null;
 end if;
 token:=gen_random_uuid();
 update lemma_life.drive_task_file_versions set cleanup_claim=token,cleanup_claim_path=p_path,cleanup_claimed_at=ts where id=v.id;
 return token;
end
$$;
revoke all on function public.drive_workspace_cleanup_claim(text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_workspace_cleanup_claim(text,text) to service_role;

create function public.drive_workspace_cleanup_result(p_version text,p_path text,p_removed boolean,p_claim uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v lemma_life.drive_task_file_versions;
begin
 select * into v from lemma_life.drive_task_file_versions where ref=p_version for update;
 if not found or p_claim is null or v.cleanup_claim is distinct from p_claim or v.cleanup_claim_path is distinct from p_path then return false; end if;
 if p_path=v.staging_path then
  if p_removed then
   update lemma_life.drive_task_file_versions set staging_deleted=clock_timestamp() where id=v.id;
  else
   update lemma_life.drive_task_file_versions set delete_attempts=delete_attempts+1 where id=v.id;
  end if;
 elsif p_path=v.object_path then
  if p_removed then
   update lemma_life.drive_task_file_versions set deleted=clock_timestamp() where id=v.id;
   update lemma_life.drive_task_files set state='expired' where id=v.file_id and not exists(select 1 from lemma_life.drive_task_file_versions other where other.file_id=v.file_id and other.deleted is null);
  else
   update lemma_life.drive_task_file_versions set delete_attempts=delete_attempts+1 where id=v.id;
  end if;
 else return false;
 end if;
 update lemma_life.drive_task_file_versions set cleanup_claim=null,cleanup_claim_path=null,cleanup_claimed_at=null where id=v.id;
 return true;
end
$$;
revoke all on function public.drive_workspace_cleanup_result(text,text,boolean,uuid) from public, anon, authenticated, service_role;
grant execute on function public.drive_workspace_cleanup_result(text,text,boolean,uuid) to service_role;

do $schedule$
begin
 if to_regclass('cron.job') is not null and to_regclass('vault.decrypted_secrets') is not null
  and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null then
  perform cron.schedule('lemma-drive-workspace-cleanup','*/5 * * * *',$job$
   select net.http_post(
     url:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/push',
     body:='{"driveWorkspaceCleanup":true}'::jsonb,
     headers:=jsonb_build_object('Content-Type','application/json','x-push-secret',decrypted_secret),
     timeout_milliseconds:=25000)
   from vault.decrypted_secrets where name='push_shared_secret';
  $job$);
 end if;
end $schedule$;
