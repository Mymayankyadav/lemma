-- N239: owner-bound proposal snapshots, immutable deletion scope and replay-safe MCP progress.
-- mcp_commit and undo_action retain their existing signatures and grants.

-- Keep old clients safe too: capture the target at proposal insertion and never
-- approve a pre-upgrade card-edit proposal whose original target is unknown.
create function public.n239_mcp_proposal_version_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare n public.notes; proposal_snapshot public.proposals:=new;
begin
 if tg_op='UPDATE' then
  if (old.kind='card_edit' or new.kind='card_edit') and (
   new.kind is distinct from old.kind
   or new.user_id is distinct from old.user_id
   or new.project_id is distinct from old.project_id
   or new.payload->>'note_no' is distinct from old.payload->>'note_no') then
   raise exception 'Proposal target changed; revise the edit to choose another note' using errcode='40001';
  end if;
  if old.status<>'pending' or new.status<>'approved' then return new; end if;
 elsif new.status<>'pending' then return new;
 end if;
 if new.kind<>'card_edit' then return new; end if;
 -- Only the protected action journal can attest to a restore. A session's
 -- caller-settable tool label cannot give a fresh proposal a historical snapshot.
 if tg_op='INSERT' and exists(
  select 1 from public.actions inverse
  join public.actions original on original.no=inverse.undoes and original.user_id=inverse.user_id
  join public.action_changes c on c.action_no=original.no and c.table_name='proposals' and c.op='delete'
  where inverse.txid=txid_current() and inverse.user_id=new.user_id and original.undone_by is null
   and c.row_pk=jsonb_build_object('id',new.id)
   and jsonb_populate_record(null::public.proposals,c.old) is not distinct from proposal_snapshot
 ) then return new; end if;
 select * into n from public.notes where user_id=new.user_id
  and project_id=new.project_id and no=(new.payload->>'note_no')::bigint for share;
 if not found then raise exception 'Proposal note not found'; end if;
 if tg_op='INSERT' then
  if new.base_target_versions='{}'::jsonb then
   new.base_target_versions:=jsonb_build_object('notes',jsonb_build_object(n.id,n.version));
  elsif new.base_target_versions->'notes'->>n.id::text is distinct from n.version::text then
   raise exception 'Proposal target changed; prepare the edit again' using errcode='40001';
  end if;
 -- Approve checks and locks the snapshot versions before applying its edits.
 -- The note version can already have advanced here, so verify target identity.
 elsif jsonb_typeof(old.base_target_versions->'notes'->n.id::text) is distinct from 'number' then
  raise exception 'This old card edit has no target version; prepare the edit again' using errcode='40001';
 end if;
 return new;
end $$;
-- Run after the existing metadata guard has validated caller-supplied fields.
create trigger zz_n239_mcp_proposal_version_guard before insert or update on public.proposals
 for each row execute function public.n239_mcp_proposal_version_guard();
revoke all on function public.n239_mcp_proposal_version_guard() from public,anon;

-- Preserve the registry-backed inverse algorithm. Its action is created before
-- restoring rows so a proposal trigger can verify the exact journal entry.
-- The protected action link remains active only until the original is marked undone.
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
 insert into public.actions(user_id,txid,source,tool,summary,undoes)
 values(p_user,txid_current(),current_setting('lemma.source'),'undo',current_setting('lemma.summary'),p_no)
 returning no into inverse_no;
 set constraints all deferred;
 for c in select * from public.action_changes where action_no=p_no order by seq desc loop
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

-- The scope binds deleted rows to their current content and surviving rows to
-- the links that will be cleared or reset. Only CASCADE continues the traversal.
-- Lock every table that can contribute one of these effects or block the delete
-- before comparing the preview token, and hold those locks through the delete.
create function public.n239_mcp_delete_scope(p_user uuid,p_table text,p_key jsonb,p_lock boolean default false)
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
  select 'projects' where p_table='styles'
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
revoke all on function public.n239_mcp_delete_scope(uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.n239_mcp_delete_scope(uuid,text,jsonb,boolean) to service_role;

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
 receipt:=jsonb_build_object('action',a,'result',result,'created',(select coalesce(jsonb_agg(jsonb_build_object('table',table_name,'no',new->'no','code',new->'code','slug',new->'slug')),'[]') from public.action_changes where action_no=a and op='insert'));
 if replay_id is not null then
  return public.lemma_trusted_receipt_finish(p_user,replay_id,'mcp_save_progress',replay_request,receipt);
 end if;
 return receipt;
end $$;
-- CREATE OR REPLACE retains the existing service-role-only EXECUTE privileges.
