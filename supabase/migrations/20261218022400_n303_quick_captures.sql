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

do $deletion_guard$
begin
 if to_regprocedure('public.lemma_block_account_deletion_writes()') is not null then
  create trigger lemma_account_delete_write_guard
   before insert or update or delete on public.quick_captures for each row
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
values ('quick_captures') on conflict (table_name) do nothing;

-- Save one capture after its files are uploaded. A retry with the same id returns the saved row unchanged.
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
  -- A file belongs to one capture, so removing a capture never removes another one's file.
  if exists(select 1 from public.quick_captures q where q.user_id=u
   and q.attachments @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',file_id))) then
   raise exception 'This file is already in another quick capture' using errcode='22023';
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
 insert into public.quick_captures(id,user_id,body,attachments) values (p_id,u,p_body,files) returning * into saved;
 return pg_catalog.to_jsonb(saved);
end $save$;
revoke all on function public.quick_capture_save(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.quick_capture_save(uuid,text,jsonb) to authenticated;

-- The owner removes a capture. The returned storage keys are then removed through the Storage API.
create function public.quick_capture_discard(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $discard$
declare
 u uuid:=auth.uid();
 removed public.quick_captures;
begin
 if pg_catalog.current_setting('role',true) is distinct from 'authenticated' or u is null then
  raise exception 'Authenticated owner required' using errcode='42501';
 end if;
 delete from public.quick_captures where id=p_id and user_id=u returning * into removed;
 if not found then return pg_catalog.jsonb_build_object('removed',false,'files','[]'::jsonb); end if;
 return pg_catalog.jsonb_build_object('removed',true,'files',
  (select coalesce(pg_catalog.jsonb_agg(u::text||'/'||(a.value->>'id')),'[]'::jsonb)
   from pg_catalog.jsonb_array_elements(removed.attachments) a));
end $discard$;
revoke all on function public.quick_capture_discard(uuid) from public,anon,service_role;
grant execute on function public.quick_capture_discard(uuid) to authenticated;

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
