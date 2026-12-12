-- BUG2099: refuse unsafe previews and restore the project/session deletion journal.
create or replace function public.n239_mcp_delete_scope(p_user uuid,p_table text,p_key jsonb,p_lock boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 cascade_tables oid[]; tables text[]; t text; edges jsonb; projections jsonb; e record;
 rowset jsonb; merged jsonb; changed boolean; rounds int:=0;
 deleted jsonb:='{}'; unlinks jsonb:='[]'; counts jsonb; unlinked_counts jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Service role required'; end if;
 if p_user is null or not exists(select 1 from public.settings where user_id=p_user) then raise exception 'Owner not found'; end if;
 if p_table is null or p_table<>all(array['subjects','projects','sources','concepts','checkpoints','styles','sessions','notes','card_comments','proposals'])
   or jsonb_typeof(p_key) is distinct from 'object' or p_key='{}'::jsonb then raise exception 'Invalid deletion target'; end if;
 with recursive cascade_relations(oid) as (
  select format('public.%I',p_table)::regclass::oid
  union
  select f.conrelid from cascade_relations r
   join pg_catalog.pg_constraint f on f.confrelid=r.oid and f.contype='f' and f.confdeltype='c'
   join pg_catalog.pg_class child on child.oid=f.conrelid
   where child.relnamespace='public'::regnamespace
    and exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=child.oid and a.attname='user_id' and not a.attisdropped)
 ) select array_agg(oid) into cascade_tables from cascade_relations;
 select coalesce(jsonb_agg(jsonb_build_object('parent',parent.relname,'child',child.relname,
   'constraint_name',f.conname,'delete_action',f.confdeltype::text,'predicate',link.predicate)
   order by child.relname,parent.relname,f.conname),'[]'::jsonb) into edges
 from pg_catalog.pg_constraint f
 join pg_catalog.pg_class parent on parent.oid=f.confrelid
 join pg_catalog.pg_class child on child.oid=f.conrelid
 cross join lateral (
  select string_agg(format('t.%I is not null and to_jsonb(t)->%L=p.value->''key''->%L',
    ca.attname,ca.attname,pa.attname),' and ' order by x.ord) as predicate
  from unnest(f.conkey,f.confkey) with ordinality x(childkey,parentkey,ord)
  join pg_catalog.pg_attribute ca on ca.attrelid=f.conrelid and ca.attnum=x.childkey
  join pg_catalog.pg_attribute pa on pa.attrelid=f.confrelid and pa.attnum=x.parentkey
 ) link
 where f.contype='f' and f.confrelid=any(cascade_tables) and child.relnamespace='public'::regnamespace
   and exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=child.oid and a.attname='user_id' and not a.attisdropped);
 -- projects.style is a legacy logical reference without a foreign key. It
 -- must be locked and checked explicitly on both preview and confirmation.
 select array_agg(distinct name order by name) into tables from (
  select p_table name union all
  select edge->>'child' from jsonb_array_elements(edges) edge union all
  select 'projects' where p_table='styles' union all
  -- Array and JSON references have no FK. Lock every table read by the Atlas
  -- guard, including those references, before checking confirmation consent.
  select name from unnest(array['attempts','items','attempt_tags','instruction_events',
   'assumptions','recheck_decisions','evidence','atlas_links','concept_aliases',
   'atlas_practice_bank','rechecks','concepts']) guarded(name)
   where 'public.concepts'::regclass::oid=any(cascade_tables)
 ) affected;
 if p_lock then
  foreach t in array tables loop execute format('lock table public.%I in share row exclusive mode',t); end loop;
 end if;
 if p_table='styles' and exists(select 1 from public.projects where user_id=p_user and style=p_key->>'key') then
  raise exception 'Style is used by a project; choose another style before deleting it';
 end if;
 -- All keys referenced by a foreign key are retained along with the primary key.
 select jsonb_object_agg(relation.relname,key_fields.projection) into projections
 from pg_catalog.pg_class relation cross join lateral (
  select string_agg(format('%L,to_jsonb(t)->%L',a.attname,a.attname),',' order by a.attname) as projection
   from pg_catalog.pg_attribute a where a.attrelid=relation.oid and a.attnum>0 and not a.attisdropped
    and (a.attname='user_id' or exists(select 1 from pg_catalog.pg_index i where i.indrelid=a.attrelid and i.indisprimary and a.attnum=any(i.indkey))
      or exists(select 1 from pg_catalog.pg_constraint f where f.confrelid=a.attrelid and f.contype='f' and a.attnum=any(f.confkey)))
 ) key_fields where relation.relnamespace='public'::regnamespace and relation.relname=any(tables);
 execute format('select coalesce(jsonb_agg(jsonb_build_object(''key'',jsonb_build_object(%s),''hash'',encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex''))),''[]''::jsonb) from public.%I t where t.user_id=$1 and to_jsonb(t) @> $2',projections->>p_table,p_table)
  into rowset using p_user,p_key;
 if jsonb_array_length(rowset)<>1 then raise exception 'Deletion target changed or not found'; end if;
 deleted:=jsonb_build_object(p_table,rowset);

 loop
  changed:=false; rounds:=rounds+1;
  if rounds>100 then raise exception 'Deletion graph is too deep to verify safely'; end if;
  for e in select * from jsonb_to_recordset(edges) f(parent text,child text,delete_action text,predicate text)
    where f.delete_action='c' and deleted ? f.parent loop
   execute format('select coalesce(jsonb_agg(jsonb_build_object(''key'',jsonb_build_object(%s),''hash'',encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex''))),''[]''::jsonb) from public.%I t where t.user_id=$1 and exists(select 1 from jsonb_array_elements($2) p(value) where %s)',
    projections->>e.child,e.child,e.predicate) into rowset using p_user,deleted->e.parent;
   if rowset='[]'::jsonb then continue; end if;
   select jsonb_agg(distinct value order by value) into merged
    from jsonb_array_elements(coalesce(deleted->e.child,'[]'::jsonb)||rowset);
   if merged is distinct from deleted->e.child then deleted:=jsonb_set(deleted,array[e.child],merged); changed:=true; end if;
  end loop;
  exit when not changed;
 end loop;

 -- Only checkpoints that actually cascade are subject to the Tutor guard.
 -- The confirmation path already locked the thread and turn tables above.
 if exists(select 1 from jsonb_array_elements(coalesce(deleted->'checkpoints','[]'::jsonb)) gone(value)
  where public.n239_checkpoint_has_saved_tutor(p_user,(gone.value->'key'->>'id')::uuid)) then
  raise exception 'Checkpoint has a saved tutor conversation; preserve or archive it instead of removing it';
 end if;

 -- The existing concept trigger protects learning and semantic references
 -- from ordinary deletion, including references without an FK. Match that
 -- protection during preview, before returning a token, and again under locks.
 if exists(select 1 from jsonb_array_elements(coalesce(deleted->'concepts','[]'::jsonb)) gone(value)
  cross join lateral jsonb_each_text(public.lemma_n239_concept_dependencies(
   p_user,(gone.value->'key'->>'id')::uuid)) dependency
  where dependency.value::bigint>0) then
  raise exception 'Atlas concept has learning evidence or semantic links; preserve the source and create an alias instead of merging';
 end if;

 -- Only the surviving recipients of these actions are updates or blockers.
 -- Store their identities per FK so later edits to unrelated fields, or grades
 -- of cards belonging to an unlinked note, cannot invalidate book consent.
 for e in select * from jsonb_to_recordset(edges) f(parent text,child text,constraint_name text,delete_action text,predicate text)
   where f.delete_action in ('a','r','n','d') and deleted ? f.parent
   order by f.child,f.parent,f.constraint_name loop
  execute format($sql$
   select coalesce(jsonb_agg(distinct linked.key order by linked.key),'[]'::jsonb)
    from public.%I t cross join lateral (select jsonb_build_object(%s) as key) linked
    where t.user_id=$1 and exists(select 1 from jsonb_array_elements($2) p(value) where %s)
      and not exists(select 1 from jsonb_array_elements($3) gone(value) where gone.value->'key'=linked.key)
   $sql$,e.child,projections->>e.child,e.predicate)
   into rowset using p_user,deleted->e.parent,coalesce(deleted->e.child,'[]'::jsonb);
  if rowset='[]'::jsonb then continue; end if;
  -- This surviving evidence FK would make mcp_commit roll the project deletion back.
  -- A supersession link between two evidence rows is not one of these links.
  if p_table='projects' and e.child='evidence' and e.delete_action='n'
     and e.parent in ('sessions','session_events','checkpoints','concepts','items') then
   raise exception 'Project deletion would detach legacy evidence and cannot be undone';
  end if;
  if e.delete_action in ('a','r') then
   raise exception 'Cannot delete %: still referenced by %',p_table,e.child using errcode='23503';
  end if;
  unlinks:=unlinks||jsonb_build_object('table',e.child,'constraint',e.constraint_name,'action',e.delete_action,'keys',rowset);
 end loop;

 select jsonb_object_agg(name,coalesce(jsonb_array_length(deleted->name),0)) into counts from unnest(tables) t(name);
 select coalesce(jsonb_object_agg(name,n),'{}'::jsonb) into unlinked_counts from (
  select effect->>'table' name,count(distinct key) n
  from jsonb_array_elements(unlinks) effect cross join lateral jsonb_array_elements(effect->'keys') link(key)
  group by effect->>'table'
 ) updates;
 return jsonb_build_object('token',encode(sha256(convert_to(jsonb_build_object(
  'owner',p_user,'table',p_table,'key',p_key,'deleted',deleted,'unlinks',unlinks)::text,'UTF8')),'hex'),
  'counts',counts,'unlinked',unlinked_counts);
