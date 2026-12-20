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
      select 1 from public.checkpoint_sources saved where saved.user_id=new.user_id
       and saved.checkpoint_id=new.checkpoint_id and saved.source_id=new.source_id and to_jsonb(saved)=c.old
     )))
  ) then return new; end if;
  raise exception 'Checkpoint source must belong to the same project and owner';
 end if;
 return new;
end $$;
create constraint trigger bug2103_checkpoint_source_project_complete
 after insert or update on public.checkpoint_sources deferrable initially deferred
 for each row execute function public.lemma_checkpoint_source_project();

-- Retain the deployed v3 calculation only to verify prior wire keys and stored rows.
-- N239 + BUG1812 integration: preserve written pair equivalences without case folding
-- or a 32-bit identity collision. The old wire key remains available for safe reuse.
create function public.bug2103_item_identity_v3(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $identity$
declare
 source text collate pg_catalog."C":=pg_catalog.translate(pg_catalog.normalize(p_text,'NFC'),
  U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  pg_catalog.repeat(' ',24));
 parts text[]; token text; token_at int; next_at int:=1;
 opener int:=0; braces int; commas int; kept int[]:='{}';
 result text:=''; cursor_at int:=1;
begin
 -- Reuse BUG1812's pinned keyword/Unicode decision. This scan only recovers the
 -- delimiter offsets, before layout is removed, when that decision keeps pairs.
 if public.lemma_item_delimiter_shape(source) is not null then
  for parts in select pg_catalog.regexp_matches(source,$tokens$(.*?)(\\[\\,]|[\[\]()\{\},])$tokens$,'gs') loop
   token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
   next_at:=token_at+pg_catalog.char_length(token);
   if token in ('(','[') then
    opener:=token_at; braces:=0; commas:=0;
   elsif opener>0 then
    if token='{' then braces:=braces+1;
    elsif token='}' and braces>0 then braces:=braces-1;
    elsif braces=0 then
     if token=',' then commas:=commas+1;
     elsif token in (')',']') then
      if commas=1 then kept:=kept||array[opener,token_at]; end if;
      opener:=0;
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
revoke all on function public.bug2103_item_identity_v3(text) from public,anon,authenticated;
grant execute on function public.bug2103_item_identity_v3(text) to service_role;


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
 parent_openers int[]:='{}'; parent_braces int[]:='{}'; parent_commas int[]:='{}'; parent_nested boolean[]:='{}'; depth int:=0;
 has_nested boolean:=false; nested_pair boolean:=false;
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
     depth:=depth+1; parent_openers[depth]:=opener; parent_braces[depth]:=braces; parent_commas[depth]:=commas; parent_nested[depth]:=true;
    end if;
    opener:=token_at; braces:=0; commas:=0; has_nested:=false;
   elsif opener>0 then
    if token='{' then braces:=braces+1;
    elsif token='}' and braces>0 then braces:=braces-1;
    elsif braces=0 then
     if token=',' then commas:=commas+1;
     elsif token in (')',']') then
      if commas=1 then kept:=kept||array[opener,token_at]; nested_pair:=nested_pair or has_nested; end if;
      if depth>0 then
       opener:=parent_openers[depth]; braces:=parent_braces[depth]; commas:=parent_commas[depth]; has_nested:=parent_nested[depth]; depth:=depth-1;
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
 return (case when nested_pair then 'v4-' else 'v3-' end)||pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(result,'UTF8')),'hex'),36);
end $identity$;


-- Typed attempt writer, called only inside save_progress's existing atomic owner transaction.
create or replace function public.atlas_store_attempt(u uuid,p_project uuid,p_session uuid,p_checkpoint uuid,p_event bigint,e jsonb) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare a jsonb:=coalesce(e->'attempt','{}');st jsonb;t jsonb;cid uuid;i uuid;aid bigint;v_facet text;v_role text;v_kind text;v_outcome text;dedup text;ids uuid[];v_conf real;hint int;v_subject uuid;v_level text;item_text text;strong_fp text;historical_fp text;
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
  historical_fp:=public.bug2103_item_identity_v3(item_text);
  -- A legacy slot is only reusable when its saved mathematical text agrees.
  -- Preserve existing IDs and histories; never rewrite a case-folded row.
  select item.id into i from public.items item
   where item.user_id=u and (item.fingerprint in (strong_fp,historical_fp) or item.fingerprint~'^[0-9a-f]{32}$')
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

