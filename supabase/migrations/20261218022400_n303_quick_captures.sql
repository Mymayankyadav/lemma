-- N303 (Owner): Quick capture. Text, photos and files saved as they are, for an agent to sort later through the MCP.
-- Files live in the private `quick-captures` bucket at exactly <owner UUID>/<file UUID>; a capture row names them.
create table public.quick_captures (
 id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 body text not null default '' check (char_length(body)<=4000),
 attachments jsonb not null default '[]'::jsonb
  check (jsonb_typeof(attachments)='array' and jsonb_array_length(attachments)<=10),
 status text not null default 'open' check (status in ('open','done','dismissed')),
 outcome text check (outcome is null or char_length(outcome)<=1000),
 resolved_at timestamptz,
 version integer not null default 1 check (version>=1),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (char_length(btrim(body))>0 or jsonb_array_length(attachments)>0),
 check ((status='open')=(resolved_at is null))
);
create index quick_captures_owner_status on public.quick_captures(user_id,status,created_at desc);
alter table public.quick_captures enable row level security;
revoke insert,update,delete,truncate on public.quick_captures from anon,authenticated;
grant select on public.quick_captures to authenticated;
grant select,update on public.quick_captures to service_role;
create policy "Quick capture owner reads" on public.quick_captures
 for select to authenticated using (user_id=(select auth.uid()));

-- One row per stored file. Its primary key gives a file to at most one capture, transactionally, even under concurrent
-- saves. A row whose capture is gone is a pending removal: it keeps the key until the owner confirms Storage no longer
-- holds the file, so the file can be neither lost track of nor attached again meanwhile.
create table public.quick_capture_files (
 file_id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 capture_id uuid,
 created_at timestamptz not null default now(),
 removing_since timestamptz,
 check ((capture_id is null)=(removing_since is not null))
);
create index quick_capture_files_capture on public.quick_capture_files(capture_id) where capture_id is not null;
create index quick_capture_files_removing on public.quick_capture_files(user_id,removing_since) where capture_id is null;
alter table public.quick_capture_files enable row level security;
revoke insert,update,delete,truncate on public.quick_capture_files from anon,authenticated;
grant select on public.quick_capture_files to authenticated;
create policy "Quick capture owner reads file claims" on public.quick_capture_files
 for select to authenticated using (user_id=(select auth.uid()));

do $deletion_guard$
begin
 if to_regprocedure('public.lemma_block_account_deletion_writes()') is not null then
  create trigger lemma_account_delete_write_guard
   before insert or update or delete on public.quick_captures for each row
   execute function public.lemma_block_account_deletion_writes();
  create trigger lemma_account_delete_write_guard
   before insert or update or delete on public.quick_capture_files for each row
   execute function public.lemma_block_account_deletion_writes();
 end if;
end $deletion_guard$;

do $storage$
begin
 if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
  insert into storage.buckets (id,name,public,file_size_limit)
  values ('quick-captures','quick-captures',false,26214400) on conflict (id) do nothing;
  create policy "Quick capture owner uploads" on storage.objects
   for insert to authenticated with check (
    bucket_id='quick-captures' and (storage.foldername(name))=array[(select auth.uid())::text]
    and storage.filename(name) ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   );
  create policy "Quick capture owner reads files" on storage.objects
   for select to authenticated using (
    bucket_id='quick-captures' and (storage.foldername(name))=array[(select auth.uid())::text]
   );
  create policy "Quick capture owner removes files" on storage.objects
   for delete to authenticated using (
    bucket_id='quick-captures' and (storage.foldername(name))=array[(select auth.uid())::text]
   );
 end if;
end $storage$;
insert into lemma_export_private.additional_tables (table_name)
values ('quick_captures'),('quick_capture_files') on conflict (table_name) do nothing;

-- Save one capture after its files are uploaded. A retry with the same id, concurrent or not, returns the saved row.
create function public.quick_capture_save(p_id uuid,p_body text,p_attachments jsonb)
returns jsonb language plpgsql security definer set search_path='' as $save$
declare
 u uuid:=auth.uid();
 saved public.quick_captures;
 files jsonb:='[]'::jsonb;
 item record;
 object record;
 file_id uuid;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 if p_id is null or p_body is null or pg_catalog.char_length(p_body)>4000
  or pg_catalog.jsonb_typeof(p_attachments) is distinct from 'array' or pg_catalog.jsonb_array_length(p_attachments)>10
  or pg_catalog.pg_column_size(p_attachments)>8192 then
  raise exception 'Invalid quick capture' using errcode='22023';
 end if;
 select * into saved from public.quick_captures where id=p_id;
 if found then
  if saved.user_id is distinct from u then raise exception 'Invalid quick capture' using errcode='22023'; end if;
  return pg_catalog.to_jsonb(saved);
 end if;
 if (select count(*) from public.quick_captures q where q.user_id=u and q.status='open')>=1000 then
  raise exception 'Too many open quick captures; sort some first' using errcode='54000';
 end if;
 for item in select a.value from pg_catalog.jsonb_array_elements(p_attachments) a loop
  if pg_catalog.jsonb_typeof(item.value) is distinct from 'object'
   or coalesce(item.value->>'id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   or pg_catalog.char_length(coalesce(item.value->>'name','')) not between 1 and 200 then
   raise exception 'Invalid quick capture file' using errcode='22023';
  end if;
  file_id:=(item.value->>'id')::uuid;
  if files @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',file_id)) then
   raise exception 'Quick capture files must be distinct' using errcode='22023';
  end if;
  select s.metadata->>'mimetype' mime,(s.metadata->>'size')::bigint bytes into object
   from storage.objects s where s.bucket_id='quick-captures' and s.name=u::text||'/'||file_id::text and s.owner_id=u::text;
  if not found or object.bytes is null or object.bytes not between 1 and 26214400 then
   raise exception 'A quick capture file is unavailable' using errcode='22023';
  end if;
  files:=files||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',file_id,'name',item.value->>'name',
   'mime',pg_catalog.left(coalesce(object.mime,'application/octet-stream'),120),'bytes',object.bytes));
 end loop;
 if pg_catalog.char_length(pg_catalog.btrim(p_body))=0 and pg_catalog.jsonb_array_length(files)=0 then
  raise exception 'Add text, a photo or a file' using errcode='22023';
 end if;
 -- A concurrent save of the same id waits here for the other one and then returns its row.
 insert into public.quick_captures(id,user_id,body,attachments) values (p_id,u,p_body,files)
  on conflict (id) do nothing returning * into saved;
 if not found then
  select * into saved from public.quick_captures where id=p_id;
  if not found or saved.user_id is distinct from u then raise exception 'Invalid quick capture' using errcode='22023'; end if;
  return pg_catalog.to_jsonb(saved);
 end if;
 -- Each file is claimed once; a file in another capture, or still being removed, fails the whole save.
 begin
  insert into public.quick_capture_files(file_id,user_id,capture_id)
   select (a.value->>'id')::uuid,u,p_id from pg_catalog.jsonb_array_elements(files) a;
 exception when unique_violation then
  raise exception 'This file is already in another quick capture' using errcode='22023';
 end;
 return pg_catalog.to_jsonb(saved);
