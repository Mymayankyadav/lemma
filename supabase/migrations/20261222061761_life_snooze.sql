-- Life triage is separate from the legacy feed and sync-owned index.
create table public.life_row_actions (
  user_id uuid not null references auth.users(id) on delete cascade,
  target_kind text not null check (target_kind in ('activity','mail')),
  target_id uuid not null,
  activity_id uuid generated always as (case when target_kind = 'activity' then target_id end) stored,
  mail_id uuid generated always as (case when target_kind = 'mail' then target_id end) stored,
  action text not null check (action in ('done','snooze','dismiss')),
  snoozed_until timestamptz check (isfinite(snoozed_until)),
  operation_id uuid not null,
  primary key (user_id, target_kind, target_id),
  foreign key (user_id, activity_id) references public.life_activity_items(user_id, id) on delete cascade,
  foreign key (user_id, mail_id) references public.life_mail_messages(user_id, id) on delete cascade,
  check ((action = 'snooze') = (snoozed_until is not null))
);
create index life_row_actions_activity on public.life_row_actions(user_id, activity_id) where activity_id is not null;
create index life_row_actions_mail on public.life_row_actions(user_id, mail_id) where mail_id is not null;
create index life_row_actions_wake on public.life_row_actions(user_id, snoozed_until) where action = 'snooze';
alter table public.life_row_actions enable row level security;
revoke all on table public.life_row_actions from public, anon, authenticated, service_role;
grant select on public.life_row_actions to authenticated;
create policy life_row_actions_owner on public.life_row_actions for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

-- The shared journal also serves Study's service-role Undo dispatcher. Enforce
-- the first-party boundary at the row, including all journal inverse writes.
create function lemma_life.guard_row_action_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  caller text := current_setting('role',true);
  owner_id uuid;
begin
  if tg_op = 'DELETE' then
    -- Referential cleanup is proved by the missing parent, not trigger depth
    -- alone. Rotation keeps its parent and cannot use this exception.
    if pg_trigger_depth() > 1 and (
      not exists(select 1 from auth.users u where u.id = old.user_id)
      or (old.target_kind = 'activity' and not exists(select 1 from public.life_activity_items a
        where (a.user_id,a.id) = (old.user_id,old.target_id)))
      or (old.target_kind = 'mail' and not exists(select 1 from public.life_mail_messages m
        where (m.user_id,m.id) = (old.user_id,old.target_id)))) then return old; end if;
    if caller = 'service_role' and exists(select 1 from public.account_deletion_requests d
      where d.user_id = old.user_id and d.cleanup_txid = pg_catalog.txid_current()
        and d.cleanup_pid = pg_catalog.pg_backend_pid()) then return old; end if;
  end if;
  -- Direct database-owner maintenance remains possible; a definer entered by
  -- PostgREST or the connector does not have this session identity and role.
  if caller = 'none' and session_user = current_user then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if caller = 'authenticated' then
    owner_id := lemma_life.first_party_owner();
    if tg_op = 'DELETE' and old.user_id = owner_id then return old; end if;
    if tg_op = 'INSERT' and new.user_id = owner_id then return new; end if;
    if tg_op = 'UPDATE' and old.user_id = owner_id and new.user_id = owner_id then return new; end if;
  end if;
  raise exception 'First-party Life owner required' using errcode = '42501';
end
$$;
revoke all on function lemma_life.guard_row_action_write() from public,anon,authenticated,service_role;
create trigger life_row_action_write_guard before insert or update or delete on public.life_row_actions
  for each row execute function lemma_life.guard_row_action_write();
create trigger lemma_account_delete_write_guard before insert or update or delete on public.life_row_actions
  for each row execute function public.lemma_block_account_deletion_writes();

-- A retention sweep can cascade across owners. Only explicit changes belong in history.
create trigger lemma_log_change after insert or update or delete on public.life_row_actions
  for each row when (pg_trigger_depth() = 0 and current_setting('role',true) = 'authenticated')
    execute function public.log_change();
insert into public.lemma_undo_tables(table_name) values ('life_row_actions');

-- Rotation is not expiry: a result explicitly triaged by its owner must keep
-- its identity until the original TTL. Legacy feeds still exclude it.
create table public.life_rotation_holds (
  user_id uuid not null,
  activity_id uuid not null,
  primary key(user_id,activity_id),
  foreign key(user_id,activity_id) references public.life_activity_items(user_id,id) on delete cascade
);
alter table public.life_rotation_holds enable row level security;
revoke all on table public.life_rotation_holds from public,anon,authenticated,service_role;
grant select on public.life_rotation_holds to authenticated;
create policy life_rotation_holds_owner on public.life_rotation_holds for select to authenticated
  using(user_id = (select lemma_life.first_party_owner()));

create function lemma_life.hold_triaged_rotation()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  if pg_trigger_depth() <> 1 or current_setting('role',true) <> 'service_role'
    or old.expires_at <= statement_timestamp()
    or exists(select 1 from public.account_deletion_requests d where d.user_id = old.user_id) then return old; end if;
  if not exists(select 1 from public.life_row_actions r
    where (r.user_id,r.target_kind,r.target_id) = (old.user_id,'activity',old.id)) then return old; end if;
  perform 1 from public.life_sources s where (s.user_id,s.id) = (old.user_id,old.source_id)
    and s.enabled and s.kind in ('youtube','arxiv')
    and exists(select 1 from lemma_life.sync_connections c
      where (c.user_id,c.source_id) = (s.user_id,s.id) and c.provider = s.kind
        and c.claimed is not null and c.lease_until > statement_timestamp()
        and c.status in ('ready','quota','error')) for share of s nowait;
  if not found then return old; end if;
  insert into public.life_rotation_holds(user_id,activity_id) values(old.user_id,old.id) on conflict do nothing;
  update public.life_activity_items set dismissed = true where (user_id,id) = (old.user_id,old.id);
  return null;
end
$$;
revoke all on function lemma_life.hold_triaged_rotation() from public,anon,authenticated,service_role;
create trigger life_hold_triaged_rotation before delete on public.life_activity_items
  for each row execute function lemma_life.hold_triaged_rotation();

create function lemma_life.release_observed_rotation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role',true) = 'service_role' and exists(select 1 from public.life_rotation_holds h
      where (h.user_id,h.activity_id) = (old.user_id,old.id)) then
    delete from public.life_rotation_holds where (user_id,activity_id) = (old.user_id,old.id);
    new.dismissed := false;
  end if;
  return new;
end
$$;
revoke all on function lemma_life.release_observed_rotation() from public,anon,authenticated,service_role;
create trigger life_release_observed_rotation before update of kind,title,summary,occurred_at,expires_at on public.life_activity_items
  for each row execute function lemma_life.release_observed_rotation();

create function lemma_life.clear_disabled_rotation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.life_activity_items a where (a.user_id,a.source_id) = (old.user_id,old.id)
      and exists(select 1 from public.life_rotation_holds h where (h.user_id,h.activity_id) = (a.user_id,a.id));
    return old;
  elsif not new.enabled then
    delete from public.life_activity_items a where (a.user_id,a.source_id) = (new.user_id,new.id)
      and exists(select 1 from public.life_rotation_holds h where (h.user_id,h.activity_id) = (a.user_id,a.id));
  end if;
  return new;
end
$$;
revoke all on function lemma_life.clear_disabled_rotation() from public,anon,authenticated,service_role;
create trigger life_clear_disabled_rotation after update of enabled on public.life_sources
  for each row execute function lemma_life.clear_disabled_rotation();
create trigger life_clear_deleted_rotation before delete on public.life_sources
  for each row execute function lemma_life.clear_disabled_rotation();