-- Validate historical strong slots by content, including prior nested-interval keys.
-- Preserve the N246 RPC signature, grants, event validation, and transaction boundary.
create or replace function public.save_progress(p_user_id uuid,p_project_id uuid,p_session_id uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
 session_row public.sessions; checkpoint_row public.checkpoints; event_row jsonb; event_checkpoint uuid;
 owner_settings public.settings; today date; new_level int; next_days int; event_count int:=0; next_step int;
 exam_ctx jsonb; learning_ctx jsonb;
 requested_fp text; legacy_fp text; paired_fp text; item_fp text; item_shape text; strong_fp text; exact_fp text;
 v_flag boolean; v_event_id bigint; v_concept uuid; v_level text; v_ekind text; v_conf real; v_cands int; v_subject uuid; v_recall boolean; v_minutes numeric; v_items boolean; v_item uuid; v_atlas boolean;
begin
 if p_user_id is null then raise exception 'Owner is required'; end if;
 if auth.uid() is not null and auth.uid() is distinct from p_user_id then raise exception 'Owner mismatch'; end if;
 if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Progress must be an object'; end if;
 if exists(select 1 from jsonb_object_keys(p_payload) field where field not in ('step','events','misconception','resolved','next_question')) then raise exception 'Unknown progress field'; end if;
 perform 1 from public.projects where id=p_project_id and user_id=p_user_id for update;
 if not found then raise exception 'Project not found for owner'; end if;
 select * into session_row from public.sessions where id=p_session_id and project_id=p_project_id and user_id=p_user_id for update;
 if not found then raise exception 'Session not found for project and owner'; end if;
 if session_row.state<>'open' then raise exception 'Session is already ended'; end if;
 select * into strict owner_settings from public.settings where user_id=p_user_id;
 today:=((now() at time zone owner_settings.time_zone)-make_interval(hours=>owner_settings.rollover_hour))::date;
 v_atlas:=owner_settings.atlas_migrated_at is not null;
 v_flag:=v_atlas or public.lemma_flag(p_user_id,'recheck_v2'); v_items:=public.lemma_flag(p_user_id,'items');
 if p_payload ? 'events' and (jsonb_typeof(p_payload->'events') is distinct from 'array' or jsonb_array_length(p_payload->'events')>10) then raise exception 'At most 10 events are allowed'; end if;
 -- Only a structured attempt needs the migration; `concepts` on an explanation is ignored until then (the legacy writer never read it), so a save is never lost to it.
 if not v_atlas and exists(select 1 from jsonb_array_elements(coalesce(p_payload->'events','[]')) x where jsonb_typeof(x)='object' and x?'attempt') then raise exception 'Atlas v2 not migrated';end if;
 if p_payload ? 'step' then
  if jsonb_typeof(p_payload->'step') is distinct from 'number' or (p_payload->>'step') !~ '^[1-8]$' then raise exception 'Step must be an integer from 1 to 8'; end if;
  next_step:=(p_payload->>'step')::int;
  select * into checkpoint_row from public.checkpoints where id=session_row.checkpoint_id and project_id=p_project_id and user_id=p_user_id for update;
  if not found then raise exception 'A step needs the session checkpoint'; end if;
  if next_step>jsonb_array_length(checkpoint_row.steps) then raise exception 'Step exceeds checkpoint length'; end if;
  update public.checkpoints set current_step=next_step where id=checkpoint_row.id and user_id=p_user_id;
 end if;
 for event_row in select jsonb_array_elements(coalesce(p_payload->'events','[]')) loop
  if jsonb_typeof(event_row) is distinct from 'object' or (event_row->>'kind') is null or event_row->>'kind' not in ('pretest','attempt','hint','explanation','evidence','recheck','note') then raise exception 'Invalid event kind'; end if;
  if event_row ? 'level' and event_row->>'level' not in ('recall','use','understand','transfer') then raise exception 'Invalid level'; end if;
  if event_row ? 'role' and event_row->>'role' not in ('primary','secondary','used') then raise exception 'Invalid role'; end if;
  if event_row ? 'novelty' and event_row->>'novelty' not in ('novel','familiar','seen_solution','self_reported') then raise exception 'Invalid novelty'; end if;
  if event_row ? 'recall' and jsonb_typeof(event_row->'recall') is distinct from 'boolean' then raise exception 'recall must be true or false'; end if;
  if event_row ? 'concept' and (jsonb_typeof(event_row->'concept') is distinct from 'string' or char_length(event_row->>'concept') not between 1 and 60) then raise exception 'Invalid concept'; end if;
  if jsonb_typeof(event_row->'text') is distinct from 'string' or char_length(event_row->>'text') not between 1 and 600 then raise exception 'Event text must be 1 to 600 characters'; end if;
  exam_ctx:='{}';
  if event_row?'exam' then
   exam_ctx:=public.lemma_exam_event_context(p_user_id,p_project_id,event_row->'exam');
  end if;
  if exam_ctx<>'{}' and event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated'
     and event_row#>'{exam,criterion_met}' is distinct from 'true'::jsonb then
   raise exception 'An exam probe does not demonstrate a checkpoint; record an attempt or explicitly confirm criterion_met' using errcode='22023';
  end if;
  if event_row ? 'checkpoint' then
   select id into event_checkpoint from public.checkpoints where code=event_row->>'checkpoint' and project_id=p_project_id and user_id=p_user_id;
   if not found then raise exception 'Unknown checkpoint: %',event_row->>'checkpoint'; end if;
  else event_checkpoint:=session_row.checkpoint_id; end if;
  -- Revalidate the session checkpoint as well; UUID ownership alone is insufficient.
  if event_checkpoint is not null then
   select * into checkpoint_row from public.checkpoints where id=event_checkpoint and project_id=p_project_id and user_id=p_user_id for update;
   if not found then raise exception 'Checkpoint does not belong to the session project'; end if;
  elsif event_row->>'kind' in ('evidence','recheck') and not v_flag then raise exception 'Evidence and rechecks need a checkpoint'; end if;
  learning_ctx:=case when exam_ctx<>'{}' then exam_ctx
    when event_row->>'outcome' is not null and event_row->>'kind' in ('pretest','attempt','evidence','recheck','explanation')
      then '{"mode":"study"}'::jsonb end;
  if learning_ctx is not null then
   learning_ctx:=learning_ctx||jsonb_strip_nulls(jsonb_build_object('novelty',event_row->>'novelty'));
  end if;
  insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome,hint_level,learning_context)
   values(p_user_id,p_session_id,event_checkpoint,event_row->>'kind',event_row->>'text',event_row->>'outcome',
    (event_row->>'hint_level')::smallint,learning_ctx)
   returning id into v_event_id;
  event_count:=event_count+1;
  -- N169: a graded event with an outcome is also one evidence row (never invented: a concept that cannot be resolved stays NULL).
  if v_atlas then
   perform public.atlas_store_attempt(p_user_id,p_project_id,p_session_id,event_checkpoint,v_event_id,event_row);
  end if;
  if ((v_flag and not v_atlas) or exam_ctx<>'{}') and event_row->>'kind' in ('pretest','attempt','evidence','recheck','explanation') and event_row->>'outcome' is not null then
   v_recall:=coalesce((event_row->>'recall')::boolean,false); v_concept:=null; v_conf:=1;
   select p.subject_id into v_subject from public.projects p where p.id=p_project_id and p.user_id=p_user_id;
   if event_row ? 'concept' then
    select c.id into v_concept from public.concepts c where c.user_id=p_user_id and (c.id::text=event_row->>'concept' or c.slug=event_row->>'concept')
     order by (c.subject_id is not distinct from v_subject) desc,c.id limit 1;
    if v_concept is null then raise exception 'Unknown concept: %',event_row->>'concept'; end if;
   elsif event_checkpoint is not null then
    select count(*) into v_cands from public.checkpoint_concepts cc where cc.user_id=p_user_id and cc.checkpoint_id=event_checkpoint;
    if v_cands=1 then
     select cc.concept_id into v_concept from public.checkpoint_concepts cc where cc.user_id=p_user_id and cc.checkpoint_id=event_checkpoint; v_conf:=0.7;
    end if;
   end if;
   v_level:=coalesce(event_row->>'level',case when v_recall or event_row->>'kind'='pretest' then 'recall'
     when event_row->>'kind'='explanation' then 'understand' else 'use' end);
   v_ekind:=case when v_recall then 'recall' else event_row->>'kind' end;
   v_minutes:=extract(epoch from (now()-session_row.started_at))/60;
   v_item:=null;
   requested_fp:=event_row->>'fp';
   legacy_fp:=case when jsonb_typeof(event_row->'item')='string' and jsonb_typeof(event_row->'fp')='string'
     and char_length(requested_fp) between 3 and 40
     then pg_catalog.substring(requested_fp,'^v2-([a-z0-9]+-[a-z0-9]+)-[a-z0-9]+-[a-z0-9]+$') end;
   item_fp:=coalesce(legacy_fp,requested_fp);
   if v_items and not v_atlas and jsonb_typeof(event_row->'item')='string' and jsonb_typeof(event_row->'fp')='string' and char_length(requested_fp) between 3 and 40 then
    paired_fp:=null;
    if item_fp~'^[a-z0-9]+-[a-z0-9]+$' then
     legacy_fp:=item_fp;
     item_shape:=public.lemma_item_delimiter_shape(left(event_row->>'item',2000));
     -- Both connector versions resolve to the same key during a rolling deployment.
     paired_fp:='v2-'||pg_catalog.md5(legacy_fp||':'||coalesce(item_shape,''));
     perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma:item:'||p_user_id::text||':'||legacy_fp,0));
     select i.fingerprint into item_fp from public.items i
      where i.user_id=p_user_id and i.fingerprint=paired_fp for update;
     item_fp:=coalesce(item_fp,legacy_fp);
    end if;
    -- The digest is derived again in SQL: a caller cannot forge an identity to
    -- attach its attempt to another question. The compatibility key is only a
    -- lookup hint; reusing that slot also requires the exact canonical content.
    strong_fp:=public.n239_item_identity(event_row->>'item');
    if event_row ? 'item_identity' and event_row->>'item_identity' is distinct from strong_fp
     and event_row->>'item_identity' is distinct from public.bug2103_item_identity_v3(event_row->>'item') then
     raise exception 'Item identity does not match the posed question';
    end if;
    exact_fp:=null;
    select i.fingerprint into exact_fp from public.items i
     where i.user_id=p_user_id and i.fingerprint=strong_fp
      and public.n239_item_identity(i.text)=strong_fp for update;
    if event_row ? 'item_identity' and exact_fp is null then
     select i.fingerprint into exact_fp from public.items i
      where i.user_id=p_user_id and i.fingerprint in (legacy_fp,paired_fp,public.bug2103_item_identity_v3(event_row->>'item'))
       and public.n239_item_identity(i.text)=strong_fp
      order by (i.fingerprint=legacy_fp) desc limit 1 for update;
    end if;
    if exact_fp is not null or event_row ? 'item_identity' then
     item_fp:=coalesce(exact_fp,strong_fp);
     -- An exact match has already been established, including any legacy row.
     paired_fp:=null;
    end if;
    loop
     insert into public.items(user_id,origin,text,concept_tags,fingerprint,created_by)
      values(p_user_id,'tutor_generated',left(event_row->>'item',2000),
       case when v_concept is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('concept_id',v_concept,'level',v_level,'role',coalesce(event_row->>'role','primary'))) end,
       item_fp,'tutor')
      on conflict(user_id,fingerprint) do update set fingerprint=excluded.fingerprint
      where paired_fp is null or item_fp=paired_fp or
       (public.lemma_item_delimiter_shape(items.text) collate pg_catalog."C") is not distinct from item_shape
      returning id into v_item;
     exit when found;
     -- The legacy slot holds a different delimiter shape. The second upsert uses its own key.
     item_fp:=paired_fp;
    end loop;
   end if;
   insert into public.evidence(user_id,occurred_at,session_id,session_event_id,project_id,checkpoint_id,concept_id,item_id,level,role,outcome,hint_level,novelty,kind,origin,confidence,ctx)
    values(p_user_id,now(),p_session_id,v_event_id,p_project_id,event_checkpoint,v_concept,v_item,v_level,coalesce(event_row->>'role','primary'),
     case event_row->>'outcome' when 'demonstrated' then 'pass' when 'failed' then 'fail' else 'partial' end,
     coalesce((event_row->>'hint_level')::smallint,0),coalesce(event_row->>'novelty','novel'),v_ekind,'tutor',v_conf,
     jsonb_strip_nulls(jsonb_build_object('minutes_into_session',round(v_minutes),'local_hour',extract(hour from (now() at time zone owner_settings.time_zone)),'item',left(event_row->>'item',200),'fp',item_fp))||exam_ctx);
  end if;
  if event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated' and v_flag then
   -- recheck_v2: demonstrating a checkpoint never schedules a recheck; only evidence does.
   update public.checkpoints set status='demonstrated',demonstrated_at=now(),current_step=jsonb_array_length(steps),self_reported=false
    where id=event_checkpoint and user_id=p_user_id;
  elsif v_flag then
   null;
  elsif event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated' then
   update public.checkpoints set status='demonstrated',demonstrated_at=now(),current_step=jsonb_array_length(steps),
    recheck_level=0,recheck_due=today+3,needs_revisit=false where id=event_checkpoint and user_id=p_user_id;
  elsif event_row->>'kind'='recheck' then
   if checkpoint_row.status<>'demonstrated' then raise exception 'Only demonstrated checkpoints can be rechecked'; end if;
   if event_row->>'outcome'='demonstrated' then
    new_level:=least(4,checkpoint_row.recheck_level+1);
    next_days:=case new_level when 1 then 10 when 2 then 30 when 3 then 90 else null end;
    update public.checkpoints set recheck_level=new_level,recheck_due=today+next_days where id=event_checkpoint and user_id=p_user_id;
   elsif event_row->>'outcome' in ('partial','failed') then
    update public.checkpoints set needs_revisit=true,recheck_level=0,recheck_due=today+1 where id=event_checkpoint and user_id=p_user_id;
   else raise exception 'A recheck needs an outcome'; end if;
  end if;
 end loop;
 if p_payload ? 'misconception' then
  if jsonb_typeof(p_payload->'misconception') is distinct from 'string' or char_length(p_payload->>'misconception') not between 1 and 120 then raise exception 'Misconception must be 1 to 120 characters'; end if;
  insert into public.misconceptions(user_id,project_id,label) values(p_user_id,p_project_id,p_payload->>'misconception')
   on conflict(project_id,(lower(label))) do update set times=misconceptions.times+1,last_seen_at=now(),resolved_at=null;
  insert into public.session_events(user_id,session_id,checkpoint_id,kind,body)
   values(p_user_id,p_session_id,session_row.checkpoint_id,'misconception',p_payload->>'misconception');
  event_count:=event_count+1;
 end if;
 if p_payload ? 'resolved' then
  if jsonb_typeof(p_payload->'resolved') is distinct from 'string' or char_length(p_payload->>'resolved') not between 1 and 120 then raise exception 'Resolved label must be 1 to 120 characters'; end if;
  update public.misconceptions set resolved_at=now() where user_id=p_user_id and project_id=p_project_id and lower(label)=lower(p_payload->>'resolved');
 end if;
 if p_payload ? 'next_question' and (jsonb_typeof(p_payload->'next_question') is distinct from 'string' or char_length(p_payload->>'next_question')>300) then raise exception 'Next question must be at most 300 characters'; end if;
 update public.sessions set resume_step=coalesce(next_step,resume_step),resume_question=case when p_payload ? 'next_question' then p_payload->>'next_question' else resume_question end,
  last_activity_at=now() where id=p_session_id and project_id=p_project_id and user_id=p_user_id;
 update public.projects set last_activity_at=now() where id=p_project_id and user_id=p_user_id;
 return jsonb_build_object('step',coalesce(next_step,session_row.resume_step),'events',event_count);
end $$;
