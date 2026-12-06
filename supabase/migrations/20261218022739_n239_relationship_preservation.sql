-- N239 final rework: preserve direct relationships during Atlas merges and
-- report the existing Atlas deletion guard before requesting consent.
-- Compatible replacements retain the published signatures and privileges.

create or replace function public.concepts_command(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $command$
declare
 v_owner uuid:=(select auth.uid());
 v_role text:=pg_catalog.current_setting('role',true);
 v_op text;v_op_id uuid;v_target jsonb;v_patch jsonb;
 v_id uuid;v_other_id uuid;v_expected integer;v_keep_version integer;
 v_concept public.concepts%rowtype;v_other public.concepts%rowtype;
 v_after public.concepts%rowtype;v_edge record;
 v_bad text;v_previous jsonb;v_result jsonb;v_impact jsonb;v_protected jsonb;v_allowed boolean;
 v_slug text;v_action bigint;v_from uuid;v_to uuid;v_kind text;v_conflicting_links bigint;v_direct_links bigint;
begin
 if v_owner is null or v_role not in ('authenticated','service_role') then
  raise exception 'Authenticated owner required';end if;
 if p is null or pg_catalog.jsonb_typeof(p) is distinct from 'object'
  or p->>'schemaVersion' is distinct from '1'
  or p->>'resource' is distinct from 'concepts'
  or pg_catalog.jsonb_typeof(p->'operationId') is distinct from 'string' then
  raise exception 'Invalid Atlas command envelope';end if;
 select key into v_bad from pg_catalog.jsonb_object_keys(p) as keys(key)
  where key not in ('schemaVersion','resource','operation','operationId','target','expectedVersion','patch') limit 1;
 if v_bad is not null then raise exception 'Unknown Atlas command field %',v_bad;end if;
 v_op_id:=(p->>'operationId')::uuid;
 v_op:=p->>'operation';
 if v_op not in ('create','update','reparent','link','unlink','preview_merge','merge') or v_op is null then
  raise exception 'Unsupported Atlas operation';end if;
 v_target:=coalesce(p->'target','{}'::jsonb);
 v_patch:=coalesce(p->'patch','{}'::jsonb);
 if pg_catalog.jsonb_typeof(v_target) is distinct from 'object'
   or pg_catalog.jsonb_typeof(v_patch) is distinct from 'object' then
  raise exception 'Atlas target and patch must be objects';end if;
 select key into v_bad from pg_catalog.jsonb_object_keys(v_target) as keys(key)
  where key<>'id' limit 1;
 if v_bad is not null then raise exception 'Unknown Atlas target field %',v_bad;end if;
 -- Serialize all graph edits for one owner, including parallel merge/link attempts.
 perform pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended('atlas-owner:'||v_owner::text,0));
 select result into v_previous from public.command_receipts r
  where r.user_id=v_owner and r.operation_id=v_op_id;
 if found then
  if v_previous->'_request'=p then return v_previous-'_request';end if;
  return pg_catalog.jsonb_build_object('status','conflict','operationId',v_op_id,
   'reason','operationId reused with a different payload','actionNo',null,'changed','[]'::jsonb);
 end if;
 if v_op='create' then
  select key into v_bad from pg_catalog.jsonb_object_keys(v_patch) as keys(key)
   where key not in ('subject_id','name','blurb','parent_id','slug') limit 1;
  if v_bad is not null then raise exception 'Unknown create field %',v_bad;end if;
  if v_patch->>'subject_id' is null or v_patch->>'name' is null then
   raise exception 'Atlas create requires subject_id and name';end if;
  if p?'expectedVersion' and p->>'expectedVersion'<>'0' then
   raise exception 'Create expectedVersion must be 0';end if;
 else
  if pg_catalog.jsonb_typeof(v_target->'id') is distinct from 'string' then
   raise exception 'Atlas target ID required';end if;
  v_id:=(v_target->>'id')::uuid;
  select * into v_concept from public.concepts
   where id=v_id and user_id=v_owner for update;
  if not found then raise exception 'Atlas concept not found for owner';end if;
  if v_op not in ('preview_merge') then
   if (p->>'expectedVersion') !~ '^[1-9][0-9]*$' or
     (p->>'expectedVersion')::numeric>2147483647 then
    raise exception 'Positive Atlas expectedVersion required';end if;
   v_expected:=(p->>'expectedVersion')::integer;
  end if;
 end if;
 if v_op in ('link','unlink') then
  select key into v_bad from pg_catalog.jsonb_object_keys(v_patch) as keys(key)
   where key not in ('other_id','kind') limit 1;
  if v_bad is not null then raise exception 'Unknown Atlas link field %',v_bad;end if;
  v_other_id:=(v_patch->>'other_id')::uuid;
  v_kind:=v_patch->>'kind';
  if v_other_id is null or v_kind not in ('prereq','related') or v_kind is null then
   raise exception 'Atlas link requires other_id and kind';end if;
 elsif v_op in ('merge','preview_merge') then
  select key into v_bad from pg_catalog.jsonb_object_keys(v_patch) as keys(key)
   where key not in ('keep_id','keep_version') limit 1;
  if v_bad is not null then raise exception 'Unknown Atlas merge field %',v_bad;end if;
  v_other_id:=(v_patch->>'keep_id')::uuid;
  if v_other_id is null or v_other_id=v_concept.id then
   raise exception 'Merge requires a different kept concept';end if;
 elsif v_op='update' then
  select key into v_bad from pg_catalog.jsonb_object_keys(v_patch) as keys(key)
   where key not in ('name','blurb') limit 1;
  if v_bad is not null or v_patch='{}'::jsonb then
   raise exception 'Atlas update accepts only name or blurb';end if;
 elsif v_op='reparent' then
  if not(v_patch?'parent_id') or
   (select count(*) from pg_catalog.jsonb_object_keys(v_patch))<>1 then
   raise exception 'Atlas reparent requires only parent_id';end if;
 end if;
 if v_op in ('link','unlink','merge','preview_merge') then
  select * into v_other from public.concepts
   where id=v_other_id and user_id=v_owner for update;
  if not found then raise exception 'Referenced Atlas concept not found for owner';end if;
 end if;
 if v_op in ('merge','preview_merge') then
  if v_concept.subject_id<>v_other.subject_id then
   raise exception 'Cannot merge concepts from different subjects';end if;
  if v_op='merge' then
   -- The locked concepts prevent new FK links. Lock existing links as well
   -- so a change to just the kind cannot race the collision check and move.
   perform 1 from public.concept_links where user_id=v_owner
    and (from_id in (v_concept.id,v_other.id) or to_id in (v_concept.id,v_other.id))
    order by from_id,to_id for update;
  end if;
  v_impact:=pg_catalog.jsonb_build_object(
    'childConcepts',(select count(*) from public.concepts where user_id=v_owner and parent_id=v_concept.id),
    'incomingPrerequisites',(select count(*) from public.concept_links
      where user_id=v_owner and kind='prereq' and to_id=v_concept.id),
    'outgoingPrerequisites',(select count(*) from public.concept_links
      where user_id=v_owner and kind='prereq' and from_id=v_concept.id),
    'relatedConcepts',(select count(*) from public.concept_links
      where user_id=v_owner and kind='related' and (from_id=v_concept.id or to_id=v_concept.id)),
    'notesAndCards',(select count(*) from public.notes where user_id=v_owner and concept_id=v_concept.id),
    'checkpointRefs',(select count(*) from public.checkpoint_concepts where user_id=v_owner and concept_id=v_concept.id),
    'misconceptions',(select count(*) from public.misconceptions where user_id=v_owner and concept_id=v_concept.id),
    'practiceTopics',(select count(*) from public.practice_topics where user_id=v_owner and concept_id=v_concept.id));
  -- A directed pair holds one type. Duplicate edges of the same type can
  -- coalesce. A different type on the same pair would lose one relationship.
  select count(*) into v_conflicting_links
   from public.concept_links source_edge join public.concept_links kept_edge
    on kept_edge.user_id=source_edge.user_id and kept_edge.kind<>source_edge.kind
    and ((source_edge.from_id=v_concept.id and kept_edge.from_id=v_other.id and kept_edge.to_id=source_edge.to_id)
      or (source_edge.to_id=v_concept.id and kept_edge.to_id=v_other.id and kept_edge.from_id=source_edge.from_id))
   where source_edge.user_id=v_owner;
  -- Rewiring either direction between the two concepts creates a self-link.
  -- Neither prerequisite nor related edges can be represented after merging,
  -- so disclose and refuse them before changing any graph or learning rows.
  select count(*) into v_direct_links from public.concept_links
   where user_id=v_owner and
    ((from_id=v_concept.id and to_id=v_other.id) or
     (from_id=v_other.id and to_id=v_concept.id));
  v_protected:=public.lemma_n239_concept_dependencies(v_owner,v_concept.id)||
   pg_catalog.jsonb_build_object('conflictingLinks',v_conflicting_links,'directLinks',v_direct_links);
  v_allowed:=not exists(select 1 from pg_catalog.jsonb_each_text(v_protected) e where e.value::bigint>0);
  if v_op='preview_merge' then
   return pg_catalog.jsonb_build_object('status','ok','operationId',v_op_id,
     'actionNo',null,'changed','[]'::jsonb,'impact',v_impact,
     'sourceVersion',v_concept.version,'keepVersion',v_other.version,
     'mergeAllowed',v_allowed,'protectedDependencies',v_protected);
  end if;
  if v_conflicting_links>0 then
   raise exception 'Atlas merge has conflicting relationship types. Keep both ideas and connect them with an approved alias.'
    using detail=v_protected::text;
  end if;
  -- Keep the existing learning-history refusal when both protections apply.
  if v_direct_links>0 and not exists(
   select 1 from pg_catalog.jsonb_each_text(v_protected-'directLinks') dependency
    where dependency.value::bigint>0) then
   raise exception 'Atlas merge conflicts with a relationship between these concepts. Keep both ideas and connect them with an approved alias.'
    using detail=v_protected::text;
  end if;
  if not v_allowed then
   raise exception 'Atlas concept has learning evidence or semantic links; preserve the source and create an alias instead of merging'
    using detail=v_protected::text;
  end if;
  if (v_patch->>'keep_version') !~ '^[1-9][0-9]*$' or
    (v_patch->>'keep_version')::numeric>2147483647 then
   raise exception 'Merge requires positive kept-concept version';end if;
  v_keep_version:=(v_patch->>'keep_version')::integer;
 end if;
 if v_op<>'create' and v_concept.version is distinct from v_expected then
  v_result:=pg_catalog.jsonb_build_object('status','conflict','operationId',v_op_id,
   'reason','Atlas concept version changed','currentVersion',v_concept.version,
   'actionNo',null,'changed','[]'::jsonb);
 elsif v_op='merge' and v_other.version is distinct from v_keep_version then
  v_result:=pg_catalog.jsonb_build_object('status','conflict','operationId',v_op_id,
   'reason','Kept concept version changed','currentVersion',v_other.version,
   'actionNo',null,'changed','[]'::jsonb);
 else
  -- Authenticated clients may set custom lemma GUCs: provenance is never trusted
  -- unless the checked service role dispatched this command through MCP.
  perform pg_catalog.set_config('lemma.source',
   case when v_role='service_role' and
      pg_catalog.current_setting('lemma.source',true) in ('claude','chatgpt','other')
     then pg_catalog.current_setting('lemma.source',true)
    when v_role='service_role' then 'other'
    else 'app' end,true);
  perform pg_catalog.set_config('lemma.tool','atlas',true);
  perform pg_catalog.set_config('lemma.summary',
   pg_catalog.left('Atlas '||v_op,200),true);
  if v_op='create' then
   v_slug:=coalesce(nullif(v_patch->>'slug',''),
    pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.lower(v_patch->>'name'),'[^a-z0-9]+','-','g'),'-'));
   if v_slug is null or v_slug='' then raise exception 'Atlas slug requires ASCII letters or digits';end if;
   insert into public.concepts(user_id,subject_id,slug,name,blurb,parent_id)
    values(v_owner,(v_patch->>'subject_id')::uuid,v_slug,v_patch->>'name',
     v_patch->>'blurb',(v_patch->>'parent_id')::uuid)
    returning * into v_after;
  elsif v_op='update' then
   update public.concepts set
    name=case when v_patch?'name' then v_patch->>'name' else name end,
    blurb=case when v_patch?'blurb' then v_patch->>'blurb' else blurb end
   where id=v_id and user_id=v_owner returning * into v_after;
  elsif v_op='reparent' then
   update public.concepts set parent_id=(v_patch->>'parent_id')::uuid
   where id=v_id and user_id=v_owner returning * into v_after;
  elsif v_op in ('link','unlink') then
   if v_other.id=v_concept.id then raise exception 'Concept cannot link to itself';end if;
   if v_op='link' then
    insert into public.concept_links(user_id,from_id,to_id,kind)
     values(v_owner,v_concept.id,v_other.id,v_kind);
   else
    delete from public.concept_links where user_id=v_owner and
     from_id=v_concept.id and to_id=v_other.id and kind=v_kind;
    if not found then raise exception 'Atlas graph link not found';end if;
   end if;
   update public.concepts set name=name where id=v_concept.id and user_id=v_owner
    returning * into v_after;
  else
   -- Move kept concept out from beneath the deleted node first. Deferred
   -- hierarchy checks validate the final graph, not transient rewiring.
   if v_other.parent_id=v_concept.id then
    update public.concepts set parent_id=
     case when v_concept.parent_id=v_other.id then null else v_concept.parent_id end
    where id=v_other.id and user_id=v_owner;
   end if;
   update public.concepts set parent_id=v_other.id
    where user_id=v_owner and parent_id=v_concept.id and id<>v_other.id;
   -- Insert new references before removing old ones, with same-owner FK checks.
   -- Cycle guard rejects dependency rewiring that would create a loop.
   for v_edge in select * from public.concept_links
      where user_id=v_owner and (from_id=v_concept.id or to_id=v_concept.id)
   loop
    v_from:=case when v_edge.from_id=v_concept.id then v_other.id else v_edge.from_id end;
    v_to:=case when v_edge.to_id=v_concept.id then v_other.id else v_edge.to_id end;
    if v_from<>v_to then
     insert into public.concept_links(user_id,from_id,to_id,kind)
      values(v_owner,v_from,v_to,v_edge.kind) on conflict(from_id,to_id) do nothing;
    end if;
   end loop;
   insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id)
    select v_owner,checkpoint_id,v_other.id from public.checkpoint_concepts
    where user_id=v_owner and concept_id=v_concept.id
    on conflict(checkpoint_id,concept_id) do nothing;
   delete from public.checkpoint_concepts
    where user_id=v_owner and concept_id=v_concept.id;
   update public.notes set concept_id=v_other.id
    where user_id=v_owner and concept_id=v_concept.id;
   update public.misconceptions set concept_id=v_other.id
    where user_id=v_owner and concept_id=v_concept.id;
   update public.practice_topics set concept_id=v_other.id
    where user_id=v_owner and concept_id=v_concept.id;
   delete from public.concepts where user_id=v_owner and id=v_concept.id;
   update public.concepts set name=name where id=v_other.id and user_id=v_owner
    returning * into v_after;
  end if;
  select no into v_action from public.actions where user_id=v_owner
   and txid=pg_catalog.txid_current();
  if v_action is null then raise exception 'Atlas command lacks an undoable audit action';end if;
  v_result:=pg_catalog.jsonb_build_object('status','ok','operationId',v_op_id,
   'actionNo',v_action,'changed',pg_catalog.jsonb_build_array(
     pg_catalog.jsonb_build_object('resource','concepts','id',v_after.id,'version',v_after.version)),
   'concept',pg_catalog.to_jsonb(v_after));
  if v_op='merge' then v_result:=v_result||
   pg_catalog.jsonb_build_object('impact',v_impact,'mergedId',v_concept.id);end if;
 end if;
 insert into public.command_receipts(user_id,operation_id,resource,result)
  values(v_owner,v_op_id,'concepts',v_result||pg_catalog.jsonb_build_object('_request',p));
 return v_result;
end
$command$;
grant execute on function public.concepts_command(jsonb) to authenticated,service_role;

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
