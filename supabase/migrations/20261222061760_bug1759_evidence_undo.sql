-- BUG1759 round 1: restore parents before replaying exact journalled link
-- inverses. A caller-set GUC or trigger depth alone is not proof of Undo.
create function public.bug1759_link_delta(p_table text,p_before jsonb,p_after jsonb)
returns table(parent_table text,parent_id jsonb,parent_op text)
language plpgsql immutable security invoker set search_path='' as $delta$
declare
 links text[]; k text; a jsonb; b jsonb;
 bookkeeping text[]:=array['version','updated_at','updated_source'];
begin
 if p_table='evidence' then
  links:=array['session_id','session_event_id','checkpoint_id','concept_id','item_id'];
 elsif p_table='attempts' then
  -- Atlas event identity is historical and has no session_events FK.
  links:=array['session_id','checkpoint_id','item_id'];
 else
  return;
 end if;
 -- Owner, identity, content and void/supersede markers must all match.
 if p_before is null or p_after is null or
    (p_before-bookkeeping-links) is distinct from (p_after-bookkeeping-links) then
  return;
 end if;
 -- Reject reparenting and missing keys rather than treating them as null.
 foreach k in array links loop
  a:=p_before->k; b:=p_after->k;
  if a is distinct from b and (a is null or b is null or (a='null'::jsonb)=(b='null'::jsonb)) then
   return;
  end if;
 end loop;
 foreach k in array links loop
  a:=p_before->k; b:=p_after->k;
  if a is distinct from b then
   parent_table:=case k when 'session_id' then 'sessions'
    when 'session_event_id' then 'session_events' when 'checkpoint_id' then 'checkpoints'
    when 'concept_id' then 'concepts' when 'item_id' then 'items' end;
   parent_id:=case when b='null'::jsonb then a else b end;
   parent_op:=case when b='null'::jsonb then 'delete' else 'insert' end;
   return next;
  end if;
 end loop;
end
$delta$;
revoke all on function public.bug1759_link_delta(text,jsonb,jsonb) from public,anon,authenticated,service_role;

-- Only undo_action inserts the early inverse action into the protected
-- journal. Require the current transaction, exact owner/row and both full
-- snapshots in inverse order (apart from version bookkeeping), plus the
-- corresponding parent operation for every changed link. Redo is Undo of Undo.
create function public.bug1759_journal_link_inverse(p_table text,p_before jsonb,p_after jsonb)
returns boolean language sql stable security invoker set search_path='' as $proof$
 select exists(
  select 1
  from public.actions inverse_action
  join public.actions original on original.no=inverse_action.undoes and original.user_id=inverse_action.user_id
  join public.action_changes j on j.action_no=original.no
  where inverse_action.txid=pg_catalog.txid_current()
    and inverse_action.tool='undo' and inverse_action.undone_by is null
    and original.undone_by is null
    and inverse_action.user_id::text=p_before->>'user_id'
    and j.table_name=p_table and j.op='update'
    and j.row_pk=pg_catalog.jsonb_build_object('id',p_before->'id')
    and (j.new-array['version','updated_at','updated_source'])=(p_before-array['version','updated_at','updated_source'])
    and (j.old-array['version','updated_at','updated_source'])=(p_after-array['version','updated_at','updated_source'])
    and exists(select 1 from public.bug1759_link_delta(j.table_name,j.old,j.new))
    and not exists(
      select 1 from public.bug1759_link_delta(j.table_name,j.old,j.new) d
      where not exists(
        select 1 from public.action_changes parent
        where parent.action_no=original.no and parent.table_name=d.parent_table
          and parent.op=d.parent_op and parent.row_pk->'id'=d.parent_id
          and (case d.parent_op when 'delete' then parent.old else parent.new end)->>'user_id'=original.user_id::text
      )
    )
 )
$proof$;
revoke all on function public.bug1759_journal_link_inverse(text,jsonb,jsonb) from public,anon,authenticated,service_role;