end $$;

create or replace function public.atlas_freeze_evidence() returns trigger
language plpgsql security invoker set search_path='' as $freeze$
declare undoing boolean:=pg_catalog.current_setting('lemma.tool',true)='undo'
 and current_user not in ('anon','authenticated','service_role');
 frozen_snapshot jsonb;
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
  -- A project cascade can remove an entire observation. Only its exact inverse
  -- in the protected Undo journal may reinsert this frozen snapshot.
  if undoing and TG_OP='INSERT' then
   frozen_snapshot:=to_jsonb(new);
   if exists(
    select 1 from public.actions inverse_action
    join public.actions original on original.no=inverse_action.undoes and original.user_id=inverse_action.user_id
    join public.action_changes fact on fact.action_no=original.no and fact.op='delete' and fact.table_name='evidence'
    join public.action_changes project on project.action_no=original.no and project.op='delete' and project.table_name='projects'
    where inverse_action.txid=txid_current() and inverse_action.tool='undo'
      and inverse_action.undone_by is null and original.undone_by is null
      and (original.tool='delete' or (original.tool='undo' and original.undoes is not null))
      and inverse_action.user_id=new.user_id
      and fact.row_pk=jsonb_build_object('id',new.id)
      and fact.old=frozen_snapshot
      and project.row_pk=jsonb_build_object('id',new.project_id)
      and project.old->>'user_id'=new.user_id::text
   ) then
    return new;
   end if;
  end if;
  -- Exact journalled link inverses are not new observations.
  if TG_OP='UPDATE' and current_user not in ('anon','authenticated','service_role') then
   if public.bug1759_journal_link_inverse(TG_TABLE_NAME,pg_catalog.to_jsonb(old),pg_catalog.to_jsonb(new)) then return new;end if;
   -- A surviving observation can lose only its supersession marker in a
   -- project cascade. Restore that exact marker only from the active inverse
   -- journal, with its deleted evidence parent and project as proof.
   if undoing and old.superseded_by is null and new.superseded_by is not null
    and (to_jsonb(old)-array['superseded_by','version','updated_at','updated_source'])=
        (to_jsonb(new)-array['superseded_by','version','updated_at','updated_source'])
    and exists(
     select 1 from public.actions inverse_action
     join public.actions original on original.no=inverse_action.undoes and original.user_id=inverse_action.user_id
     join public.action_changes marker on marker.action_no=original.no and marker.table_name='evidence' and marker.op='update'
     join public.action_changes parent on parent.action_no=original.no and parent.table_name='evidence' and parent.op='delete'
     join public.action_changes project on project.action_no=original.no and project.table_name='projects' and project.op='delete'
     where inverse_action.txid=txid_current() and inverse_action.tool='undo'
      and inverse_action.undone_by is null and original.undone_by is null
      and (original.tool='delete' or (original.tool='undo' and original.undoes is not null))
      and inverse_action.user_id=new.user_id
      and marker.row_pk=jsonb_build_object('id',new.id)
      and (marker.new-array['version','updated_at','updated_source'])=
          (to_jsonb(old)-array['version','updated_at','updated_source'])
      and (marker.old-array['version','updated_at','updated_source'])=
          (to_jsonb(new)-array['version','updated_at','updated_source'])
      and parent.row_pk=jsonb_build_object('id',new.superseded_by)
      and parent.old->>'user_id'=new.user_id::text
      and parent.old->'project_id'=project.row_pk->'id'
      and project.old->>'user_id'=new.user_id::text
    ) then return new; end if;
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

