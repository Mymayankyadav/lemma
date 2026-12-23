-- Optional task details stay separate from the existing task command.
create function public.lemma_task_parts_ok(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p) is distinct from 'array' then false
    when jsonb_array_length(p) > 50 then false
    else not exists (
      select 1 from jsonb_array_elements(p) as e(part)
      where case when jsonb_typeof(part) <> 'object' then true else
        (select count(*) from jsonb_object_keys(part)) <> 3
        or jsonb_typeof(part->'id') is distinct from 'string' or part->>'id' !~ '^[A-Za-z0-9_-]{1,40}$'
        or jsonb_typeof(part->'title') is distinct from 'string'
        or part->>'title' ~ '(^[[:space:]]|[[:space:]]$)' or char_length(part->>'title') not between 1 and 200
        or jsonb_typeof(part->'done') is distinct from 'boolean' end)
      and (select count(distinct part->>'id') = count(*) from jsonb_array_elements(p) as e(part))
    end
$$;

alter table public.tasks add column parts jsonb not null default '[]'::jsonb;
alter table public.tasks add column link text;
alter table public.tasks add column file_id uuid;
alter table public.tasks add column remind_at timestamptz;
alter table public.tasks add constraint tasks_parts_shape check (public.lemma_task_parts_ok(parts));
alter table public.tasks add constraint tasks_link_shape check (link is null
  or (char_length(link) <= 2000 and link ~ '^https?://[^[:space:]]+$'));
alter table public.tasks add constraint tasks_file_fk foreign key (user_id, file_id)
  references public.sources(user_id, id) on delete set null (file_id) deferrable initially immediate;

-- Keep the old owner CRUD grants for the original columns. This invoker trigger
-- distinguishes direct edits from the definer command, FK cleanup and Undo.
create function lemma_life.guard_task_details() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated','anon','service_role') then
    if (tg_op = 'INSERT' and (new.parts <> '[]'::jsonb or new.link is not null
        or new.file_id is not null or new.remind_at is not null))
      or (tg_op = 'UPDATE' and (new.parts,new.link,new.file_id,new.remind_at)
        is distinct from (old.parts,old.link,old.file_id,old.remind_at)) then
      raise exception 'Task details require a command' using errcode='42501';
    end if;
  elsif tg_op = 'INSERT' and new.parts is null then
    -- Undo of a deletion journalled before the column existed.
    new.parts := '[]'::jsonb;
  end if;
  return new;
end $$;
revoke all on function lemma_life.guard_task_details() from public,anon,authenticated,service_role;
create trigger guard_task_details before insert or update of parts,link,file_id,remind_at
  on public.tasks for each row execute function lemma_life.guard_task_details();

-- Shared closed envelope for optimistic changes to an existing record.
create function lemma_life.line_change_target(p jsonb, resource_name text, op text, fields text[]) returns uuid
language plpgsql security invoker set search_path='' as $$
begin
  if jsonb_typeof(p) is distinct from 'object'
    or (p - array['operationId','schemaVersion','resource','operation','target','expectedVersion','patch']) <> '{}'
    or p->'schemaVersion' is distinct from '1'::jsonb
    or p->>'resource' is distinct from resource_name or p->>'operation' is distinct from op
    or jsonb_typeof(p->'operationId') is distinct from 'string'
    or not pg_input_is_valid(p->>'operationId','uuid')
    or jsonb_typeof(p->'target') is distinct from 'object' or (p->'target') - 'id' <> '{}'
    or jsonb_typeof(p#>'{target,id}') is distinct from 'string' or not pg_input_is_valid(p#>>'{target,id}','uuid')
    or jsonb_typeof(p->'expectedVersion') is distinct from 'number'
    or p->>'expectedVersion' !~ '^[1-9][0-9]*$' or not pg_input_is_valid(p->>'expectedVersion','integer')
    or jsonb_typeof(p->'patch') is distinct from 'object' or p->'patch' = '{}' or (p->'patch') - fields <> '{}' then
    raise exception 'Invalid change' using errcode='22023';
  end if;
  return (p#>>'{target,id}')::uuid;
end $$;
revoke all on function lemma_life.line_change_target(jsonb,text,text,text[]) from public,anon,authenticated,service_role;

create function public.task_extra_command(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  task_id uuid;
  op_id uuid;
  patch jsonb := p->'patch';
  current_version integer;
  reply jsonb;
  action_no bigint;
begin
  if owner_id is null then raise exception 'First-party owner required' using errcode='42501'; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  task_id := lemma_life.line_change_target(p,'tasks','update',array['parts','link','file_id','remind_at']);
  op_id := (p->>'operationId')::uuid;
  reply := public.lemma_trusted_receipt_begin(owner_id,op_id,'tasks',p);
  if reply is not null then return reply; end if;

  if (patch->'parts' <> 'null' and not public.lemma_task_parts_ok(patch->'parts'))
    or (patch->'link' <> 'null' and (jsonb_typeof(patch->'link') <> 'string'
      or char_length(patch->>'link') > 2000 or patch->>'link' !~ '^https?://[^/@?#]+([/?#]|$)'
      or patch->>'link' ~ '[[:space:][:cntrl:]]' or strpos(patch->>'link',chr(92)) > 0))
    or (patch->'file_id' <> 'null' and (jsonb_typeof(patch->'file_id') <> 'string'
      or not pg_input_is_valid(patch->>'file_id','uuid')))
    or (patch->'remind_at' <> 'null' and (jsonb_typeof(patch->'remind_at') <> 'string'
      or patch->>'remind_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
      or not pg_input_is_valid(patch->>'remind_at','timestamptz'))) then
    raise exception 'Invalid task details' using errcode='22023';
  end if;

  select version into current_version from public.tasks where user_id=owner_id and id=task_id for update;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  if current_version <> (p->>'expectedVersion')::integer then
    reply := jsonb_build_object('status','conflict','currentVersion',current_version);
  else
    if patch->>'file_id' is not null and not exists (
      select 1 from public.sources where user_id=owner_id and id=(patch->>'file_id')::uuid
    ) then raise exception 'Invalid task file' using errcode='22023'; end if;
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','task_extra_command',true);
    perform set_config('lemma.summary','Changed task details',true);
    update public.tasks set
      parts = case when patch ? 'parts' then coalesce(nullif(patch->'parts','null'),'[]') else parts end,
      link = case when patch ? 'link' then patch->>'link' else link end,
      file_id = case when patch ? 'file_id' then (patch->>'file_id')::uuid else file_id end,
      remind_at = case when patch ? 'remind_at' then (patch->>'remind_at')::timestamptz else remind_at end,
      version=version+1, updated_at=now()
      where user_id=owner_id and id=task_id returning version into current_version;
    select no into strict action_no from public.actions where user_id=owner_id and txid=txid_current();
    reply := jsonb_build_object('status','ok','id',task_id,'version',current_version,'actionNo',action_no);
  end if;
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'tasks',p,reply);
end $$;
revoke all on function public.task_extra_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.task_extra_command(jsonb) to authenticated;