create view public.life_activity_triage_v with (security_invoker = true) as
  select a.id,a.kind,a.title,a.summary,a.occurred_at,a.expires_at,
    s.label as source_label,s.kind as source_kind,am.external_url,am.schedule_precision,am.schedule_date,
    r.snoozed_until
  from public.life_activity_items a
  left join public.life_sources s on (s.user_id,s.id) = (a.user_id,a.source_id)
  left join lemma_life.sync_activity_metadata am on (am.user_id,am.activity_id) = (a.user_id,a.id)
  left join public.life_row_actions r on (r.user_id,r.target_kind,r.target_id) = (a.user_id,'activity',a.id)
  where a.expires_at > statement_timestamp() and (not a.dismissed or (s.enabled and exists(
    select 1 from public.life_rotation_holds h where (h.user_id,h.activity_id) = (a.user_id,a.id))))
    and (r.action is null or (r.action = 'snooze' and r.snoozed_until <= statement_timestamp()));
grant select on public.life_activity_triage_v to authenticated;

-- Life records whether the owner opened the indexed message here. The source
-- mailbox stays read-only and its read state is independent.
alter table public.life_mail_messages add column read_in_life_at timestamptz;

create function public.life_mark_mail_read(p_message_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null or pg_catalog.current_setting('role',true) is distinct from 'authenticated' then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  update public.life_mail_messages m set read_in_life_at = statement_timestamp()
    where (m.user_id,m.id) = (owner_id,p_message_id) and m.expires_at > statement_timestamp()
      and m.read_in_life_at is null;
  if not found and not exists (select 1 from public.life_mail_messages m
    where (m.user_id,m.id) = (owner_id,p_message_id) and m.expires_at > statement_timestamp()) then
    raise exception 'Indexed message unavailable' using errcode = 'P0002';
  end if;
end
$$;
revoke all on function public.life_mark_mail_read(uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_mark_mail_read(uuid) to authenticated;

create function lemma_life.classify_triage_mail(p_activity_kind text,p_subject text,p_snippet text)
returns text language sql immutable set search_path = '' as $$
  select case when p_activity_kind in ('seminar','deadline','order','delivery') then p_activity_kind
    when concat_ws(' ',p_subject,p_snippet) ~* '\m(delivery|delivered|parcel|shipment)\M'
      and concat_ws(' ',p_subject,p_snippet) !~* '(delivery status notification|mail delivery subsystem|undelivered mail)'
      then 'delivery' else coalesce(p_activity_kind,'mail') end
$$;
revoke all on function lemma_life.classify_triage_mail(text,text,text) from public,anon,authenticated,service_role;
grant execute on function lemma_life.classify_triage_mail(text,text,text) to authenticated;

create view public.life_mail_triage_v with (security_invoker = true) as
  select m.id,m.subject,m.snippet,mm.sender,m.received_at,m.expires_at,coalesce(mm.important,false) as important,
    s.label as source_label,s.kind as source_kind,m.read_in_life_at is null as unread,
    concat_ws(' ',m.subject,m.snippet,mm.sender,s.label) as search_text,
    lemma_life.classify_triage_mail(a.kind,m.subject,m.snippet) as mail_kind,
    a.id as activity_id,a.kind as activity_kind,a.title as activity_title,a.summary as activity_summary,a.occurred_at as activity_at,
    am.external_url,am.schedule_precision,am.schedule_date,r.snoozed_until
  from public.life_mail_messages m
  left join public.life_activity_items a on (a.user_id,a.dedupe_key) = (m.user_id,m.dedupe_key)
  left join public.life_sources s on (s.user_id,s.id) = (m.user_id,m.source_id)
  left join lemma_life.sync_mail_metadata mm on (mm.user_id,mm.message_id) = (m.user_id,m.id)
  left join lemma_life.sync_activity_metadata am on (am.user_id,am.activity_id) = (a.user_id,a.id)
  left join public.life_row_actions r on (r.user_id,r.target_kind,r.target_id) = (m.user_id,'mail',m.id)
  where m.expires_at > statement_timestamp()
    and (r.action is null or (r.action = 'snooze' and r.snoozed_until <= statement_timestamp()));
grant select on public.life_mail_triage_v to authenticated;

create view public.life_next_snooze_v with (security_invoker = true) as
  select min(snoozed_until) as snoozed_until
  from public.life_row_actions where action = 'snooze' and snoozed_until > statement_timestamp();
grant select on public.life_next_snooze_v to authenticated;

create function public.life_triage_command(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  kind text := p->>'kind';
  command text := p->>'action';
  operation_id uuid;
  item_id uuid;
  target_expires timestamptz;
  wake_at timestamptz;
  reply jsonb;
  action_no bigint;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object'
    or (p - array['operationId','kind','id','action','until']) <> '{}'::jsonb
    or kind is null or kind not in ('activity','mail')
    or command is null or command not in ('done','snooze','dismiss')
    or (command = 'snooze') is distinct from (p ? 'until')
    or pg_catalog.pg_input_is_valid(p->>'operationId','uuid') is distinct from true
    or pg_catalog.pg_input_is_valid(p->>'id','uuid') is distinct from true then
    raise exception 'Invalid Life row action' using errcode = '22023';
  end if;
  operation_id := (p->>'operationId')::uuid;
  item_id := (p->>'id')::uuid;
  if kind = 'mail' then
    select m.expires_at into target_expires from public.life_mail_messages m
      where (m.user_id,m.id) = (owner_id,item_id) and m.expires_at > statement_timestamp() for key share;
  else
    select a.expires_at into target_expires from public.life_activity_items a
      where (a.user_id,a.id) = (owner_id,item_id) and a.expires_at > statement_timestamp()
        and (not a.dismissed or exists(select 1 from public.life_rotation_holds h
          join public.life_sources s on (s.user_id,s.id) = (a.user_id,a.source_id) and s.enabled
          where (h.user_id,h.activity_id) = (a.user_id,a.id))) for key share;
  end if;
  if target_expires is null then raise exception 'Life item not found' using errcode = 'P0002'; end if;
  reply := public.lemma_trusted_receipt_begin(owner_id,operation_id,'life_row_actions',p);
  if reply is not null then return reply; end if;

  if command = 'snooze' then
    if coalesce(p->>'until','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
      or pg_catalog.pg_input_is_valid(p->>'until','timestamp with time zone') is distinct from true then
      raise exception 'Snooze requires an absolute time' using errcode = '22023';
    end if;
    wake_at := (p->>'until')::timestamptz;
    if wake_at <= clock_timestamp() or wake_at >= target_expires then
      raise exception 'Snooze requires a future time before this item expires' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_triage_command',true);
  perform pg_catalog.set_config('lemma.summary',case command when 'snooze' then 'Snoozed a Life item'
    when 'done' then 'Marked a Life item done' else 'Dismissed a Life item' end,true);
  insert into public.life_row_actions(user_id,target_kind,target_id,action,snoozed_until,operation_id)
    values(owner_id,kind,item_id,command,wake_at,operation_id)
    on conflict (user_id,target_kind,target_id) do update set
      action = excluded.action, snoozed_until = excluded.snoozed_until, operation_id = excluded.operation_id;
  select a.no into strict action_no from public.actions a where a.user_id = owner_id and a.txid = txid_current();
  return public.lemma_trusted_receipt_finish(owner_id,operation_id,'life_row_actions',p,
    pg_catalog.jsonb_build_object('status','applied','actionNo',action_no));
end
$$;
revoke all on function public.life_triage_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_triage_command(jsonb) to authenticated;

create function public.life_undo_triage(p_action_no bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  original public.actions%rowtype;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select a.* into original from public.actions a
    where (a.user_id,a.no,a.tool) = (owner_id,p_action_no,'life_triage_command')
      and (select count(*) = 1 and bool_and(c.table_name = 'life_row_actions')
        from public.action_changes c where c.action_no = a.no);
  if not found then raise exception 'Life action not found' using errcode = 'P0002'; end if;
  if original.undone_by is null then
    begin
      perform public.undo_action(owner_id,p_action_no);
    exception when raise_exception then
      -- A repeated request may arrive just after the first inverse committed.
      if not exists (select 1 from public.actions a
        where (a.user_id,a.no) = (owner_id,p_action_no) and a.undone_by is not null) then raise; end if;
    end;
  end if;
  return true;
end
$$;
revoke all on function public.life_undo_triage(bigint) from public, anon, authenticated, service_role;
grant execute on function public.life_undo_triage(bigint) to authenticated;

-- The existing calendar command still owns the actual block. Life fields
-- travel with it in the same transaction and are covered by the same journal.
create table public.life_calendar_details (
  user_id uuid not null,
  id uuid not null,
  place text not null check (char_length(place) <= 240),
  link text not null check (char_length(link) <= 2048),
  primary key (user_id,id),
  foreign key (user_id,id) references public.calendar_blocks(user_id,id) on delete cascade deferrable initially deferred
);
alter table public.life_calendar_details enable row level security;
revoke all on table public.life_calendar_details from public, anon, authenticated, service_role;
grant select on public.life_calendar_details to authenticated;
create policy life_calendar_details_owner on public.life_calendar_details for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create trigger lemma_log_change after insert or update or delete on public.life_calendar_details
  for each row execute function public.log_change();
insert into public.lemma_undo_tables(table_name) values ('life_calendar_details');

-- Journal projections retain the same read boundary as their Life records.
create policy life_journal_first_party_read on public.action_changes as restrictive for select to authenticated
  using (table_name not in ('life_row_actions','life_calendar_details')
    or (select lemma_life.first_party_owner()) is not null);

-- Life's new journal resources belong in first-party exports only.
create view lemma_export_private.resources_for_owner_export as
  select table_name,owner_column,redact_columns from lemma_export_private.resources
  where table_name not in ('life_row_actions','life_calendar_details')
    or (pg_catalog.current_setting('role',true) = 'authenticated'
      and (select lemma_life.first_party_owner()) is not null);

-- Keep the existing keyset and receipt-redaction contracts for all resources.
create or replace function lemma_export_private.keyset_page(p_owner uuid,p_table text,p_cursor text,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $page$
declare
  resource lemma_export_private.resources%rowtype;
  keys text;
  key_count integer;
  after_key jsonb;
  rows jsonb;
  next_key text;
begin
  if p_owner is null then raise exception 'Owner required'; end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Export page limit must be 1..100'; end if;
  if p_table is null then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('table_name',r.table_name)
      order by r.table_name),'[]'::jsonb),max(r.table_name) into rows,next_key
    from (select table_name from lemma_export_private.resources_for_owner_export
      where p_cursor is null or table_name>p_cursor order by table_name limit p_limit) r;
  else
    select * into resource from lemma_export_private.resources_for_owner_export where table_name=p_table;
    if not found then raise exception 'Resource not registered for owner export'; end if;
    if p_cursor is not null then
      after_key:=p_cursor::jsonb;
      if pg_catalog.jsonb_typeof(after_key) is distinct from 'array' then raise exception 'Malformed owner export cursor'; end if;
    end if;
    select pg_catalog.string_agg(pg_catalog.format('t.%I',a.attname),',' order by k.ord),count(*)::integer
      into keys,key_count
    from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid=i.indrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    cross join lateral pg_catalog.unnest(i.indkey) with ordinality k(attnum,ord)
    join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum
    where n.nspname='public' and c.relname=resource.table_name and i.indisprimary and k.ord<=i.indnkeyatts;
    if keys is null then raise exception 'Registered resource lacks a primary key'; end if;
    if not exists (select 1 from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid=a.attrelid join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=resource.table_name and a.attname=resource.owner_column and not a.attisdropped)
      then raise exception 'Registered resource lacks owner column'; end if;
    if after_key is not null and pg_catalog.jsonb_array_length(after_key)<>key_count then raise exception 'Export cursor arity mismatch'; end if;
    execute pg_catalog.format($query$
      with page as (
        select case when $5='command_receipts' and pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(t)->'result')='object'
          then pg_catalog.jsonb_set(pg_catalog.to_jsonb(t)-$4::text[],'{result}',
            (pg_catalog.to_jsonb(t)->'result')-array['_request','_request_sha256'])
          else pg_catalog.to_jsonb(t)-$4::text[] end payload,
          pg_catalog.jsonb_build_array(%1$s) keyset
        from public.%2$I t where t.%3$I=$1
          and ($2::jsonb is null or pg_catalog.jsonb_build_array(%1$s)>$2::jsonb)
        order by keyset limit $3
      )
      select coalesce(pg_catalog.jsonb_agg(payload order by keyset),'[]'::jsonb),
        (select keyset::text from page order by keyset desc limit 1) from page
      $query$,keys,resource.table_name,resource.owner_column)
      into rows,next_key using p_owner,after_key,p_limit,resource.redact_columns,resource.table_name;
  end if;
  return pg_catalog.jsonb_build_object('rows',rows,'nextCursor',next_key);
end
$page$;

-- A portable snapshot still reads all visible resources in one statement.
create or replace function lemma_export_private.snapshot_data(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $snapshot$
declare statement text; snapshot jsonb;
begin
  if p_owner is null then raise exception 'Owner required'; end if;
  select 'select jsonb_object_agg(name,rows) from ('||pg_catalog.string_agg(pg_catalog.format(
    'select %1$L::text name,(select coalesce(jsonb_agg(case
       when %1$L=''command_receipts'' and jsonb_typeof(to_jsonb(t)->''result'')=''object''
       then jsonb_set(to_jsonb(t)-%2$L::text[],''{result}'',(to_jsonb(t)->''result'')-array[''_request'',''_request_sha256''])
       else to_jsonb(t)-%2$L::text[] end),''[]''::jsonb) from public.%3$I t where t.%4$I=$1) rows',
    table_name,redact_columns,table_name,owner_column),' union all ' order by table_name)||') snapshot'
    into statement from lemma_export_private.resources_for_owner_export;
  execute statement into snapshot using p_owner;
  return snapshot;
end
$snapshot$;

-- Recheck first-party access when paging a cached export as well as when creating it.
create or replace function public.owner_export_page(p_snapshot uuid,p_table text default null,p_offset integer default 0,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path='' as $page$
declare snapshot jsonb; rows jsonb; total integer; page_end integer;
begin
  if auth.uid() is null or current_setting('role',true)<>'authenticated' then raise exception 'Authenticated owner required'; end if;
  if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid page'; end if;
  select data into snapshot from public.owner_export_snapshots
    where id=p_snapshot and user_id=auth.uid() and created_at>now()-interval '15 minutes';
  if not found then raise exception 'Export expired; start again'; end if;
  if lemma_life.first_party_owner() is null then
    snapshot:=snapshot-array['life_row_actions','life_calendar_details'];
  end if;
  if p_table is null then
    select coalesce(jsonb_agg(jsonb_build_object('table_name',key) order by key),'[]'::jsonb) into rows from jsonb_object_keys(snapshot) key;
  else
    if not(snapshot?p_table) then raise exception 'Resource not in snapshot'; end if;
    rows:=snapshot->p_table;
  end if;
  total:=jsonb_array_length(rows);
  page_end:=least(total::bigint,p_offset::bigint+p_limit)::integer;
  select coalesce(jsonb_agg(rows->slot order by slot),'[]'::jsonb) into rows
    from pg_catalog.generate_series(p_offset,page_end-1) slot;
  return jsonb_build_object('rows',rows,'nextCursor',case when page_end<total then page_end::text else null end);
end
$page$;

create function public.life_save_calendar(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  operation_id uuid;
  place text := p->>'place';
  link text := p->>'link';
  reply jsonb;
  block_id uuid := pg_catalog.gen_random_uuid();
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object'
    or (p - array['operationId','title','startsAt','endsAt','zone','place','link']) <> '{}'::jsonb
    or pg_catalog.pg_input_is_valid(p->>'operationId','uuid') is distinct from true
    or pg_catalog.jsonb_typeof(p->'title') is distinct from 'string'
    or coalesce(p->>'startsAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
    or coalesce(p->>'endsAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
    or pg_catalog.jsonb_typeof(p->'zone') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p->'place') is distinct from 'string' or char_length(place) > 240
    or pg_catalog.jsonb_typeof(p->'link') is distinct from 'string' or char_length(link) > 2048
    or (link <> '' and (link !~* '^https?://[^/@?#]+([/?#]|$)' or link ~ '[[:space:][:cntrl:]]' or strpos(link,chr(92)) > 0)) then
    raise exception 'Invalid Life calendar details' using errcode = '22023';
  end if;
  operation_id := (p->>'operationId')::uuid;
  reply := public.lemma_trusted_receipt_begin(owner_id,operation_id,'life_calendar_details',p);
  if reply is not null then return reply; end if;

  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_save_calendar',true);
  perform pg_catalog.set_config('lemma.summary','Added a Life item to Calendar',true);
  reply := public.study_command(pg_catalog.jsonb_build_object(
    'operationId',pg_catalog.gen_random_uuid(),'schemaVersion',1,'resource','calendar_blocks','operation','create',
    'expectedVersion',0,'target',pg_catalog.jsonb_build_object('id',block_id),
    'patch',pg_catalog.jsonb_build_object('kind','busy','title',p->>'title','starts_at',p->>'startsAt',
      'ends_at',p->>'endsAt','time_zone',p->>'zone')));
  if reply->>'status' is distinct from 'ok' or reply#>>'{changed,0,id}' is distinct from block_id::text then
    raise exception 'Calendar did not create the Life block' using errcode = 'P0001';
  end if;
  if place <> '' or link <> '' then
    insert into public.life_calendar_details(user_id,id,place,link) values(owner_id,block_id,place,link);
  end if;
  return public.lemma_trusted_receipt_finish(owner_id,operation_id,'life_calendar_details',p,
    pg_catalog.jsonb_build_object('status','applied','id',block_id,'version',1,'actionNo',reply->'actionNo'));
end
$$;
revoke all on function public.life_save_calendar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_save_calendar(jsonb) to authenticated;
-- Receipt and destination identify the exact decision that can be undone. The
-- original Life RPC still serves callers using the legacy proposal surface.
create table public.life_memory_proposal_actions (
  user_id uuid not null,
  operation_id uuid not null,
  proposal_id uuid not null,
  decision text not null check (decision in ('approved', 'rejected')),
  request_digest bytea not null,
  decided_at timestamptz not null,
  memory_id uuid,
  memory_updated_at timestamptz,
  undone_at timestamptz,
  primary key (user_id, operation_id),
  foreign key (user_id, proposal_id) references public.life_proposals(user_id, id) on delete cascade,
  check ((decision = 'approved') = (memory_id is not null and memory_updated_at is not null))
);
create index life_memory_proposal_actions_source on public.life_memory_proposal_actions(user_id, proposal_id);
alter table public.life_memory_proposal_actions enable row level security;
revoke all on table public.life_memory_proposal_actions from public, anon, authenticated, service_role;

create function public.life_apply_memory_proposal(p_id uuid, p_operation uuid, p_keep boolean,
  p_title text default null, p_body text default null, p_category uuid default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  decision text := case when p_keep then 'approved' else 'rejected' end;
  digest bytea := pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(p_keep, p_title, p_body, p_category)::text, 'UTF8'));
  proposal public.life_proposals;
  receipt public.life_memory_proposal_actions;
  saved_memory public.memories;
  decided timestamptz := pg_catalog.statement_timestamp();
begin
  if owner_id is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if p_operation is null or p_keep is null then
    raise exception 'Memory decision required' using errcode = '22023';
  end if;
  select * into proposal from public.life_proposals
    where (user_id, id, kind) = (owner_id, p_id, 'memory') for update;
  if not found then raise exception 'Memory proposal not found' using errcode = 'P0002'; end if;

  select * into receipt from public.life_memory_proposal_actions
    where (user_id, operation_id) = (owner_id, p_operation);
  if found then
    if receipt.proposal_id = p_id and receipt.request_digest = digest and receipt.undone_at is null
      and (receipt.decision, receipt.decided_at) = (proposal.status, proposal.decided_at) then
      return true;
    end if;
    raise exception 'Memory decision changed' using errcode = '40001';
  end if;
  if proposal.status <> 'pending' then
    raise exception 'Memory proposal already decided' using errcode = '40001';
  end if;

  if p_keep then
    insert into public.memories(user_id, title, body, category_id) values (owner_id,
      pg_catalog.btrim(coalesce(p_title, pg_catalog.left(proposal.title, 160))),
      pg_catalog.btrim(coalesce(p_body, case when pg_catalog.jsonb_typeof(proposal.payload->'body') = 'string'
        then nullif(pg_catalog.left(pg_catalog.btrim(proposal.payload->>'body'), 8000), '') end, proposal.title)),
      p_category) returning * into saved_memory;
    insert into lemma_life.memory_origins(user_id, memory_id, label) values (owner_id, saved_memory.id,
      case when proposal.payload->>'source' = 'From browsing' then 'From browsing' else 'Saved from a proposal' end);
  end if;
  update public.life_proposals set status = decision, decided_at = decided
    where (user_id, id) = (owner_id, p_id);
  insert into public.life_memory_proposal_actions(user_id, operation_id, proposal_id, decision, request_digest,
    decided_at, memory_id, memory_updated_at) values (owner_id, p_operation, p_id, decision, digest,
    decided, saved_memory.id, saved_memory.updated_at);
  return true;
end
$$;
revoke all on function public.life_apply_memory_proposal(uuid, uuid, boolean, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_apply_memory_proposal(uuid, uuid, boolean, text, text, uuid) to authenticated;

create function public.life_undo_memory_proposal(p_id uuid, p_operation uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  proposal public.life_proposals;
  receipt public.life_memory_proposal_actions;
begin
  if owner_id is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  select * into proposal from public.life_proposals
    where (user_id, id, kind) = (owner_id, p_id, 'memory') for update;
  if not found then raise exception 'Memory proposal not found' using errcode = 'P0002'; end if;

  select * into receipt from public.life_memory_proposal_actions
    where (user_id, operation_id, proposal_id) = (owner_id, p_operation, p_id);
  if not found then raise exception 'Memory decision not found' using errcode = 'P0002'; end if;
  if receipt.undone_at is not null then return true; end if;
  if proposal.status is distinct from receipt.decision or proposal.decided_at is distinct from receipt.decided_at then
    raise exception 'Memory decision changed' using errcode = '40001';
  end if;

  if receipt.memory_id is not null then
    delete from public.memories where (user_id, id, updated_at) = (owner_id, receipt.memory_id, receipt.memory_updated_at);
    if not found then raise exception 'Saved memory changed' using errcode = '40001'; end if;
  end if;
  update public.life_proposals set status = 'pending', decided_at = null
    where (user_id, id) = (owner_id, p_id);
  update public.life_memory_proposal_actions set undone_at = pg_catalog.statement_timestamp()
    where (user_id, operation_id) = (owner_id, p_operation);
  return true;
end
$$;
revoke all on function public.life_undo_memory_proposal(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_undo_memory_proposal(uuid, uuid) to authenticated;

-- Saved references use a collection-level revision because positions are slots,
-- not durable identifiers for individual rows.
alter table public.life_collections add column version integer not null default 1 check (version > 0);

-- Keep deleted text private during the Undo window. Ordinary command receipts
-- contain only the operation ID, and the inverse is erased upon use or expiry.
create table public.life_saved_change_undo (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  revision bigint generated always as identity,
  resource text not null check (resource in ('memory','collection')),
  item_id uuid not null,
  action text not null check (action in ('edit','delete','move','remove','add')),
  memory_version timestamptz,
  collection_version integer,
  inverse jsonb,
  expires_at timestamptz not null default (clock_timestamp() + interval '15 minutes'),
  undone_at timestamptz,
  primary key (user_id,operation_id),
  check ((undone_at is null) = (inverse is not null))
);
create index life_saved_change_item on public.life_saved_change_undo(user_id,resource,item_id,revision);
create index life_saved_change_expiry on public.life_saved_change_undo(expires_at);
alter table public.life_saved_change_undo enable row level security;
revoke all on table public.life_saved_change_undo from public, anon, authenticated, service_role;

create function lemma_life.purge_saved_change_undo()
returns void language sql set search_path = '' as $$
  delete from public.life_saved_change_undo where expires_at <= statement_timestamp()
$$;
revoke all on function lemma_life.purge_saved_change_undo() from public, anon, authenticated, service_role;

do $schedule_saved_life$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lemma-life-saved-change-expiry','* * * * *','select lemma_life.purge_saved_change_undo()');
  end if;
end
$schedule_saved_life$;

create function public.life_memory_change(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  op_id uuid;
  target_id uuid;
  action text := p->>'change';
  previous public.memories%rowtype;
  memory_source text;
  changed_at timestamptz;
  inverse jsonb;
  reply jsonb;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object'
    or (p - array['operationId','id','version','change','title','body','categoryId']) <> '{}'::jsonb
    or pg_catalog.pg_input_is_valid(p->>'operationId','uuid') is distinct from true
    or pg_catalog.pg_input_is_valid(p->>'id','uuid') is distinct from true
    or pg_catalog.pg_input_is_valid(p->>'version','timestamp with time zone') is distinct from true
    or action is null or action not in ('edit','delete')
    or (action = 'delete' and p ?| array['title','body','categoryId'])
    or (action = 'edit' and (pg_catalog.jsonb_typeof(p->'title') is distinct from 'string'
      or pg_catalog.jsonb_typeof(p->'body') is distinct from 'string'
      or not (p ? 'categoryId')
      or (p->'categoryId' <> 'null'::jsonb and pg_catalog.pg_input_is_valid(p->>'categoryId','uuid') is distinct from true))) then
    raise exception 'Invalid saved memory change' using errcode = '22023';
  end if;
  op_id := (p->>'operationId')::uuid;
  target_id := (p->>'id')::uuid;
  reply := public.lemma_trusted_receipt_begin(owner_id,op_id,'life_saved_memory',p);
  if reply is not null then return reply; end if;

  select m.* into previous from public.memories m
    where (m.user_id,m.id) = (owner_id,target_id) for update;
  if not found or previous.updated_at is distinct from (p->>'version')::timestamptz then
    raise exception 'Saved memory changed' using errcode = '40001';
  end if;
  select o.label into memory_source from lemma_life.memory_origins o
    where (o.user_id,o.memory_id) = (owner_id,target_id);
  -- Embeddings are derived from this text and the existing write triggers
  -- regenerate them when an inverse restores the saved wording.
  inverse := pg_catalog.jsonb_build_object('title',previous.title,'body',previous.body,
    'categoryId',previous.category_id,'createdAt',previous.created_at,'updatedAt',previous.updated_at,'source',memory_source);
  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_memory_change',true);
  perform pg_catalog.set_config('lemma.summary',case action when 'edit' then 'Edited a saved Life memory' else 'Deleted a saved Life memory' end,true);
  if action = 'edit' then
    update public.memories m set title = btrim(p->>'title'),
      body = case when p->>'body' = previous.body then previous.body else btrim(p->>'body') end,
      category_id = (p->>'categoryId')::uuid,updated_at = greatest(clock_timestamp(),previous.updated_at + interval '1 microsecond')
      where (m.user_id,m.id) = (owner_id,target_id) returning updated_at into changed_at;
  else
    delete from public.memories m where (m.user_id,m.id) = (owner_id,target_id);
  end if;
  insert into public.life_saved_change_undo(user_id,operation_id,resource,item_id,action,memory_version,inverse)
    values (owner_id,op_id,'memory',target_id,action,changed_at,inverse);
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'life_saved_memory',p,
    pg_catalog.jsonb_build_object('status','applied','operationId',op_id));
end
$$;
revoke all on function public.life_memory_change(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_memory_change(jsonb) to authenticated;

alter table public.life_collection_rows
  add column reference_id uuid not null default gen_random_uuid(),
  add column read_at timestamptz,
  add column prepared_at timestamptz;
create unique index life_collection_rows_reference on public.life_collection_rows(user_id,collection_id,reference_id);

create function public.life_collection_reference_status(p_collection uuid, p_reference uuid, p_status text, p_value boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null or pg_catalog.current_setting('role',true) is distinct from 'authenticated' then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if p_collection is null or p_reference is null or p_value is null or p_status is null
    or p_status not in ('read','prepared') then
    raise exception 'Invalid reference status' using errcode = '22023';
  end if;

  -- Reorder holds this same lock while replacing the position slots.
  perform 1 from public.life_collections c where (c.user_id,c.id) = (owner_id,p_collection) for update;
  if not found then raise exception 'Collection not found' using errcode = 'P0002'; end if;
  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_collection_reference_status',true);
  perform pg_catalog.set_config('lemma.summary','Updated Life reference status',true);
  update public.life_collection_rows r set
    read_at = case when p_status <> 'read' then r.read_at
      when p_value then coalesce(r.read_at,statement_timestamp()) else null end,
    prepared_at = case when p_status <> 'prepared' then r.prepared_at
      when p_value then coalesce(r.prepared_at,statement_timestamp()) else null end
    where (r.user_id,r.collection_id,r.reference_id) = (owner_id,p_collection,p_reference);
  if not found then raise exception 'Reference not found' using errcode = 'P0002'; end if;
  return true;
end
$$;
revoke all on function public.life_collection_reference_status(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.life_collection_reference_status(uuid, uuid, text, boolean) to authenticated;

-- Keep private reading progress out of the existing collection response.
create or replace function lemma_life.mcp_get(p_owner uuid,p_args jsonb,p_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  item jsonb;
  item_body text;
  item_id uuid;
  item_kind text := pg_catalog.split_part(p_args->>'handle',':',1);
  id_text text := pg_catalog.split_part(p_args->>'handle',':',2);
begin
  if not pg_catalog.pg_input_is_valid(id_text,'uuid') then return '{"code":"refused"}'::jsonb; end if;
  item_id := id_text::uuid;
  select to_jsonb(i) - 'id' - 'search_text' || pg_catalog.jsonb_build_object('handle',i.kind || ':' || i.id),i.search_text
    into item,item_body
    from lemma_life.mcp_items(p_owner,p_at) i where (i.id,i.kind) = (item_id,item_kind);
  if item is null then return '{"code":"refused"}'::jsonb; end if;
  if p_args->>'part' = 'body' then
    if item_kind = 'mail' then return '{"code":"needs_phone"}'::jsonb; end if;
    if item_kind in ('activity','page','memory','capture') and item_body is not null then
      item := item || pg_catalog.jsonb_build_object('body',item_body);
    elsif item_kind = 'collection' then
      item := item || pg_catalog.jsonb_build_object('rows',coalesce((
        select jsonb_agg(to_jsonb(r) - 'user_id' - 'collection_id' order by r.position)
        from (select user_id,collection_id,position,title,url,note,data,number_text from public.life_collection_rows
          where (user_id,collection_id) = (p_owner,item_id)
            and not lemma_life.mcp_sensitive_text(concat_ws(' ',title,url,note,data::text,number_text::text))
          order by position limit 20) r),'[]'::jsonb));
    end if;
  end if;
  return pg_catalog.jsonb_build_object('value',pg_catalog.jsonb_build_object('item',item,'untrusted',true));
end
$$;

-- The caller holds the owner collection lock. Rotate only the existing slots
-- in the chosen span and preserve each typed JSON cell in PostgreSQL.
create function lemma_life.move_collection_row(p_owner uuid, p_collection uuid, p_from integer, p_to integer)
returns void language plpgsql set search_path = '' as $$
declare
  moved jsonb;
begin
  if p_from = p_to or (select count(*) from public.life_collection_rows r
    where (r.user_id,r.collection_id) = (p_owner,p_collection) and r.position in (p_from,p_to)) <> 2 then
    raise exception 'Collection position changed' using errcode = '40001';
  end if;
  with removed as (
    delete from public.life_collection_rows r where (r.user_id,r.collection_id) = (p_owner,p_collection)
      and r.position between least(p_from,p_to) and greatest(p_from,p_to)
      returning r.position,r.title,r.url,r.note,r.data,r.reference_id,r.read_at,r.prepared_at
  ) select pg_catalog.jsonb_agg(removed) into moved from removed;
  insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data,reference_id,read_at,prepared_at)
    select p_owner,p_collection,
      case when r.position = p_from then p_to
        when p_from < p_to then lag(r.position) over (order by r.position)
        else lead(r.position) over (order by r.position) end,
      r.title,r.url,r.note,r.data,r.reference_id,r.read_at,r.prepared_at
    from pg_catalog.jsonb_to_recordset(moved) r(position integer,title text,url text,note text,data jsonb,
      reference_id uuid,read_at timestamptz,prepared_at timestamptz);
end
$$;
revoke all on function lemma_life.move_collection_row(uuid, uuid, integer, integer) from public, anon, authenticated, service_role;

create function public.life_collection_change(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  op_id uuid;
  target_id uuid;
  action text := p->>'change';
  affected integer;
  destination integer;
  saved_version integer;
  inverse jsonb;
  source_title text;
  source_url text;
  source_note text;
  declared_columns jsonb;
  cells jsonb;
  reply jsonb;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object'
    or (p - array['operationId','id','version','change','position','toPosition','sourceId']) <> '{}'::jsonb
    or pg_catalog.pg_input_is_valid(p->>'operationId','uuid') is distinct from true
    or pg_catalog.pg_input_is_valid(p->>'id','uuid') is distinct from true
    or pg_catalog.jsonb_typeof(p->'version') is distinct from 'number'
    or pg_catalog.pg_input_is_valid(p->>'version','integer') is distinct from true
    or action is null or action not in ('remove','move','add')
    or (action <> 'add' and (pg_catalog.jsonb_typeof(p->'position') is distinct from 'number'
      or pg_catalog.pg_input_is_valid(p->>'position','integer') is distinct from true or p ? 'sourceId'))
    or (action = 'add' and (pg_catalog.pg_input_is_valid(p->>'sourceId','uuid') is distinct from true
      or p ?| array['position','toPosition']))
    or (action = 'remove' and p ? 'toPosition')
    or (action = 'move' and (pg_catalog.jsonb_typeof(p->'toPosition') is distinct from 'number'
      or pg_catalog.pg_input_is_valid(p->>'toPosition','integer') is distinct from true)) then
    raise exception 'Invalid collection change' using errcode = '22023';
  end if;
  op_id := (p->>'operationId')::uuid;
  target_id := (p->>'id')::uuid;
  affected := (p->>'position')::integer;
  destination := (p->>'toPosition')::integer;
  reply := public.lemma_trusted_receipt_begin(owner_id,op_id,'life_saved_collection',p);
  if reply is not null then return reply; end if;

  select c.version,c.columns into saved_version,declared_columns from public.life_collections c
    where (c.user_id,c.id) = (owner_id,target_id) for update;
  if not found or saved_version is distinct from (p->>'version')::integer then
    raise exception 'Collection changed' using errcode = '40001';
  end if;
  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_collection_change',true);
  perform pg_catalog.set_config('lemma.summary',case action when 'move' then 'Reordered Life references' when 'add' then 'Added a Life reference' else 'Removed a Life reference' end,true);
  if action = 'add' then
    select a.title,am.external_url,left(a.summary,1000) into source_title,source_url,source_note
      from public.life_activity_items a
      join lemma_life.sync_activity_metadata am on (am.user_id,am.activity_id) = (a.user_id,a.id)
      left join public.life_row_actions r on (r.user_id,r.target_kind,r.target_id) = (a.user_id,'activity',a.id)
      where (a.user_id,a.id) = (owner_id,(p->>'sourceId')::uuid) and a.kind = 'web'
        and a.expires_at > statement_timestamp()
        and (not a.dismissed or exists(select 1 from public.life_rotation_holds h
          join public.life_sources s on (s.user_id,s.id) = (a.user_id,a.source_id)
          where (h.user_id,h.activity_id) = (a.user_id,a.id) and s.enabled))
        and (r.action is null or (r.action = 'snooze' and r.snoozed_until <= statement_timestamp()));
    if not found or source_url is null or source_url !~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' then
      raise exception 'Web result is no longer available' using errcode = 'P0002';
    end if;
    select coalesce(max(r.position),0) + 1 into affected from public.life_collection_rows r
      where (r.user_id,r.collection_id) = (owner_id,target_id);
    if affected > 500 then
      select min(slot) into affected from generate_series(1,500) slot where not exists(
        select 1 from public.life_collection_rows r where (r.user_id,r.collection_id,r.position) = (owner_id,target_id,slot));
    end if;
    if affected is null then raise exception 'Collection already has 500 references' using errcode = '22023'; end if;
    select coalesce(jsonb_object_agg(coalesce(c->>'key',c->>'name'),case
      when c->>'type' = 'url' then to_jsonb(source_url)
      when c->>'type' in ('text','string') and lower(coalesce(c->>'key',c->>'name')) = 'title' then to_jsonb(source_title)
      when c->>'type' in ('text','string') and lower(coalesce(c->>'key',c->>'name')) = 'note' then to_jsonb(coalesce(source_note,''))
      else 'null'::jsonb end),'{}'::jsonb) into cells from jsonb_array_elements(declared_columns) c;
    insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data)
      values(owner_id,target_id,affected,source_title,source_url,coalesce(source_note,''),cells);
    inverse := jsonb_build_object('position',affected);
  elsif action = 'move' then
    perform lemma_life.move_collection_row(owner_id,target_id,affected,destination);
    inverse := pg_catalog.jsonb_build_object('position',destination,'toPosition',affected);
  else
    delete from public.life_collection_rows r where (r.user_id,r.collection_id,r.position) = (owner_id,target_id,affected)
      returning pg_catalog.jsonb_build_object('position',r.position,'title',r.title,'url',r.url,'note',r.note,'data',r.data,
        'referenceId',r.reference_id,'readAt',r.read_at,'preparedAt',r.prepared_at) into inverse;
    if not found then raise exception 'Collection reference changed' using errcode = '40001'; end if;
  end if;
  update public.life_collections c set version = saved_version + 1 where (c.user_id,c.id) = (owner_id,target_id);
  insert into public.life_saved_change_undo(user_id,operation_id,resource,item_id,action,collection_version,inverse)
    values (owner_id,op_id,'collection',target_id,action,saved_version + 1,inverse);
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'life_saved_collection',p,
    pg_catalog.jsonb_build_object('status','applied','operationId',op_id));
end
$$;
revoke all on function public.life_collection_change(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_collection_change(jsonb) to authenticated;

create function public.life_undo_saved_change(p_operation_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  saved public.life_saved_change_undo%rowtype;
  prior jsonb;
  collection_version integer;
begin
  if owner_id is null then raise exception 'First-party Life owner required' using errcode = '42501'; end if;
  select s.* into saved from public.life_saved_change_undo s
    where (s.user_id,s.operation_id) = (owner_id,p_operation_id) and s.expires_at > clock_timestamp() for update;
  if not found then raise exception 'Saved Life change not found' using errcode = 'P0002'; end if;
  if saved.undone_at is not null then return true; end if;
  prior := saved.inverse;

  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_undo_saved_change',true);
  perform pg_catalog.set_config('lemma.summary','Undid a saved Life change',true);
  if saved.resource = 'memory' then
    if saved.action = 'edit' then
      update public.memories m set title = prior->>'title',body = prior->>'body',
        category_id = (prior->>'categoryId')::uuid,updated_at = (prior->>'updatedAt')::timestamptz
        where (m.user_id,m.id,m.updated_at) = (owner_id,saved.item_id,saved.memory_version);
      if not found then raise exception 'Saved memory changed' using errcode = '40001'; end if;
    else
      if exists (select 1 from public.life_saved_change_undo s
        where (s.user_id,s.resource,s.item_id) = (owner_id,'memory',saved.item_id)
          and s.revision > saved.revision and s.undone_at is null) then
        raise exception 'Saved memory changed' using errcode = '40001';
      end if;
      insert into public.memories(user_id,id,title,body,category_id,created_at,updated_at)
        values(owner_id,saved.item_id,prior->>'title',prior->>'body',(prior->>'categoryId')::uuid,
          (prior->>'createdAt')::timestamptz,(prior->>'updatedAt')::timestamptz)
        on conflict (user_id,id) do nothing;
      if not found then raise exception 'Saved memory changed' using errcode = '40001'; end if;
      if prior->>'source' is not null then
        insert into lemma_life.memory_origins(user_id,memory_id,label) values(owner_id,saved.item_id,prior->>'source');
      end if;
    end if;
  else
    select c.version into collection_version from public.life_collections c
      where (c.user_id,c.id) = (owner_id,saved.item_id) for update;
    if not found or collection_version is distinct from saved.collection_version then
      raise exception 'Collection changed' using errcode = '40001';
    end if;
    if saved.action = 'add' then
      delete from public.life_collection_rows r
        where (r.user_id,r.collection_id,r.position) = (owner_id,saved.item_id,(prior->>'position')::integer);
      if not found then raise exception 'Collection reference changed' using errcode = '40001'; end if;
    elsif saved.action = 'move' then
      perform lemma_life.move_collection_row(owner_id,saved.item_id,(prior->>'position')::integer,(prior->>'toPosition')::integer);
    else
      insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data,reference_id,read_at,prepared_at)
        values(owner_id,saved.item_id,(prior->>'position')::integer,prior->>'title',prior->>'url',prior->>'note',prior->'data',
          coalesce((prior->>'referenceId')::uuid,gen_random_uuid()),(prior->>'readAt')::timestamptz,(prior->>'preparedAt')::timestamptz);
    end if;
    update public.life_collections c set version = collection_version + 1 where (c.user_id,c.id) = (owner_id,saved.item_id);
  end if;
  update public.life_saved_change_undo s set undone_at = clock_timestamp(),inverse = null
    where (s.user_id,s.operation_id) = (owner_id,p_operation_id);
  return true;
end
$$;
revoke all on function public.life_undo_saved_change(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_undo_saved_change(uuid) to authenticated;

-- Selections follow the indexed resource's lifecycle and carry no provider data.
create table public.life_today_delivery_pins (
  user_id uuid not null references auth.users(id) on delete cascade,
  target_kind text not null check (target_kind in ('activity','mail')),
  target_id uuid not null,
  activity_id uuid generated always as (case when target_kind = 'activity' then target_id end) stored,
  message_id uuid generated always as (case when target_kind = 'mail' then target_id end) stored,
  followed_at timestamptz not null default statement_timestamp(),
  primary key (user_id,target_kind,target_id),
  foreign key (user_id,activity_id) references public.life_activity_items(user_id,id) on delete cascade,
  foreign key (user_id,message_id) references public.life_mail_messages(user_id,id) on delete cascade
);
alter table public.life_today_delivery_pins enable row level security;
revoke all on table public.life_today_delivery_pins from public,anon,authenticated,service_role;

-- Accept explicit completion in the stored index, not promised delivery dates.
create function lemma_life.delivery_complete(p_title text,p_summary text)
returns boolean language sql immutable set search_path = '' as $$
  select exists(select 1 from (values(p_title),(p_summary)) as lines(content)
    cross join lateral pg_catalog.regexp_split_to_table(lines.content,'(?<=[.!?·])[[:space:]]+') as sentence(content)
    where sentence.content ~* '\mdelivered(?:[.!·,:]|[[:space:]]*$|[[:space:]]+(?:to|at|on|today|yesterday|and)\M)'
      and sentence.content !~* '\m(?:will|would|should|could|can|cannot|may|might|must|not|never|if|when|until|once|before|after|expected|estimated|scheduled|due|unable|failed|being|to[[:space:]]+be)\M.*\mdelivered\M'
      and sentence.content !~ '\?[[:space:]]*$')
$$;
revoke all on function lemma_life.delivery_complete(text,text) from public,anon,authenticated,service_role;

-- Gmail keys identify messages. Compare an intact, explicitly labelled
-- tracking reference when the later message has a different key.
create function lemma_life.delivery_tracking_reference(p_subject text,p_snippet text)
returns text language sql immutable set search_path = '' as $$
  with references_found as (
    select pg_catalog.lower(match.parts[1] collate pg_catalog."C") as reference
    from (values (p_subject,240),(p_snippet,200)) as field(value,max_length)
    cross join lateral pg_catalog.regexp_matches(field.value,
      '\mtracking(?:[[:blank:]]+(?:number|no\.?|id|code|reference|ref\.?))?'
        || '(?:[[:blank:]]*[:=#][[:blank:]]*|[[:blank:]]+is[[:blank:]]+|[[:blank:]]+)'
        || '([a-z0-9][a-z0-9-]{3,38}[a-z0-9])(?![.:]?[[:space:]]*\[)($|[[:space:],;!?()]|[.:](?![a-z0-9]))',
      'gi') as match(parts)
    where match.parts[1] ~ '[0-9]'
      and (match.parts[1] ~ '[a-zA-Z]' or match.parts[1] ~ '^[0-9]{6,}$')
      -- At the field limit an explicit delimiter proves the token survived.
      and (match.parts[2] <> '' or char_length(field.value) < field.max_length)
  )
  select case when min(reference) = max(reference) then min(reference) end from references_found
$$;
revoke all on function lemma_life.delivery_tracking_reference(text,text) from public,anon,authenticated,service_role;

-- Explicit owner predicates also fence calls from definer functions. The
-- pending Snooze/Done state applies to the selected row, as it does in Life.
create function lemma_life.today_delivery_candidate(p_owner uuid,p_kind text,p_id uuid)
returns table(id uuid,title text,occurred_at timestamptz)
language sql stable set search_path = '' as $$
  select item.id,item.title,item.occurred_at
  from (
    select a.id,a.title,a.occurred_at
    from public.life_activity_items a
    where p_kind = 'activity' and (a.user_id,a.id) = (p_owner,p_id)
      and a.kind in ('delivery','order') and not a.dismissed and a.expires_at > statement_timestamp()
      and not lemma_life.delivery_complete(a.title,a.summary)
    union all
    select coalesce(a.id,m.id),m.subject,m.received_at
    from public.life_mail_messages m
    left join public.life_activity_items a on (a.user_id,a.dedupe_key) = (m.user_id,m.dedupe_key)
      and a.expires_at > statement_timestamp()
    where p_kind = 'mail' and (m.user_id,m.id) = (p_owner,p_id) and m.expires_at > statement_timestamp()
      and lemma_life.classify_triage_mail(a.kind,m.subject,m.snippet) in ('delivery','order')
      and not lemma_life.delivery_complete(m.subject,m.snippet)
      and not lemma_life.delivery_complete(a.title,a.summary)
      and not exists (
        select 1 from public.life_mail_messages confirmation
        where (confirmation.user_id,confirmation.source_id) = (m.user_id,m.source_id)
          and m.message_key like 'gmail:%' and confirmation.message_key like 'gmail:%'
          and confirmation.received_at > m.received_at
          and confirmation.expires_at > statement_timestamp()
          and lemma_life.delivery_tracking_reference(confirmation.subject,confirmation.snippet)
            = lemma_life.delivery_tracking_reference(m.subject,m.snippet)
          and lemma_life.delivery_complete(confirmation.subject,confirmation.snippet)
      )
  ) item
  where not exists (select 1 from public.life_row_actions r
    where (r.user_id,r.target_kind,r.target_id) = (p_owner,p_kind,p_id)
      and (r.action in ('done','dismiss') or r.snoozed_until > statement_timestamp()))
$$;
revoke all on function lemma_life.today_delivery_candidate(uuid,text,uuid) from public,anon,authenticated,service_role;

create function public.life_today_delivery_pin(p_kind text,p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with owner_scope as (select lemma_life.first_party_owner() as id
    where pg_catalog.current_setting('role',true) = 'authenticated')
  select exists(select 1 from public.life_today_delivery_pins p
    where (p.user_id,p.target_kind,p.target_id) = (o.id,p_kind,p_id))
  from owner_scope o
  where exists(select 1 from lemma_life.today_delivery_candidate(o.id,p_kind,p_id))
$$;
revoke all on function public.life_today_delivery_pin(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_today_delivery_pin(text,uuid) to authenticated;

create function public.life_set_today_delivery_pin(p_kind text,p_id uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
begin
  if owner_id is null or pg_catalog.current_setting('role',true) is distinct from 'authenticated' then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('activity','mail') or p_id is null or p_enabled is null then
    raise exception 'Invalid Today delivery selection' using errcode = '22023';
  end if;
  if p_enabled then
    if not exists(select 1 from lemma_life.today_delivery_candidate(owner_id,p_kind,p_id)) then
      raise exception 'Delivery is no longer available' using errcode = '22023';
    end if;
    insert into public.life_today_delivery_pins(user_id,target_kind,target_id) values(owner_id,p_kind,p_id)
      on conflict(user_id,target_kind,target_id) do nothing;
  else
    delete from public.life_today_delivery_pins where (user_id,target_kind,target_id) = (owner_id,p_kind,p_id);
  end if;
  return p_enabled;
end
$$;
revoke all on function public.life_set_today_delivery_pin(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_set_today_delivery_pin(text,uuid,boolean) to authenticated;

-- Supply the most recent active selection separately from the legacy rows.
create or replace function lemma_life.home_card()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  owner_zone text;
  today date;
  rows jsonb;
  followed_delivery jsonb;
begin
  if owner_id is null then return null; end if;
  owner_zone := coalesce((select time_zone from public.settings where user_id = owner_id), 'UTC');
  today := (statement_timestamp() at time zone owner_zone)::date;
  if pg_catalog.current_setting('role',true) = 'authenticated' then
    select jsonb_build_object('id',item.id,'kind','delivery','title',item.title,'detail','Following delivery',
      'at',item.occurred_at,'minutes',null,'schedule_precision',null,'schedule_date',null,'measured_on',null)
      into followed_delivery
      from public.life_today_delivery_pins p
      cross join lateral lemma_life.today_delivery_candidate(owner_id,p.target_kind,p.target_id) item
      where p.user_id = owner_id
      order by p.followed_at desc,p.target_kind,p.target_id limit 1;
  end if;
  with candidates as (
    (select 1 as priority,'delivery' as kind,a.id,a.title,a.summary,a.occurred_at,null::integer as minutes,null::text as precision,null::date as schedule_date,null::date as measured_on
      from public.life_activity_items a where a.user_id = owner_id and not a.dismissed
        and a.kind in ('delivery','order') and a.expires_at > statement_timestamp()
        and a.occurred_at between statement_timestamp() - interval '7 days' and statement_timestamp() + interval '7 days'
      order by a.occurred_at desc,a.id limit 1)
    union all
    (select 2,a.kind,a.id,a.title,a.summary,a.occurred_at,null::integer,meta.schedule_precision,meta.schedule_date,null::date
      from public.life_activity_items a left join lemma_life.sync_activity_metadata meta
        on (meta.user_id,meta.activity_id)=(a.user_id,a.id)
      where a.user_id = owner_id and not a.dismissed
        and a.kind in ('seminar','deadline') and meta.schedule_precision is distinct from 'unknown'
        and a.expires_at > statement_timestamp()
        and case when meta.schedule_date is not null then meta.schedule_date between today and today + 7
          else a.occurred_at >= case when meta.schedule_precision = 'date'
            then today::timestamp at time zone owner_zone else statement_timestamp() end
          and a.occurred_at <= statement_timestamp() + interval '7 days' end
      order by case when meta.schedule_date is not null then
        (meta.schedule_date + case when a.kind = 'deadline' then time '23:59' else time '09:00' end) at time zone owner_zone
        else a.occurred_at end,a.id limit 1)
    union all
    (select 3,'mail',a.id,a.title,''::text,a.occurred_at,null::integer,null::text,null::date,null::date
      from public.life_activity_items a where a.user_id = owner_id and not a.dismissed
        and a.kind = 'mail' and a.expires_at > statement_timestamp()
        and not exists (select from public.life_mail_messages m join lemma_life.sync_mail_metadata meta
          on (meta.user_id,meta.message_id)=(m.user_id,m.id)
          where (m.user_id,m.dedupe_key)=(a.user_id,a.dedupe_key) and not meta.important)
        and a.occurred_at between statement_timestamp() - interval '7 days' and statement_timestamp()
      order by a.occurred_at desc,a.id limit 1)
    union all
    (select 4,'sleep',null::uuid,case when h.day = today - 1 then 'Last night’s sleep' else 'Sleep' end,
      '',null::timestamptz,h.sleep_minutes,null::text,null::date,h.day
      from public.life_health_daily h where h.user_id = owner_id and h.day between today - 7 and today - 1
        and h.sleep_minutes is not null order by h.day desc limit 1)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',coalesce(id::text,'sleep'),'kind',kind,'title',title,
    'detail',summary,'at',occurred_at,'minutes',minutes,'schedule_precision',precision,'schedule_date',schedule_date,
    'measured_on',measured_on) order by priority),'[]'::jsonb)
    into rows from candidates;
  if followed_delivery is not null then
    return jsonb_build_object('rows',rows,'followed_delivery',followed_delivery);
  end if;
  return jsonb_build_object('rows',rows);
end
$$;
