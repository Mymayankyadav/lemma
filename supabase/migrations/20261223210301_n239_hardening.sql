-- BUG2103: cited-book journals include checkpoint citations.
insert into public.lemma_undo_tables(table_name) values('checkpoint_sources') on conflict do nothing;

-- Cascades journal a citation after its parent; Undo therefore inserts that
-- citation before restoring the source. Only an exact protected inverse may
-- defer the project check, and the completed transaction must still pass it.
create or replace function public.lemma_checkpoint_source_project() returns trigger
language plpgsql security invoker set search_path='' as $$
declare cp_project uuid; source_project uuid; snapshot public.checkpoint_sources:=new;
begin
 if tg_when='AFTER' and not exists(
  select 1 from public.checkpoint_sources c where c.user_id=new.user_id
   and c.checkpoint_id=new.checkpoint_id and c.source_id=new.source_id
 ) then return new; end if;
 select project_id into cp_project from public.checkpoints where id=new.checkpoint_id and user_id=new.user_id;
 select project_id into source_project from public.sources where id=new.source_id and user_id=new.user_id;
 if cp_project is null or source_project is null or cp_project<>source_project then
  if tg_when='BEFORE' and tg_op='INSERT' and exists(
   select 1 from public.actions inverse
   join public.actions original on original.no=inverse.undoes and original.user_id=inverse.user_id
   join public.action_changes c on c.action_no=original.no and c.table_name='checkpoint_sources' and c.op='delete'
   where inverse.txid=txid_current() and inverse.user_id=new.user_id and original.undone_by is null
    and c.row_pk=jsonb_build_object('checkpoint_id',new.checkpoint_id,'source_id',new.source_id)
    and (jsonb_populate_record(null::public.checkpoint_sources,c.old) is not distinct from snapshot
     -- Restoring the legacy checkpoint.source_id also performs a no-op upsert
     -- of this exact citation, with a new default created_at that is discarded.
     or (to_jsonb(snapshot)-'created_at'=c.old-'created_at' and exists(
      select 1 from public.checkpoint_sources saved where to_jsonb(saved)=c.old
     )))
  ) then return new; end if;
  raise exception 'Checkpoint source must belong to the same project and owner';
 end if;
 return new;
end $$;
create constraint trigger bug2103_checkpoint_source_project_complete
 after insert or update on public.checkpoint_sources deferrable initially deferred
 for each row execute function public.lemma_checkpoint_source_project();

-- N239 + BUG1812 integration: preserve written pair equivalences without case folding
-- or a 32-bit identity collision. The old wire key remains available for safe reuse.
create or replace function public.n239_item_identity(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $identity$
declare
 source text collate pg_catalog."C":=pg_catalog.translate(pg_catalog.normalize(p_text,'NFC'),
  U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  pg_catalog.repeat(' ',24));
 parts text[]; token text; token_at int; next_at int:=1;
 opener int:=0; braces int; commas int; kept int[]:='{}';
 parent_openers int[]:='{}'; parent_braces int[]:='{}'; parent_commas int[]:='{}'; depth int:=0;
 result text:=''; cursor_at int:=1;
begin
 -- Probe with a simple pair to reuse BUG1812's pinned keyword/Unicode override
 -- even when every real endpoint contains nested calls. Legacy wire keys stay unchanged.
 if public.lemma_item_delimiter_shape(source||' [0,1]') is not null then
  for parts in select pg_catalog.regexp_matches(source,$tokens$(.*?)(\\[\\,]|[\[\]()\{\},])$tokens$,'gs') loop
   token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
   next_at:=token_at+pg_catalog.char_length(token);
   if token in ('(','[') then
    if opener>0 then
     depth:=depth+1; parent_openers[depth]:=opener; parent_braces[depth]:=braces; parent_commas[depth]:=commas;
    end if;
    opener:=token_at; braces:=0; commas:=0;
   elsif opener>0 then
    if token='{' then braces:=braces+1;
    elsif token='}' and braces>0 then braces:=braces-1;
    elsif braces=0 then
     if token=',' then commas:=commas+1;
     elsif token in (')',']') then
      if commas=1 then kept:=kept||array[opener,token_at]; end if;
      if depth>0 then
       opener:=parent_openers[depth]; braces:=parent_braces[depth]; commas:=parent_commas[depth]; depth:=depth-1;
      else opener:=0; end if;
     end if;
    end if;
   end if;
  end loop;
 end if;
 next_at:=1;
 for parts in select pg_catalog.regexp_matches(source,$layout$(.*?)(\\(?:(?:left|right|quad)(?![A-Za-z])|[,;!])|[$\[\]()])$layout$,'gs') loop
  token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
  next_at:=token_at+pg_catalog.char_length(token);
  result:=result||parts[1];
  if token in ('(','[') then result:=result||case when token_at=any(kept) then token else '(' end;
  elsif token in (')',']') then result:=result||case when token_at=any(kept) then token else ')' end;
  else result:=result||' '; end if;
  cursor_at:=next_at;
 end loop;
 result:=result||pg_catalog.substr(source,cursor_at);
 result:=pg_catalog.regexp_replace(result,$spaces$ *([\[\]()\{\},]) *$spaces$,E'\\1','g');
 result:=pg_catalog.btrim(pg_catalog.regexp_replace(result,' +',' ','g'));
 return 'v3-'||pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(result,'UTF8')),'hex'),36);
