-- BUG1759: install referential cleanup and exact Undo support together.
-- A caller-set GUC or trigger depth alone is not proof of Undo.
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

-- Preserve N239's MCP dispatcher signature, preview, locks, and receipts.
create or replace function public.mcp_commit(p_user uuid,p_tool text,p_source text,p_summary text,p_commands jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb; tbl text; vals jsonb; cols text; sets text; result jsonb; affected int; a bigint; fn text; d jsonb; replay_id uuid; replay_request jsonb; previous jsonb; receipt jsonb; scope jsonb;
begin
 if p_user is null or not exists(select 1 from public.settings where user_id=p_user) then raise exception 'Owner not found'; end if;
 if jsonb_typeof(p_commands)<>'array' or jsonb_array_length(p_commands)>150 then raise exception 'Invalid command batch'; end if;
 -- Stable operation IDs are explicit for intentional repeated observations. Old
 -- clients get a deterministic payload identity, making a lost-ack retry safe.
 if p_tool='save_progress' then
  if jsonb_array_length(p_commands)<>1 or p_commands->0->>'op'<>'rpc' or p_commands->0->>'fn'<>'save_progress' then raise exception 'Invalid progress batch'; end if;
  replay_request:=(p_commands->0->'args')-'operation_id';
  replay_id:=coalesce((p_commands->0->'args'->>'operation_id')::uuid,md5('mcp_save_progress:'||replay_request::text)::uuid);
  previous:=public.lemma_trusted_receipt_begin(p_user,replay_id,'mcp_save_progress',replay_request);
  if previous is not null then
   if previous->>'status'='conflict' then raise exception 'Operation ID reused with different or unverified progress'; end if;
   return previous;
  end if;
 end if;
 perform set_config('lemma.source',p_source,true); perform set_config('lemma.tool',p_tool,true); perform set_config('lemma.summary',left(p_summary,200),true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'role','service_role')::text,true);
 for c in select jsonb_array_elements(p_commands) loop
  if c->>'op'='rpc' then
   fn:=c->>'fn'; vals:=c->'args';
   case fn
    when 'approve_proposal','reject_proposal' then
     if not exists(select 1 from public.proposals where id=(vals->>'p_id')::uuid and user_id=p_user) then raise exception 'Proposal not found'; end if;
     if fn='approve_proposal' then result:=public.approve_proposal((vals->>'p_id')::uuid); else perform public.reject_proposal((vals->>'p_id')::uuid); end if;
    when 'save_progress' then
     if (vals->>'p_user_id')::uuid is distinct from p_user then raise exception 'Owner mismatch'; end if;
     result:=public.save_progress(p_user,(vals->>'p_project_id')::uuid,(vals->>'p_session_id')::uuid,(vals->'p_payload')-'diagnostics');
     for d in select jsonb_array_elements(coalesce(vals->'p_payload'->'diagnostics','[]')) loop
      insert into public.diagnostics(user_id,project_id,session_id,kind,topic,evidence,severity,status)
      values(p_user,(vals->>'p_project_id')::uuid,(vals->>'p_session_id')::uuid,d->>'kind',d->>'topic',d->>'evidence',coalesce((d->>'severity')::smallint,1),case when (d->>'confirmed')::boolean then 'confirmed' else 'open' end)
      on conflict(project_id,kind,lower(topic)) do update set evidence=excluded.evidence,severity=excluded.severity,times=public.diagnostics.times+1,last_seen_at=now(),session_id=excluded.session_id,status=case when (d->>'confirmed')::boolean then 'confirmed' else public.diagnostics.status end;
     end loop;
    when 'reconcile_cards' then
     if not exists(select 1 from public.notes where id=(vals->>'p_note')::uuid and user_id=p_user) then raise exception 'Note not found'; end if;
     perform public.lemma_reconcile_cards(p_user,(vals->>'p_note')::uuid);
    when 'record_review' then
     if not exists(select 1 from public.cards where id=(vals->>'p_card')::uuid and user_id=p_user and reps=(vals->'expected'->>'reps')::int and due=(vals->'expected'->>'due')::timestamptz) then raise exception 'Card changed; review again'; end if;
     result:=to_jsonb(public.record_review((vals->>'p_card')::uuid,(vals->>'p_rating')::int,vals->>'p_confidence',coalesce((vals->>'p_duration_ms')::int,0),vals->'p_next'));
    when 'undo_action' then result:=public.undo_action(p_user,(vals->>'p_no')::bigint,coalesce((vals->>'p_force')::boolean,false));
    else raise exception 'RPC not allowed';
   end case;
  else
   tbl:=c->>'table';
   if tbl<>all(array['settings','subjects','projects','sources','source_pages','concepts','concept_links','checkpoints','checkpoint_prereqs','checkpoint_concepts','styles','sessions','session_events','misconceptions','notes','cards','reviews','card_comments','proposals','diagnostics']) then raise exception 'Table not allowed'; end if;
   vals:=coalesce(c->'values','{}');
   if c->>'op'='insert' then
    vals:=vals||jsonb_build_object('user_id',p_user);
    select string_agg(format('%I',key),',') into cols from jsonb_object_keys(vals) key;
    execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I,$1)',tbl,cols) using vals;
   elsif c->>'op' in ('update','delete') then
    if c->'where' is null or c->'where'='{}'::jsonb then raise exception 'A row key is required'; end if;
    if vals ?| array['user_id','id','no','created_at','connector_secret'] then raise exception 'Immutable field'; end if;
    if c->>'op'='delete' then
     if p_tool='delete' then
      if jsonb_array_length(p_commands)<>1 or c->>'expectedScope' is null then raise exception 'Deletion requires its preview token'; end if;
      scope:=public.n239_mcp_delete_scope(p_user,tbl,c->'where',true);
      if scope->>'token' is distinct from c->>'expectedScope' then raise exception 'Deletion scope changed; preview and confirm again' using errcode='40001'; end if;
     end if;
     execute format('delete from public.%I t where t.user_id=$1 and to_jsonb(t) @> $2',tbl) using p_user,c->'where';
    else
     select string_agg(format('%1$I=r.%1$I',key),',') into sets from jsonb_object_keys(vals) key;
     execute format('update public.%1$I t set %2$s from jsonb_populate_record(null::public.%1$I,$1) r where t.user_id=$2 and to_jsonb(t) @> $3 and to_jsonb(t) @> $4',tbl,sets) using vals,p_user,c->'where',coalesce(c->'expected','{}');
    end if;
    get diagnostics affected=row_count;
    if affected=0 and coalesce((c->>'required')::boolean,true) then raise exception 'Row changed or not found; retry'; end if;
   else raise exception 'Operation not allowed'; end if;
  end if;
 end loop;
 if exists(with recursive walk as (
   select checkpoint_id,prereq_id,array[checkpoint_id,prereq_id] path,false cycle from public.checkpoint_prereqs where user_id=p_user
   union all select w.checkpoint_id,e.prereq_id,w.path||e.prereq_id,e.prereq_id=any(w.path)
   from walk w join public.checkpoint_prereqs e on e.checkpoint_id=w.prereq_id and e.user_id=p_user where not w.cycle
 ) select 1 from walk where cycle) then raise exception 'Checkpoint prerequisites must not contain a cycle'; end if;
 update public.settings set connector_last_seen_at=now(),connector_last_client=case when p_source in ('claude','chatgpt','other') then p_source else connector_last_client end where user_id=p_user;
 select no into a from public.actions where txid=txid_current() and user_id=p_user;
 -- The generic project hard delete can cascade into both surviving and
 -- deleted observations. Undo supports exact link inverses, but cannot
 -- restore that larger graph. Preserve the pre-BUG1759 rollback for it.
 if p_tool='delete' and tbl='projects' and exists(
  select 1 from public.action_changes j
  cross join lateral public.bug1759_link_delta(j.table_name,j.old,j.new) delta
  where j.action_no=a and j.table_name='evidence' and j.op='update' and delta.parent_op='delete'
 ) then
  raise exception 'Project deletion would detach legacy evidence and cannot be undone';
 end if;
 receipt:=jsonb_build_object('action',a,'result',result,'created',(select coalesce(jsonb_agg(jsonb_build_object('table',table_name,'no',new->'no','code',new->'code','slug',new->'slug')),'[]') from public.action_changes where action_no=a and op='insert'));
 if replay_id is not null then
  return public.lemma_trusted_receipt_finish(p_user,replay_id,'mcp_save_progress',replay_request,receipt);
 end if;
 return receipt;
end $$;
