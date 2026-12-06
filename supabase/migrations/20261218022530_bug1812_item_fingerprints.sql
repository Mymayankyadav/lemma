-- BUG1812: retain literal square endpoints when a pair denotes an interval.
-- The legacy fingerprint still represents every other token, including the connector's case folding.
create function public.lemma_item_delimiter_shape(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $normalize$
declare
 -- Match the connector's ASCII context case folding and JavaScript whitespace.
 source text collate pg_catalog."C":=pg_catalog.translate(p_text,
  U&'ABCDEFGHIJKLMNOPQRSTUVWXYZ\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  'abcdefghijklmnopqrstuvwxyz'||pg_catalog.repeat(' ',24));
 context_layout constant text:=$layout$\\(?:(?:text|textrm|textnormal|mbox) *\{|(?:left|right|bigg?[lr]?|quad|qquad)(?![a-z])|[,;!()[\]])|[ ${}"'`]$layout$;
 numeric_factor constant text:=$number$(?:[0-9.+*/^ π−-]|\\(?:[dt]?frac|sqrt|pi|cdot|times)(?![a-z]))*$number$;
 scalar_factor constant text:=$scalar$[0-9π]|\\pi(?![a-z])$scalar$;
 interval_label constant text:=$label$(?:^|[^a-z0-9_])interval(s?)(?![a-z0-9_]) *(?:[:=]|[a-z] *=)? *($label$||numeric_factor||')$';
 membership constant text:=$member$(?:(∈|∉|\\(?:in|notin)(?![a-z]))|(?:^|[^a-z0-9_])(?:in(?:side)?|belongs? to|(?:an? )?element of)(?![a-z0-9_])) *(?:: *)?($member$||numeric_factor||'|[a-z]) *$';
 number_domain constant text:=$domain$(?:(?:positive|negative|non[- ]?negative|non[- ]?positive|even|odd|prime|real|natural|whole|rational) +){0,2}(?:numbers?|integers?|rationals?)$domain$;
 quantifier constant text:='(?:all(?: +the)?|any|each|every|which|what)';
 member_term constant text:=$term$(?:[+−-]?(?:[0-9]+(?:[.,][0-9]+)?|π)|zero|one|two|three|four|five|six|seven|eight|nine|ten|(?:[a-z](?:_?[0-9]+)?|\\[a-z]+)(?: *\([^!?;]*\))?|$term$||number_domain||')';
 member_subject constant text:=$subject$(?:^|[^a-z0-9_])(?:(?:is|are|do(?:es)?|find|choose|select|list|give|identify|count|enumerate|determine) +(?:(?:$subject$||quantifier||
  $subject$|the|an?) +)?(?:(?:real +)?(?:number|point|value) +)?$subject$||member_term||$subject$(?: +(?:contained|included))?|$subject$||member_term||
  $subject$ +(?:is|are|lies?|falls?|(?:is|are) +(?:contained|included))|$subject$||quantifier||' +'||number_domain||') *$';
 fronted_membership constant text:=$member$(?:^|[.!?;:]) *(?:in|inside) *$$member$;
 inclusion_question constant text:=$question$^ *[,;:]? *(?:is|are) +(?:(?:the|an?) +)?(?:(?:real +)?(?:number|point|value) +)?$question$||member_term||
  $question$ +(?:included|contained)(?= *(?:$|[.!?]))$question$;
 standalone constant text:=$standalone$(?:^|[.,:;!?=]|(?:^|[^a-z0-9_])(?:that|whether|if|assuming|consider|is|are|be|show|prove|verify|determine|check|compare|for|take|from|to|find|give|does|do|can|will|write|express|rewrite|convert|represent|compute|calculate|evaluate|simplify)) *$$standalone$;
 interval_description constant text:=$description$(?:(?:an?|the) +)?(?:(?:half[- ]open|open|closed|bounded|unbounded|real|compact|connected) +)*intervals?$description$;
 topology_term constant text:='(?:compact|(?:path[- ])?connected|open|closed)';
 topology_property constant text:=topology_term||'(?: +(?:and|but) +(?:not +)?'||topology_term||
  $topology$)*(?= *(?:$|[.!?]|[,;:] *(?:$|(?:and|but|because|since|when)(?![a-z0-9_]))|(?:in|under|with respect to) +(?:(?:(?:the|a|its) +)?(?:(?:usual|standard|subspace|relative|euclidean|order|product) +)*topology|ℝ|\\mathbb +r|r|(?:the +)?real +line)(?![a-z0-9_])))$topology$;
 interval_or_topology constant text:='(?:'||interval_description||'|'||topology_property||')';
 interval_property constant text:=$property$^ *(?:(?:is|be|are|denotes?|represents?) +$property$||interval_or_topology||
  $property$|(?:in|as|to|into) +(?:interval|inequality) +notation|(?:as|to|into) +(?:(?:an?|the) +)?(?:(?:strict|compound) +)?inequalit(?:y|ies)|(?:contains?|includes?|excludes?) +(?:[+−-]?[0-9]+(?:[.,][0-9]+)?|zero|one|two))(?=$|[^a-z0-9_])$property$;
 copula constant text:=$copula$(?:^|[^a-z0-9_])(?:is|are) *$$copula$;
 bare_property constant text:='^ *'||interval_or_topology||'(?=$|[^a-z0-9_])';
 cover_prefix constant text:=$cover$(?:^|[^a-z0-9_])cover *$$cover$;
 cover_suffix constant text:=$cover$^ *with (?:the )?intervals?(?=$|[^a-z0-9_])$cover$;
 scaled_expression constant text:=$scaled$(?:^|[^a-z0-9_])(?:evaluate|compute|calculate|simplify) +([a-z]) *$$scaled$;
 scalar_assignment constant text:=$assignment$(?:^|[^a-z0-9_])(?:for|where|with|given|let) +([a-z]) *(?:=|be(?![a-z0-9_])) *($assignment$||numeric_factor||$assignment$)(?=$|[?!;,:]|\.(?: |$))$assignment$;
 set_operator constant text:=$operator$(?:∪|∩|∖|\\(?:cup|cap|setminus|smallsetminus)(?![a-z]))$operator$;
 set_start constant text:='^ *'||set_operator;
 set_suffix constant text:=set_start||$suffix$ *(?:[a-z] *= *)?(?=\[|\(|\\l(?:brack|paren)(?![a-z]))$suffix$;
 set_continuation constant text:='^ *'||set_operator||' *(?:[a-z] *= *)?$';
 set_relation constant text:=$relation$^ *(?:(?:intersects?|overlaps?)(?: +with)?|(?:is +)?disjoint from|(?:is +)?(?:an? +)?(?:subset|superset) of) +$relation$||interval_description||'(?=$|[^a-z0-9_])';
 round_close constant text:=$close$^ *(?:\)|\\rparen(?![a-z]))$close$;
 round_closers constant text:=$close$^(?: *(?:\)|\\rparen(?![a-z])))+$close$;
 list_continuation constant text:=$next$^ *(?:[,;] *(?:and +)?|and +|or +)? *(?:[a-z] *= *)?$$next$;
 set_type constant text:=$type$(?:(?:coordinate|ordered|finite) +)*(?:lists?|vectors?|points?|tuples?|pairs?|matrices|matrix|arrays?|sequences?)$type$;
 set_request constant text:=$request$(?:find|compute|calculate|evaluate|simplify|determine|compare|give|write|express|represent|is|are|does|do)$request$;
 typed_set_prefix constant text:=$prefix$(?:^|[.!?] *)(?:(?:given|using|consider|take|with) +(?:(?:the|these|those|both|two|three|four|several|[0-9]+) +)*$prefix$||set_type||
  $prefix$(?: +of +(?:(?:real|integer|ordered|finite|numeric) +){0,2}(?:numbers?|coordinates?|points?|values?|integers?)| +[a-z](?: *(?:,|and) +[a-z])*)?(?: *[.,;:] *| +)|(?:treat|interpret|regard|take|read|view|use) +(?:(?:both|these|the|two|given|following) +)*(?:pairs?|operands?|expressions?|objects?) +as +(?:(?:the|an?|two|both) +)?$prefix$||set_type||
  $prefix$(?: *[.!?;:] *| +))(?:(?:then|now) +)?$prefix$||set_request||' *$';
 typed_set_suffix constant text:=$suffix$^ *(?:(?:as|are|is)|, *treating +(?:(?:both|these|the) +)*(?:pairs?|operands?) +as) +(?:(?:the|an?|both|these|two) +)?$suffix$||set_type||'(?=$|[^a-z0-9_])';
 non_interval_label constant text:=$label$^ *(?:(?:is|are|as) +(?:(?:an?|the) +)?)?(?:coordinates?|points?|vectors?|tuples?|matrices|matrix|lists?|entries|entry)(?=$|[^a-z0-9_])$label$;
 indexed_relationship constant text:=$relation$^ *(?:contains?|includes?|excludes?) +(?:[^.!?;]|\.(?! ))* +(?:as|in|for) +(?:(?:its|the|an?) +)?(?:[a-z0-9_-]+ +){0,2}(?:coordinates?|components?|entries|entry)(?=$|[^a-z0-9_])$relation$;
 non_scalar_type constant text:='(?:matrix|array|table|sequence|list|tuple|vector|function|map(?:ping)?)';
 named_interval constant text:=$label$(?:^|[^a-z0-9_])$label$||non_scalar_type||
  $label$ +(?:(?:named|called) +)?(?:\\(?:operatorname|mathrm) *)?intervals? *$$label$;
 non_scalar_declaration constant text:=$label$(?:^|[^a-z0-9_])(?:$label$||non_scalar_type||
  $label$ +(?:(?:named|called) +)?([a-z])|([a-z]) +(?:is|be|as|denotes?|represents?) +(?:(?:an?|the) +)?$label$||non_scalar_type||
  $label$)(?=$|[^a-z0-9_])$label$;
 editorial_pair constant text:=$editorial$(?:^ *(?:chapter|exercise|problem|question|section|part) +(?:[0-9]+|[a-z])(?=$|[^a-z0-9_])|^ *please(?=$|[^a-z0-9_])|[,;] *please[.!? ]*$|^ *(?:show|explain|check|justify|give|include|state|provide) +(?:(?:your|the|a) +)?(?:work|reasoning|reasons?|justifications?|proofs?|answers?|solutions?)(?=$|[^a-z0-9_]))$editorial$;
 delimiter_tokens constant text:=$tokens$(.*?)(\\(?:[lr](?:angle|brace|brack|ceil|floor|group|paren|vert)(?![a-z])|[\[\](),;])|[\[\]()\{\},;])$tokens$;
 parts text[]; token text; opening text; open_at int; body_start int;
 offset_at int; after_token int:=1; depth int:=0; has_two_operands boolean;
 context_start int; context_depth int; wrapper_start int; wrapper_depth int; is_interval_group boolean;
 openers text[]:='{}'; positions int[]:='{}'; commas int[]:='{}'; semicolons int[]:='{}';
 interval_groups boolean[]:='{}';
 context_before text collate pg_catalog."C"; context_after text collate pg_catalog."C";
 context_between text collate pg_catalog."C"; member_at int;
 set_tail text collate pg_catalog."C"; set_token text; set_parts text[];
 operand_end int; operand_depth int; operand_closed boolean; has_set_type boolean;
 matches text[]; assigned text[]; interval_kind text; last_interval_kind text; last_interval_end int;
 has_interval boolean:=false; kept int[]:='{}'; marker int; words int; shape text:='';
begin
 -- Match intervalDelimiterOffsets in adaptive/items.ts. Each nested group counts its own separators.
 for parts in select pg_catalog.regexp_matches(source,delimiter_tokens,'gs')
 loop
  offset_at:=after_token+pg_catalog.char_length(parts[1]);
  token:=parts[2];
  after_token:=offset_at+pg_catalog.char_length(token);
  if token in ('(','[','{') or pg_catalog.left(token,2)='\l' then
   depth:=depth+1;
   openers[depth]:=token; positions[depth]:=offset_at; commas[depth]:=0; semicolons[depth]:=0;
   interval_groups[depth]:=false;
  elsif depth>0 then
   if token=',' then commas[depth]:=commas[depth]+1;
   elsif token=';' then semicolons[depth]:=semicolons[depth]+1;
   elsif token in (')',']','}') or pg_catalog.left(token,2)='\r' then
    opening:=openers[depth];
    open_at:=positions[depth];
    is_interval_group:=interval_groups[depth];
    has_two_operands:=semicolons[depth]=1 or (semicolons[depth]=0 and commas[depth]=1);
    depth:=depth-1;
    if is_interval_group then
     if token~round_close and last_interval_end>open_at and pg_catalog.btrim(pg_catalog.regexp_replace(
       pg_catalog.substr(source,last_interval_end,offset_at-last_interval_end),context_layout,' ','g'))='' then
      last_interval_end:=after_token;
     end if;
     continue;
    end if;
    if not has_two_operands or opening not in ('(','[','\lparen','\lbrack')
       or token not in (')',']','\rparen','\rbrack') then continue; end if;

    body_start:=open_at+pg_catalog.char_length(opening);
    context_after:=pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.substr(source,after_token),context_layout,' ','g'),' +',' ','g');
    context_start:=open_at;
    context_depth:=depth;
    if context_after~set_start or context_after~round_close then
     while context_depth>0 and openers[context_depth] in ('(','\lparen') loop
      wrapper_start:=positions[context_depth]+pg_catalog.char_length(openers[context_depth]);
      if pg_catalog.btrim(pg_catalog.regexp_replace(
        pg_catalog.substr(source,wrapper_start,context_start-wrapper_start),context_layout,' ','g'))<>'' then exit; end if;
      context_start:=positions[context_depth];
      context_depth:=context_depth-1;
     end loop;
    end if;
    context_before:=pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.left(source,context_start-1),context_layout,' ','g'),' +',' ','g');
    if context_after~non_interval_label or context_after~indexed_relationship or context_before~named_interval then continue; end if;

    context_between:=case when last_interval_end<=context_start then pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      pg_catalog.substr(source,last_interval_end,context_start-last_interval_end),context_layout,' ','g'),' +',' ','g') end;
    interval_kind:=null;
    matches:=pg_catalog.regexp_match(context_before,interval_label);
    if matches is not null and (pg_catalog.btrim(matches[2])='' or matches[2]~scalar_factor) then
     interval_kind:=case when matches[1]='s' then 'list' else 'single' end;
    elsif (context_between~set_continuation or (last_interval_kind='list' and context_between~list_continuation))
       and pg_catalog.regexp_replace(pg_catalog.regexp_replace(
       pg_catalog.substr(source,body_start,offset_at-body_start),context_layout,' ','g'),' +',' ','g')!~editorial_pair then
     interval_kind:=last_interval_kind;
    else
     matches:=pg_catalog.regexp_match(context_before,membership);
     if matches is not null and (pg_catalog.btrim(matches[2])='' or matches[2]~scalar_factor
         or (matches[1] is not null and matches[2]~'^[a-z]$' and not exists(
           select 1 from pg_catalog.unnest(array[context_before,context_after]) as context(value)
           cross join lateral pg_catalog.regexp_matches(context.value,non_scalar_declaration,'g') as declaration(parts)
           where coalesce(declaration.parts[1],declaration.parts[2])=matches[2]))) then
      member_at:=pg_catalog.regexp_instr(context_before,membership);
      if matches[1] is not null or pg_catalog.left(context_before,member_at-1)~member_subject then
       interval_kind:='single';
      end if;
     end if;

     if interval_kind is null and ((context_before~standalone and
         (context_after~interval_property or context_after~set_relation))
         or (context_before~copula and context_after~bare_property)
         or (context_before~fronted_membership and context_after~inclusion_question)
         or (context_before~cover_prefix and context_after~cover_suffix)) then
      interval_kind:='single';
     end if;

     if interval_kind is null and context_before~standalone and context_after~set_suffix then
      -- An explicit list or vector declaration applies only to this contiguous set expression.
      has_set_type:=context_before~typed_set_prefix;
      set_tail:=context_after;
      while not has_set_type loop
       operand_end:=pg_catalog.regexp_instr(set_tail,set_suffix,1,1,1);
       if operand_end=0 then exit; end if;
       operand_depth:=0;
       operand_closed:=false;
       for set_parts in select pg_catalog.regexp_matches(pg_catalog.substr(set_tail,operand_end),delimiter_tokens,'gs') loop
        set_token:=set_parts[2];
        operand_end:=operand_end+pg_catalog.char_length(set_parts[1])+pg_catalog.char_length(set_token);
        if set_token in ('(','[','{') or pg_catalog.left(set_token,2)='\l' then
         operand_depth:=operand_depth+1;
        elsif set_token in (')',']','}') or pg_catalog.left(set_token,2)='\r' then
         operand_depth:=operand_depth-1;
         if operand_depth=0 then operand_closed:=true; exit; end if;
        end if;
       end loop;
       if not operand_closed then exit; end if;
       set_tail:=pg_catalog.regexp_replace(pg_catalog.substr(set_tail,operand_end),round_closers,'');
       has_set_type:=set_tail~typed_set_suffix;
      end loop;
      if not has_set_type then interval_kind:='single'; end if;
     end if;

     if interval_kind is null then
      matches:=pg_catalog.regexp_match(context_before,scaled_expression);
      if matches is not null then
       assigned:=coalesce(pg_catalog.regexp_match(context_after,scalar_assignment),pg_catalog.regexp_match(context_before,scalar_assignment));
       if assigned[1]=matches[1] and assigned[2]~scalar_factor then interval_kind:='single'; end if;
      end if;
     end if;
    end if;

    if interval_kind is not null then
     has_interval:=true;
     last_interval_kind:=interval_kind;
     last_interval_end:=after_token;
     for wrapper_depth in context_depth+1..depth loop
      interval_groups[wrapper_depth]:=true;
     end loop;
     if opening='[' then kept:=pg_catalog.array_append(kept,open_at); end if;
     if token=']' then kept:=pg_catalog.array_append(kept,offset_at); end if;
    end if;
   end if;
  end if;
 end loop;

 -- An open interval still needs its own identity when a closed form owns the legacy key.
 if not has_interval then return null; end if;
 for marker in select pg_catalog.unnest(kept) order by 1 loop
  token:=pg_catalog.substr(source,marker,1);
  -- Named TeX delimiters were already in the legacy key.
  words:=pg_catalog.regexp_count(pg_catalog.regexp_replace(pg_catalog.left(source,marker-1),
   $layout$\\(?:left|right|,|;|!|quad)|[$ {}()[\].,;:!?'"`]+$layout$,' ','g'),'[^ ]+');
  shape:=shape||words::text||token;
 end loop;
 return shape;
end;
$normalize$;
revoke all on function public.lemma_item_delimiter_shape(text) from public,anon,authenticated;
grant execute on function public.lemma_item_delimiter_shape(text) to service_role;

-- Preserve the N246 RPC signature, grants, event validation, and transaction boundary.
create or replace function public.save_progress(p_user_id uuid,p_project_id uuid,p_session_id uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
 session_row public.sessions; checkpoint_row public.checkpoints; event_row jsonb; event_checkpoint uuid;
 owner_settings public.settings; today date; new_level int; next_days int; event_count int:=0; next_step int;
 exam_ctx jsonb; learning_ctx jsonb;
 requested_fp text; legacy_fp text; paired_fp text; item_fp text; item_shape text;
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
    item_shape:=case when item_fp~'^[a-z0-9]+-[a-z0-9]+$'
      then public.lemma_item_delimiter_shape(left(event_row->>'item',2000)) end;
    if item_shape is not null then
     legacy_fp:=item_fp;
     -- Both connector versions resolve to the same key during a rolling deployment.
     paired_fp:='v2-'||pg_catalog.md5(legacy_fp||':'||item_shape);
     perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma:item:'||p_user_id::text||':'||legacy_fp,0));
     select i.fingerprint into item_fp from public.items i
      where i.user_id=p_user_id and i.fingerprint=paired_fp for update;
     item_fp:=coalesce(item_fp,legacy_fp);
    end if;
    loop
     insert into public.items(user_id,origin,text,concept_tags,fingerprint,created_by)
      values(p_user_id,'tutor_generated',left(event_row->>'item',2000),
       case when v_concept is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('concept_id',v_concept,'level',v_level,'role',coalesce(event_row->>'role','primary'))) end,
       item_fp,'tutor')
      on conflict(user_id,fingerprint) do update set fingerprint=excluded.fingerprint
      where paired_fp is null or item_fp=paired_fp or public.lemma_item_delimiter_shape(items.text) collate pg_catalog."C"=item_shape
      returning id into v_item;
     exit when found;
     -- The legacy slot holds another pair shape. The second upsert uses its own key.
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