end $identity$;


-- Typed attempt writer, called only inside save_progress's existing atomic owner transaction.
create or replace function public.atlas_store_attempt(u uuid,p_project uuid,p_session uuid,p_checkpoint uuid,p_event bigint,e jsonb) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare a jsonb:=coalesce(e->'attempt','{}');st jsonb;t jsonb;cid uuid;i uuid;aid bigint;v_facet text;v_role text;v_kind text;v_outcome text;dedup text;ids uuid[];v_conf real;hint int;v_subject uuid;v_level text;item_text text;strong_fp text;
begin
 if coalesce(current_setting('role',true),'')<>'service_role' then raise exception 'Service role required';end if;
 if not exists(select 1 from public.sessions where user_id=u and id=p_session and project_id=p_project and state='open') then raise exception 'Owner session mismatch';end if;
 if not exists(select 1 from public.settings where user_id=u and atlas_migrated_at is not null) then raise exception 'Atlas v2 not migrated';end if;
 if p_checkpoint is not null and not exists(select 1 from public.checkpoints where user_id=u and id=p_checkpoint and project_id=p_project) then raise exception 'Checkpoint ownership mismatch';end if;
 -- A slug is resolved inside the project's own subject first, as the legacy writer does; the same slug in another subject is never picked over it.
 select subject_id into v_subject from public.projects where id=p_project and user_id=u;
 if e->>'kind'='explanation' then
  for t in select value from jsonb_array_elements(coalesce(e->'concepts',case when e?'concept' then jsonb_build_array(e->>'concept') else '[]'::jsonb end)) loop
   select c.id into cid from public.concepts c where c.user_id=u and (c.id::text=t#>>'{}' or c.slug=t#>>'{}') order by (c.subject_id is not distinct from v_subject) desc,c.id limit 1;
   if cid is null then raise exception 'Unknown instruction concept';end if;
   insert into public.instruction_events(user_id,occurred_at,session_id,concept_id,origin,source_key) values(u,now(),p_session,cid,'tutor','event:'||p_event||':'||cid);
  end loop;
  -- A graded explanation is also evidence, as in the legacy writer.
  if not e?'attempt' and e->>'outcome' is null then return null;end if;
 end if;
 if not e?'attempt' and (e->>'outcome' is null or e->>'kind' not in ('pretest','attempt','evidence','recheck','explanation')) then return null;end if;
 if jsonb_typeof(a)<>'object' then raise exception 'attempt must be an object';end if;
 v_kind:=coalesce(a->>'kind',case when coalesce((e->>'recall')::boolean,false) then 'recall' else case e->>'kind' when 'pretest' then 'prepare' when 'recheck' then 'recheck' else 'legacy' end end);
 v_outcome:=case e->>'outcome' when 'demonstrated' then 'pass' when 'failed' then 'fail' when 'partial' then 'partial' end;
 ids:=array(select jsonb_array_elements_text(coalesce(a->'cued','[]'))::uuid);
 if exists(select 1 from unnest(ids) x where not exists(select 1 from public.concepts where user_id=u and id=x)) then raise exception 'Unknown cue concept';end if;
 if a?'item' and (a->>'item')~'^[0-9a-fA-F-]{36}$' then
  select id into i from public.items where user_id=u and id=(a->>'item')::uuid;if i is null then raise exception 'Unknown item';end if;
 elsif length(coalesce(a->>'item',e->>'item'))>0 then
  item_text:=coalesce(a->>'item',e->>'item');
  strong_fp:=public.n239_item_identity(item_text);
  -- A legacy slot is only reusable when its saved mathematical text agrees.
  -- Preserve existing IDs and histories; never rewrite a case-folded row.
  select item.id into i from public.items item
   where item.user_id=u and (item.fingerprint=strong_fp or item.fingerprint~'^[0-9a-f]{32}$')
    and public.n239_item_identity(item.text)=strong_fp
   order by (item.fingerprint=strong_fp) desc,item.id limit 1 for update;
  if i is null then
   insert into public.items(user_id,origin,text,fingerprint,cued,item_kind,created_by)
    values(u,'tutor_generated',left(item_text,2000),strong_fp,ids,v_kind,'tutor')
    on conflict(user_id,fingerprint) do update set fingerprint=excluded.fingerprint returning id into i;
  end if;
 end if;
 -- Same-save duplicates merge inside the transaction; separate saves are independent observations.
 -- The text of the event is part of the key: three different questions on one concept in one save are three attempts; the same event repeated is one.
 dedup:=md5(jsonb_build_array(txid_current(),p_session,date_trunc('second',now()),case when e?'attempt' then a||jsonb_build_object('text',e->>'text','kind',e->>'kind') else e-'fp' end)::text);
 select id into aid from public.attempts where user_id=u and context->>'save_key'=dedup;
 if aid is not null then return aid;end if;
 insert into public.attempts(user_id,occurred_at,session_id,session_event_id,project_id,checkpoint_id,item_id,item_kind,cued,context,confidence_before,minutes,furthest_stage,legacy_outcome,plan_score,grader,origin,weight)
 values(u,now(),p_session,p_event,p_project,p_checkpoint,i,v_kind,ids,jsonb_build_object('save_key',dedup,'options',a->'options','novelty',coalesce(e->>'novelty','novel')),(a->>'confidence_before')::real,(a->>'minutes')::real,
  a->>'furthest_stage',case when e?'attempt' then null else v_outcome end,(a->>'plan_score')::smallint,'tutor','tutor',case coalesce(e->>'novelty','novel') when 'familiar' then .5 when 'seen_solution' then .2 when 'self_reported' then .2 else 1 end) returning id into aid;
 if e?'attempt' then
  if jsonb_typeof(a->'stages') is distinct from 'array' or jsonb_array_length(a->'stages')>4 then raise exception 'attempt.stages must contain at most four stages';end if;
  for st in select value from jsonb_array_elements(a->'stages') loop
   if st->>'stage' not in ('U','S','E','C') or st->>'result' not in ('ok','fail','not_reached') then raise exception 'Invalid stage';end if;
   if jsonb_typeof(st->'tags') is distinct from 'array' or jsonb_array_length(st->'tags') not between 1 and 12 then raise exception 'Stage needs 1–12 tags';end if;
   hint:=coalesce((st->>'hint')::int,0);if hint not between 0 and 4 then raise exception 'Invalid hint';end if;
   for t in select value from jsonb_array_elements(st->'tags') loop
    select c.id into cid from public.concepts c where c.user_id=u and (c.id::text=coalesce(t->>'concept',t->>'concept_id') or c.slug=coalesce(t->>'concept',t->>'concept_id')) order by (c.subject_id is not distinct from v_subject) desc,c.id limit 1;
    if cid is null then raise exception 'Unknown attempt concept';end if;
    v_facet:=t->>'facet';v_role:=coalesce(t->>'role','target');v_conf:=coalesce((t->>'confidence')::real,1);
    insert into public.attempt_tags(user_id,attempt_id,concept_id,facet,role,stage,result,hint_level,error_tag,confidence,demand)
     values(u,aid,cid,v_facet,v_role,st->>'stage',st->>'result',hint,case when st->'error'->>'concept' in (cid::text,t->>'concept') then st->'error'->>'tag' end,v_conf,case when v_role='incidental' then -1 else 0 end);
   end loop;
  end loop;
 else
  if e?'concept' then
   select c.id into cid from public.concepts c where c.user_id=u and (c.id::text=e->>'concept' or c.slug=e->>'concept') order by (c.subject_id is not distinct from v_subject) desc,c.id limit 1;
   if cid is null then raise exception 'Unknown concept: %',e->>'concept';end if;
  end if;
  if cid is null and p_checkpoint is not null then select case when count(*)=1 then (array_agg(concept_id))[1] end into cid from public.checkpoint_concepts where user_id=u and checkpoint_id=p_checkpoint;end if;
  if cid is not null then insert into public.attempt_tags(user_id,attempt_id,concept_id,facet,role,hint_level)
   values(u,aid,cid,coalesce(e->>'level',case when coalesce((e->>'recall')::boolean,false) or e->>'kind'='pretest' then 'recall' when e->>'kind'='explanation' then 'understand' else 'use' end),case coalesce(e->>'role','primary') when 'primary' then 'target' when 'secondary' then 'required' else 'incidental' end,coalesce((e->>'hint_level')::smallint,0));end if;
 end if;
 return aid;
end $fn$;