create or replace function public.undo_action(p_user uuid, p_no bigint, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 original public.actions%rowtype; c record; later text; inverse_no bigint;
 cols text; assignments text; extra text; changed integer; t text;
 restore_ctes text[]:='{}';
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
 -- A project hard delete records children in trigger order. Restore the deleted
 -- graph in one statement: PostgreSQL checks immediate foreign keys at its end,
 -- even across tables. Then replay intermediate FK updates in reverse sequence.
 -- Include a project's deleted sessions even without observations: an
 -- instruction link must never advance a session ahead of its deleted project.
 if (original.tool='delete' or (original.tool='undo' and original.undoes is not null))
  and exists(select 1 from public.action_changes project
   join public.action_changes fact on fact.action_no=project.action_no
    and fact.table_name in ('evidence','attempts','sessions') and fact.op='delete'
    and fact.old->'project_id'=project.row_pk->'id' and fact.old->>'user_id'=p_user::text
   where project.action_no=p_no and project.table_name='projects' and project.op='delete'
     and project.old->>'user_id'=p_user::text)
  and not exists(select 1 from public.action_changes where action_no=p_no and op='insert') then
  for t in select distinct j.table_name from public.action_changes j where j.action_no=p_no and j.op='delete' loop
   if not exists(select 1 from public.lemma_undo_tables u where u.table_name=t) then
    raise exception 'Unrecognized journal table';
   end if;
   select string_agg(format('%I',a.attname),',' order by a.attnum) into cols
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',t)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='';
   restore_ctes:=array_append(restore_ctes,format(
    '%1$I as (insert into public.%1$I (%2$s) overriding system value
      select %2$s from (
       select r.* from public.action_changes j cross join lateral jsonb_populate_record(null::public.%1$I,j.old) r
       where j.action_no=$1 and j.table_name=%1$L and j.op=''delete'' and j.old->>''user_id''=$2
       order by j.seq desc) restored)',
    t,cols));
  end loop;
  execute 'with '||array_to_string(restore_ctes,',')||' select 1' using p_no,p_user::text;
 end if;
 -- Reverse replay normally sees the FK link updates before the deleted
 -- parents. Advance only the referenced deleted parents, including an
 -- event's deleted session, before the remaining reverse-order replay.
 for c in
  with linked_parents as materialized (
   select distinct d.parent_table,d.parent_id
   from public.action_changes j
   cross join lateral public.bug1759_link_delta(j.table_name,j.old,j.new) d
   where j.action_no=p_no and j.op='update' and d.parent_op='delete'
     and j.old->>'user_id'=p_user::text and j.new->>'user_id'=p_user::text
   union
   select 'sessions',j.old->'session_id' from public.action_changes j
   where j.action_no=p_no and j.table_name='instruction_events' and j.op='update'
     and j.old->>'session_id' is not null and j.new->'session_id'='null'::jsonb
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
  select j.*, (original.tool='undo' and original.undoes is not null
    and j.table_name='projects' and j.op='insert' and exists(
     select 1 from public.action_changes project
     join public.action_changes fact on fact.action_no=project.action_no
      and fact.table_name in ('evidence','attempts','sessions') and fact.op='delete'
      and fact.old->'project_id'=project.row_pk->'id' and fact.old->>'user_id'=p_user::text
     where project.action_no=original.undoes and project.table_name='projects'
       and project.op='delete' and project.row_pk=j.row_pk and project.old->>'user_id'=p_user::text
    )) as project_redo
  from public.action_changes j
  where j.action_no=p_no and (cardinality(restore_ctes)=0 or j.op<>'delete')
  -- Redo the same project cascade at its root. In particular, PostgreSQL
  -- deletes its frozen observations through the FK rather than a direct DELETE.
  order by project_redo desc,
   case when j.op='delete' and j.old->>'user_id'=p_user::text and exists(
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
   -- New observations may have linked to the restored session since Undo.
   -- Keep the same mixed-project refusal as a fresh Delete, including force.
   if c.project_redo and exists(
    select 1 from public.action_changes j
    cross join lateral public.bug1759_link_delta(j.table_name,j.old,j.new) delta
    where j.action_no=inverse_no and j.table_name='evidence' and j.op='update'
      and delta.parent_op='delete'
   ) then
    raise exception 'Project deletion would detach legacy evidence and cannot be undone';
   end if;
  elsif c.op='delete' then
   select string_agg(format('%I',a.attname),',' order by a.attnum) into cols
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',c.table_name)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='';
   execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I,$1)',c.table_name,cols,cols,c.table_name) using c.old;
  else
   -- The project-root Redo already journalled this exact marker detach
   -- through its FK cascade. Do not replay it as a top-level frozen UPDATE.
   if c.table_name='evidence' and c.old->'superseded_by'='null'::jsonb
    and c.new->>'superseded_by' is not null
    and (c.old-array['superseded_by','version','updated_at','updated_source'])=
        (c.new-array['superseded_by','version','updated_at','updated_source'])
    and exists(
     select 1 from public.action_changes applied join public.evidence current_fact
      on current_fact.id=(c.row_pk->>'id')::bigint and current_fact.user_id=p_user
     where applied.action_no=inverse_no and applied.table_name='evidence'
      and applied.op='update' and applied.row_pk=c.row_pk
      and (applied.old-array['version','updated_at','updated_source'])=
          (c.new-array['version','updated_at','updated_source'])
      and (applied.new-array['version','updated_at','updated_source'])=
          (c.old-array['version','updated_at','updated_source'])
      and (to_jsonb(current_fact)-array['version','updated_at','updated_source'])=
          (c.old-array['version','updated_at','updated_source'])
    ) then continue; end if;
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