end $save$;
revoke all on function public.quick_capture_save(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.quick_capture_save(uuid,text,jsonb) to authenticated;

-- The owner's files whose capture is gone, as Storage keys, oldest first (at most 100 per call).
create function public.quick_capture_pending_files()
returns jsonb language plpgsql security definer set search_path='' as $pending$
declare
 u uuid:=auth.uid();
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 return (select coalesce(pg_catalog.jsonb_agg(u::text||'/'||f.file_id::text order by f.removing_since,f.file_id),'[]'::jsonb)
  from (select file_id,removing_since from public.quick_capture_files
   where user_id=u and capture_id is null order by removing_since,file_id limit 100) f);
end $pending$;
revoke all on function public.quick_capture_pending_files() from public,anon,service_role;
grant execute on function public.quick_capture_pending_files() to authenticated;

-- The owner removes a capture. Its files become pending removals, returned with any earlier ones, so a lost reply or
-- a failed Storage removal can be retried; quick_capture_files_removed forgets them once Storage confirms.
create function public.quick_capture_discard(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $discard$
declare
 u uuid:=auth.uid();
 removed boolean;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 delete from public.quick_captures where id=p_id and user_id=u;
 removed:=found;
 update public.quick_capture_files set capture_id=null,removing_since=pg_catalog.now()
  where user_id=u and capture_id=p_id;
 return pg_catalog.jsonb_build_object('removed',removed,'files',public.quick_capture_pending_files());
end $discard$;
revoke all on function public.quick_capture_discard(uuid) from public,anon,service_role;
grant execute on function public.quick_capture_discard(uuid) to authenticated;

-- After Storage removed the files, forget the pending ones it no longer holds. A file still stored stays pending.
create function public.quick_capture_files_removed(p_file_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $removed$
declare
 u uuid:=auth.uid();
 released integer;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 if p_file_ids is null or pg_catalog.cardinality(p_file_ids)>100 then
  raise exception 'Invalid quick capture files' using errcode='22023';
 end if;
 delete from public.quick_capture_files f where f.user_id=u and f.capture_id is null and f.file_id=any(p_file_ids)
  and not exists(select 1 from storage.objects s where s.bucket_id='quick-captures' and s.name=u::text||'/'||f.file_id::text);
 get diagnostics released=row_count;
 return pg_catalog.jsonb_build_object('released',released,'pending',
  (select count(*) from public.quick_capture_files f where f.user_id=u and f.capture_id is null));
end $removed$;
revoke all on function public.quick_capture_files_removed(uuid[]) from public,anon,service_role;
grant execute on function public.quick_capture_files_removed(uuid[]) to authenticated;

-- The MCP (service role) marks what a capture became, or reopens it. Bound to the owner the connector resolved.
create function public.quick_capture_resolve(p_owner uuid,p_id uuid,p_status text,p_outcome text,p_expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $resolve$
declare
 saved public.quick_captures;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
  raise exception 'Connector session required' using errcode='42501';
 end if;
 if p_owner is null or p_id is null or p_status is null or p_status not in ('open','done','dismissed')
  or pg_catalog.char_length(coalesce(p_outcome,''))>1000 then
  raise exception 'Invalid quick capture update' using errcode='22023';
 end if;
 select * into saved from public.quick_captures where id=p_id and user_id=p_owner for update;
 if not found then raise exception 'Quick capture not found' using errcode='P0002'; end if;
 if p_expected_version is not null and p_expected_version<>saved.version then
  raise exception 'Quick capture changed (version %); read it again', saved.version using errcode='40001';
 end if;
 update public.quick_captures set status=p_status,
  outcome=case when p_status='open' then null else nullif(pg_catalog.btrim(p_outcome),'') end,
  resolved_at=case when p_status='open' then null else coalesce(saved.resolved_at,pg_catalog.now()) end,
  version=saved.version+1,updated_at=pg_catalog.now()
  where id=p_id and user_id=p_owner returning * into saved;
 return pg_catalog.to_jsonb(saved);
end $resolve$;
revoke all on function public.quick_capture_resolve(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.quick_capture_resolve(uuid,uuid,text,text,integer) to service_role;
