-- N239 + BUG1812 integration: preserve written pair equivalences without case folding
-- or a 32-bit identity collision. The old wire key remains available for safe reuse.
create function public.n239_item_identity(p_text text) returns text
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
revoke all on function public.n239_item_identity(text) from public,anon,authenticated;
grant execute on function public.n239_item_identity(text) to service_role;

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
    if event_row ? 'item_identity' and event_row->>'item_identity' is distinct from strong_fp then
     raise exception 'Item identity does not match the posed question';
    end if;
    exact_fp:=null;
    select i.fingerprint into exact_fp from public.items i
     where i.user_id=p_user_id and i.fingerprint=strong_fp for update;
    if event_row ? 'item_identity' and exact_fp is null then
     select i.fingerprint into exact_fp from public.items i
      where i.user_id=p_user_id and i.fingerprint in (legacy_fp,paired_fp)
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