-- BUG1759: FK ON DELETE SET NULL is referential cleanup, not an edit of learning evidence.
-- Keep the same signature, invoker security, empty search_path and existing EXECUTE ACL.
create or replace function public.evidence_append_only() returns trigger
language plpgsql security invoker set search_path='' as $only$
declare
  old_fact jsonb := pg_catalog.to_jsonb(old)-array['voided_at','superseded_by','version','updated_at','updated_source'];
  new_fact jsonb := pg_catalog.to_jsonb(new)-array['voided_at','superseded_by','version','updated_at','updated_source'];
begin
  if new_fact is not distinct from old_fact then
    return new;
  end if;

  -- Only the privileged Undo executor can read the private proof helper.
  if current_user not in ('anon','authenticated','service_role') then
    if public.bug1759_journal_link_inverse(TG_TABLE_NAME,pg_catalog.to_jsonb(old),pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;

  -- A referential action invokes the child UPDATE trigger from the parent
  -- DELETE trigger. Depth is necessary, but not sufficient: allow only a
  -- non-null -> null link whose exact referenced parent has disappeared.
  -- All remaining fields must still compare equal. No caller-set marker,
  -- broad nested-trigger bypass, or change to the foreign keys is needed.
  if pg_catalog.pg_trigger_depth()>1 then
    if old.session_id is not null and new.session_id is null
      and not exists(select 1 from public.sessions s
                     where s.user_id=old.user_id and s.id=old.session_id) then
      old_fact:=old_fact-'session_id';
      new_fact:=new_fact-'session_id';
    end if;
    if old.session_event_id is not null and new.session_event_id is null
      and not exists(select 1 from public.session_events e where e.id=old.session_event_id) then
      old_fact:=old_fact-'session_event_id';
      new_fact:=new_fact-'session_event_id';
    end if;
    if old.checkpoint_id is not null and new.checkpoint_id is null
      and not exists(select 1 from public.checkpoints c
                     where c.user_id=old.user_id and c.id=old.checkpoint_id) then
      old_fact:=old_fact-'checkpoint_id';
      new_fact:=new_fact-'checkpoint_id';
    end if;
    if old.concept_id is not null and new.concept_id is null
      and not exists(select 1 from public.concepts c
                     where c.user_id=old.user_id and c.id=old.concept_id) then
      old_fact:=old_fact-'concept_id';
      new_fact:=new_fact-'concept_id';
    end if;
    if old.item_id is not null and new.item_id is null
      and not exists(select 1 from public.items i
                     where i.user_id=old.user_id and i.id=old.item_id) then
      old_fact:=old_fact-'item_id';
      new_fact:=new_fact-'item_id';
    end if;
    if new_fact is not distinct from old_fact then
      return new;
    end if;
  end if;

  raise exception 'Evidence is append-only; void or supersede it instead';
end
$only$;


-- Preserve the existing Atlas guard signature, invoker security and ACL.
-- A genuine FK action can only detach a link to its deleted parent.
create or replace function public.atlas_attempt_append_only() returns trigger
language plpgsql security invoker set search_path='' as $attempt$
declare
 old_fact jsonb:=pg_catalog.to_jsonb(old)-array['voided_at','superseded_by','version','updated_at','updated_source'];
 new_fact jsonb:=pg_catalog.to_jsonb(new)-array['voided_at','superseded_by','version','updated_at','updated_source'];
begin
 if new_fact is not distinct from old_fact then return new;end if;
 if current_user not in ('anon','authenticated','service_role') then
  if public.bug1759_journal_link_inverse(TG_TABLE_NAME,pg_catalog.to_jsonb(old),pg_catalog.to_jsonb(new)) then return new;end if;
 end if;
 if pg_catalog.pg_trigger_depth()>1 then
  if old.session_id is not null and new.session_id is null
    and not exists(select 1 from public.sessions s where s.user_id=old.user_id and s.id=old.session_id) then
   old_fact:=old_fact-'session_id';new_fact:=new_fact-'session_id';
  end if;
  if old.checkpoint_id is not null and new.checkpoint_id is null
    and not exists(select 1 from public.checkpoints c where c.user_id=old.user_id and c.id=old.checkpoint_id) then
   old_fact:=old_fact-'checkpoint_id';new_fact:=new_fact-'checkpoint_id';
  end if;
  if old.item_id is not null and new.item_id is null
    and not exists(select 1 from public.items i where i.user_id=old.user_id and i.id=old.item_id) then
   old_fact:=old_fact-'item_id';new_fact:=new_fact-'item_id';
  end if;
  if new_fact is not distinct from old_fact then return new;end if;
 end if;
 raise exception 'Attempts are append-only; void or supersede';
end
$attempt$;

-- Preserve N299 purge and N246 exam exceptions; add only the exact link inverse.
create or replace function public.atlas_freeze_evidence() returns trigger
language plpgsql security invoker set search_path='' as $freeze$
declare undoing boolean:=pg_catalog.current_setting('lemma.tool',true)='undo'
 and current_user not in ('anon','authenticated','service_role');
begin
 if pg_catalog.pg_trigger_depth()>1 then
  if TG_OP='DELETE' then return old; end if;
  return new;
 end if;
 if TG_OP='DELETE' and pg_catalog.current_setting('role',true)='service_role' then
  if public.lemma_evidence_purge_active(old.user_id) then return old; end if;
 end if;
 -- N299: only lemma_purge_project_rows sets this marker, in its own backend and transaction.
 if TG_OP='DELETE' and public.lemma_project_purge_active(old.user_id) then return old; end if;
 if exists(select 1 from public.settings where user_id=coalesce(new.user_id,old.user_id) and atlas_migrated_at is not null) then
  -- Exact journalled link inverses are not new observations.
  if TG_OP='UPDATE' and current_user not in ('anon','authenticated','service_role') then
   if public.bug1759_journal_link_inverse(TG_TABLE_NAME,pg_catalog.to_jsonb(old),pg_catalog.to_jsonb(new)) then return new;end if;
  end if;
  if TG_OP='DELETE' and undoing and old.ctx->>'mode'='exam' then return old; end if;
  if TG_OP='INSERT' and (pg_catalog.current_setting('role',true)='service_role' or undoing) and new.ctx->>'mode'='exam'
    and new.origin='tutor' and exists(select 1 from public.session_events e join public.sessions s on s.id=e.session_id
       where e.id=new.session_event_id and e.user_id=new.user_id and s.user_id=new.user_id
         and s.project_id=new.project_id and e.session_id=new.session_id)
    and (undoing or public.lemma_exam_event_context(new.user_id,new.project_id,jsonb_strip_nulls(jsonb_build_object(
      'sitting',new.ctx->>'sittingId','row',new.ctx->>'rowKey','delivery_ref',new.ctx->>'deliveryRef')))=
      (select jsonb_object_agg(key,value) from jsonb_each(new.ctx) where key in ('mode','sittingId','rowKey','deliveryRef'))) then
   return new;
  end if;
  raise exception 'Evidence is frozen after Atlas cutover';
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end
$freeze$;

-- Retain N239's authorization, locks, completion guards, ACL and receipt.
create or replace function public.undo_action(p_user uuid, p_no bigint, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 original public.actions%rowtype; c record; later text; inverse_no bigint;
 cols text; assignments text; extra text; changed integer; t text;
begin
 if p_user is null or (coalesce(current_setting('role',true),'') <> 'service_role'
     and auth.uid() is distinct from p_user) then
  raise exception 'Not authorized';
 end if;
 if exists(select 1 from public.actions where txid=txid_current()) then raise exception 'Undo must run in its own transaction'; end if;
 -- Block concurrent writers before checking conflicts and applying inverses.
 for t in select u.table_name from public.lemma_undo_tables u order by u.table_name loop
  execute format('lock table public.%I in share row exclusive mode',t);
 end loop;
 select * into original from public.actions where no=p_no and user_id=p_user for update;
 if not found then raise exception 'A% is not yours',p_no; end if;
 if original.undone_by is not null then raise exception 'A% is already undone (by A%)',p_no,original.undone_by; end if;
 select string_agg('A'||a.no, ', ' order by a.no desc) into later
 from public.actions a where a.user_id=p_user and a.no>p_no and a.undone_by is null
  and exists (select 1 from public.action_changes x join public.action_changes y
   on x.table_name=y.table_name and x.row_pk=y.row_pk
   where x.action_no=p_no and y.action_no=a.no);
 if later is not null then raise exception 'Undo % first',later; end if;
 perform set_config('lemma.source',case when current_setting('role',true)='service_role'
  then coalesce(nullif(current_setting('lemma.source',true),''),'app') else 'app' end,true);
 perform set_config('lemma.tool','undo',true);
 perform set_config('lemma.summary',left('undo A'||p_no||': '||coalesce(original.summary,''),200),true);
 -- Defer completion guards before the early inverse INSERT, including when
 -- the caller chose SET CONSTRAINTS ALL IMMEDIATE for its transaction.
 set constraints all deferred;
 insert into public.actions(user_id,txid,source,tool,summary,undoes)
 values(p_user,txid_current(),current_setting('lemma.source'),'undo',current_setting('lemma.summary'),p_no)
 returning no into inverse_no;
 -- Reverse replay normally sees the FK link updates before the deleted
 -- parents. Advance only the referenced deleted parents, including an
 -- event's deleted session, before the remaining reverse-order replay.
 -- Redo has INSERT parent entries and retains the regular reverse order.
 for c in
  with linked_parents as materialized (
   select distinct d.parent_table,d.parent_id
   from public.action_changes j
   cross join lateral public.bug1759_link_delta(j.table_name,j.old,j.new) d
   where j.action_no=p_no and j.op='update' and d.parent_op='delete'
     and j.old->>'user_id'=p_user::text and j.new->>'user_id'=p_user::text
  ), required_parents as materialized (
   select parent_table,parent_id from linked_parents
   union
   select 'sessions',j.old->'session_id'
   from public.action_changes j join linked_parents d
     on d.parent_table='session_events' and d.parent_id=j.row_pk->'id'
   where j.action_no=p_no and j.table_name='session_events' and j.op='delete'
     and j.old->>'user_id'=p_user::text
  )
  select j.* from public.action_changes j
  where j.action_no=p_no
  order by case when j.op='delete' and j.old->>'user_id'=p_user::text and exists(
    select 1 from required_parents d where d.parent_table=j.table_name and d.parent_id=j.row_pk->'id'
   ) then case j.table_name
    when 'concepts' then 0 when 'checkpoints' then 0
    when 'sessions' then 1 when 'items' then 1 when 'session_events' then 2 else 1 end
   else 3 end, j.seq desc
 loop
  if not exists (select 1 from public.lemma_undo_tables u where u.table_name=c.table_name) then
   raise exception 'Unrecognized journal table';
  end if;
  if c.op='insert' then
   execute format('delete from public.%I t where to_jsonb(t) @> $1 and t.user_id=$2',c.table_name) using c.row_pk,p_user;
  elsif c.op='delete' then
   select string_agg(format('%I',a.attname),',' order by a.attnum) into cols
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',c.table_name)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='';
   execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I,$1)',c.table_name,cols,cols,c.table_name) using c.old;
  else
   select string_agg(format('%1$I = r.%1$I',a.attname),',' order by a.attnum) into assignments
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',c.table_name)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='' and a.attidentity=''
    and c.old -> a.attname is distinct from c.new -> a.attname;
   if assignments is not null then
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) r where to_jsonb(t) @> $2 and t.user_id=$3',c.table_name,assignments,c.table_name) using c.old,c.row_pk,p_user;
   end if;
  end if;
 end loop;
 select count(*) into changed from public.action_changes where action_no=inverse_no;
 if changed=0 then raise exception 'Undo must run in its own transaction'; end if;
 select string_agg(table_name||' '||n, ', ') into extra from (
  select x.table_name,count(*) n from public.action_changes x
  where x.action_no=inverse_no and x.op='delete' and not exists (
   select 1 from public.action_changes y where y.action_no=p_no and y.table_name=x.table_name and y.row_pk=x.row_pk
  ) group by x.table_name) counts;
 if extra is not null and not p_force then raise exception 'Undo would also remove: %; undo those actions first or confirm',extra; end if;
 update public.actions set undone_by=inverse_no where no=p_no;
 if original.undoes is not null then update public.actions set undone_by=null where no=original.undoes and undone_by=p_no; end if;
 return jsonb_build_object('undone',p_no,'as',inverse_no,'changes',changed);
end $$;

