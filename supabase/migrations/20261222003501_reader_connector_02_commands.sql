-- OS-L36's typed ask persists its intent separately from the learner's text.
-- The untyped OS-L29 path continues to write ordinary questions in this table.
create function public.reader_handoff_ask(p jsonb,p_intent text) returns jsonb
language plpgsql security definer set search_path='' as $ask$
declare
  owner_id uuid:=auth.uid();
  op_id uuid;
  book_id uuid;
  turn_id uuid;
  current_version integer;
  patch jsonb:=p->'patch';
  fingerprint jsonb;
  response jsonb;
  written jsonb;
  action_no bigint;
begin
  if current_setting('role',true) is distinct from 'authenticated' or not public.reader_connector_enabled(owner_id) then
    raise exception 'Reader unavailable' using errcode='42501';
  end if;
  if not public.reader_object(p,array['schemaVersion','resource','operation','operationId','expectedVersion','target','patch'],
      array['schemaVersion','resource','operation','operationId','expectedVersion','target','patch'])
    or p->'schemaVersion' is distinct from '1'::jsonb or p->'expectedVersion' is distinct from '0'::jsonb
    or p->>'resource' is distinct from 'reader_turns' or p->>'operation' is distinct from 'ask'
    or not public.reader_object(p->'target',array['source_id','id'],array['source_id'])
    or not public.reader_object(patch,array['section_id','layer','anchor','question'],array['section_id','layer','anchor','question'])
    or coalesce(p_intent,'') not in ('question','explain','example','visualise','quiz')
    or not public.reader_text(patch->'question',1,4000) then
    raise exception 'Invalid reader ask command or intent' using errcode='22023';
  end if;
  op_id:=(p->>'operationId')::uuid;
  book_id:=(p#>>'{target,source_id}')::uuid;
  turn_id:=coalesce((p#>>'{target,id}')::uuid,gen_random_uuid());
  if not exists(select 1 from public.sources s where (s.user_id,s.id)=(owner_id,book_id)) then
    raise exception 'Reader book unavailable' using errcode='42501';
  end if;
  fingerprint:=p||jsonb_build_object('request_kind',p_intent);
  response:=public.lemma_trusted_receipt_begin(owner_id,op_id,'reader_turns',fingerprint);
  if response is not null then return response; end if;

  lock table public.reader_check_answers,public.reader_checks,public.reader_figures,public.reader_layers,
    public.reader_marks,public.reader_plans,public.reader_positions,public.reader_progress,public.reader_sections,
    public.reader_turns in row exclusive mode;
  perform 1 from public.sources s where (s.user_id,s.id)=(owner_id,book_id) for no key update;
  if not exists(select 1 from public.reader_sections s where (s.user_id,s.source_id,s.id)=(owner_id,book_id,(patch->>'section_id')::uuid)
    and s.active) then raise exception 'Active reader section not found' using errcode='P0002'; end if;
  select t.version into current_version from public.reader_turns t where (t.user_id,t.source_id,t.id)=(owner_id,book_id,turn_id);
  if found then
    response:=jsonb_build_object('operationId',op_id,'status','conflict','changed','[]'::jsonb,'actionNo',null,
      'conflict',jsonb_build_object('expectedVersion',0,'currentVersion',current_version));
    return public.lemma_trusted_receipt_finish(owner_id,op_id,'reader_turns',fingerprint,response);
  end if;
  if exists(select 1 from public.actions where txid=txid_current()) then
    raise exception 'Reader commands require a new journal transaction' using errcode='22023';
  end if;
  perform set_config('lemma.source','app',true);
  perform set_config('lemma.tool','reader_command',true);
  perform set_config('lemma.summary','reader_turns ask',true);
  written:=public.reader_write_row('reader_turns',owner_id,book_id,turn_id,patch||jsonb_build_object('request_kind',p_intent),'insert');
  select a.no into action_no from public.actions a where a.user_id=owner_id and a.txid=txid_current();
  if action_no is null then raise exception 'Reader mutation has no journal action'; end if;
  response:=jsonb_build_object('operationId',op_id,'status','ok','actionNo',action_no,
    'changed',jsonb_build_array(jsonb_build_object('id',turn_id,'version',written->'version')));
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'reader_turns',fingerprint,response);
end
$ask$;

create function public.reader_connector_refs(p_owner uuid,p_book uuid,p_refs jsonb) returns void
language plpgsql set search_path='' as $refs$
begin
  if jsonb_typeof(p_refs) is distinct from 'array' then
    raise exception 'refs must contain page or section citations' using errcode='22023';
  end if;
  if jsonb_array_length(p_refs)>50 or not public.reader_refs_valid(p_refs,1) then
    raise exception 'refs must contain 1..50 page or section citations' using errcode='22023';
  end if;
  perform public.reader_check_refs(p_owner,p_book,p_refs);
end
$refs$;

create function public.reader_connector_command(p_owner uuid,p_connector_hash text,p_code text,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $connector$
declare
  secret text:=public.reader_connector_secret(p_owner,p_connector_hash);
  handoff public.reader_handoffs%rowtype:=public.reader_active_handoff(p_owner,secret,p_code);
  op text:=p_command->>'operation';
  patch jsonb:=coalesce(p_command->'patch','{}'::jsonb);
  turn public.reader_turns%rowtype;
  lease public.reader_connector_claims%rowtype;
  move public.reader_connector_moves%rowtype;
  op_id uuid;
  wanted_version integer;
  after_move bigint;
  stamp timestamptz:=clock_timestamp();
  event jsonb;
  request jsonb;
  response jsonb;
  action_no bigint;
  target_turn uuid;
  v_figure_id uuid;
  v_check_id uuid;
begin
  if jsonb_typeof(p_command) is distinct from 'object' then
    raise exception 'Invalid reader command' using errcode='22023';
  end if;
  if op='next' then
    if coalesce(p_command->>'cursor','0') !~ '^(0|[1-9][0-9]{0,17})$' then
      raise exception 'Invalid reader_next cursor' using errcode='22023';
    end if;
    after_move:=coalesce((p_command->>'cursor')::bigint,0);
    select t.* into turn from public.reader_turns t
      left join public.reader_connector_claims c on c.user_id=t.user_id and c.turn_id=t.id
      where t.user_id=p_owner and t.source_id=handoff.source_id and
        (t.state='waiting' or (t.state='claimed' and (c.turn_id is null or c.handoff_id<>handoff.id or c.expires_at<=stamp)))
      order by t.requested_at,t.id limit 1;
    if found then
      event:=jsonb_build_object('kind',turn.request_kind,'id',turn.id,'sectionId',turn.section_id,'layer',turn.layer,
        'anchor',turn.anchor,'question',turn.question,'version',turn.version);
    else
      select * into move from public.reader_connector_moves m where m.user_id=p_owner and m.handoff_id=handoff.id
        and m.no>after_move order by m.no limit 1;
      if found then
        after_move:=move.no;
        event:=jsonb_build_object('kind','move','sectionId',move.section_id,'layer',move.layer);
      end if;
    end if;
    if handoff.connected_at is null or (move.no is not null and move.no>handoff.last_move_no) then
      update public.reader_handoffs h set connected_at=coalesce(h.connected_at,stamp),
        expires_at=case when h.connected_at is null then stamp+interval '10 minutes' else h.expires_at end,
        section_id=coalesce(move.section_id,turn.section_id,h.section_id),last_move_no=greatest(h.last_move_no,coalesce(move.no,0))
        where h.id=handoff.id returning * into handoff;
      if not found then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
    end if;
    perform public.reader_connector_secret(p_owner,p_connector_hash,true);
    return jsonb_build_object('sourceId',handoff.source_id,'sectionId',handoff.section_id,
      'event',event,'cursor',after_move::text,'expiresAt',handoff.expires_at);
  end if;

  if coalesce(op,'') not in ('claim','renew','reply') or p_command->>'resource' is distinct from 'reader_turns'
    or p_command->'schemaVersion' is distinct from '1'::jsonb or jsonb_typeof(patch) is distinct from 'object'
    or not public.reader_integer(p_command->'expectedVersion',0) then
    raise exception 'Use a versioned reader_turns claim, renew or reply' using errcode='22023';
  end if;
  wanted_version:=(p_command->>'expectedVersion')::integer;
  op_id:=(p_command->>'operationId')::uuid;
  target_turn:=(p_command#>>'{target,id}')::uuid;
  if not exists(select 1 from public.reader_turns t where (t.user_id,t.source_id,t.id)=(p_owner,handoff.source_id,target_turn)) then
    raise exception 'Reader turn unavailable' using errcode='42501';
  end if;
  request:=p_command||jsonb_build_object('handoffId',handoff.id);
  response:=public.lemma_trusted_receipt_begin(p_owner,op_id,'reader_turn_connector',request);
  if response is not null then
    perform public.reader_connector_secret(p_owner,p_connector_hash,true);
    return response;
  end if;
  -- Match the ordinary reader command and undo lock order before taking row locks.
  lock table public.reader_check_answers,public.reader_checks,public.reader_figures,public.reader_layers,
    public.reader_marks,public.reader_plans,public.reader_positions,public.reader_progress,public.reader_sections,
    public.reader_turns in row exclusive mode;
  perform 1 from public.sources s where (s.user_id,s.id)=(p_owner,handoff.source_id) for no key update;
  select t.* into turn from public.reader_turns t where (t.user_id,t.source_id,t.id)=(p_owner,handoff.source_id,target_turn) for update;
  if not found then raise exception 'Reader turn unavailable' using errcode='42501'; end if;
  if turn.version<>wanted_version then
    perform public.reader_connector_secret(p_owner,p_connector_hash,true);
    response:=jsonb_build_object('operationId',op_id,'status','conflict','id',turn.id,'version',turn.version);
    return public.lemma_trusted_receipt_finish(p_owner,op_id,'reader_turn_connector',request,response);
  end if;
  if exists (select 1 from public.actions where txid=txid_current()) then
    raise exception 'Reader commands require a new journal transaction' using errcode='22023';
  end if;

  select * into lease from public.reader_connector_claims c where c.user_id=p_owner and c.turn_id=turn.id;
  stamp:=clock_timestamp();
  if handoff.expires_at<=stamp then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
  if op='claim' then
    if patch<>'{}'::jsonb then raise exception 'claim takes only the handoff' using errcode='22023'; end if;
    if turn.state not in ('waiting','claimed') or (turn.state='claimed' and lease.handoff_id=handoff.id and lease.expires_at>stamp) then
      raise exception 'Reader turn is unavailable for claim' using errcode='40001';
    end if;
    insert into public.reader_connector_claims(user_id,turn_id,handoff_id,claim_id,generation,expires_at)
      values(p_owner,turn.id,handoff.id,gen_random_uuid(),coalesce(lease.generation,0)+1,stamp+interval '5 minutes')
      on conflict(user_id,turn_id) do update set handoff_id=excluded.handoff_id,claim_id=excluded.claim_id,
        generation=excluded.generation,expires_at=excluded.expires_at returning * into lease;
  else
    if turn.state<>'claimed' or lease.turn_id is null or lease.handoff_id<>handoff.id or lease.expires_at<=stamp
      or patch->>'claimId' is distinct from lease.claim_id::text or patch->'generation' is distinct from to_jsonb(lease.generation) then
      raise exception 'Reader claim expired or unavailable' using errcode='40001';
    end if;
    if op='renew' then
      if (patch-'claimId'-'generation')<>'{}'::jsonb then
        raise exception 'renew takes claimId and generation' using errcode='22023';
      end if;
      update public.reader_connector_claims c set expires_at=stamp+interval '5 minutes'
        where c.user_id=p_owner and c.turn_id=turn.id returning * into lease;
    else
      if (patch-'claimId'-'generation'-'answer'-'refs'-'figure'-'check')<>'{}'::jsonb
        or jsonb_typeof(patch->'answer') is distinct from 'string'
        or char_length(patch->>'answer')>20000 or nullif(btrim(patch->>'answer'),'') is null then
        raise exception 'answer must contain 1..20000 characters of Markdown' using errcode='22023';
      end if;
      perform public.reader_connector_refs(p_owner,handoff.source_id,patch->'refs');
      if coalesce(jsonb_typeof(patch->'figure'),'null') not in ('object','null') then
        raise exception 'figure must be a figure v1 object up to 64 KB' using errcode='22023';
      end if;
      if patch ? 'check' and patch->'check'<>'null'::jsonb and
        (not public.reader_object(patch->'check',array['questions'],array['questions'])
          or not public.reader_questions_valid(patch#>'{check,questions}')) then
        raise exception 'check must contain quick-check questions' using errcode='22023';
      end if;
    end if;
  end if;

  -- Only the service role reached here. The caller cannot supply another owner,
  -- source or audit summary. The base reader trigger records the same undo action as the app.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_owner,'role','authenticated')::text,true);
  perform set_config('lemma.source','claude',true);
  perform set_config('lemma.tool','study',true);
  perform set_config('lemma.summary','reader_turns '||op,true);
  if op='reply' then
    if jsonb_typeof(patch->'figure')='object' then
      v_figure_id:=gen_random_uuid();
      perform public.reader_write_row('reader_figures',p_owner,handoff.source_id,v_figure_id,jsonb_build_object(
        'section_id',turn.section_id,'anchor',turn.anchor,'author','claude','spec',patch->'figure'),'insert');
    end if;
    if jsonb_typeof(patch->'check')='object' then
      v_check_id:=gen_random_uuid();
      perform public.reader_write_row('reader_checks',p_owner,handoff.source_id,v_check_id,jsonb_build_object(
        'section_id',turn.section_id,'questions',patch#>'{check,questions}'),'insert');
    end if;
    update public.reader_turns t set state='answered',answer=patch->>'answer',answer_refs=patch->'refs',
      figure_id=v_figure_id,check_id=v_check_id
      where t.user_id=p_owner and t.id=turn.id returning * into turn;
  else
    update public.reader_turns t set state='claimed'
      where t.user_id=p_owner and t.id=turn.id returning * into turn;
  end if;
  update public.reader_handoffs h set
    expires_at=case when h.connected_at is null then stamp+interval '10 minutes' else h.expires_at end,
    connected_at=coalesce(h.connected_at,stamp),section_id=turn.section_id where h.id=handoff.id;
  perform public.reader_connector_secret(p_owner,p_connector_hash,true);
  select a.no into action_no from public.actions a where a.user_id=p_owner and a.txid=txid_current();
  if action_no is null then raise exception 'Reader mutation has no journal action'; end if;
  response:=jsonb_build_object('operationId',op_id,'status',turn.state,'id',turn.id,'version',turn.version,'actionNo',action_no);
  if op<>'reply' then
    response:=response||jsonb_build_object('claimId',lease.claim_id,'generation',lease.generation,'claimExpiresAt',lease.expires_at);
  end if;
  return public.lemma_trusted_receipt_finish(p_owner,op_id,'reader_turn_connector',request,response);
end
$connector$;
revoke all on function public.reader_connector_refs(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.reader_handoff_ask(jsonb,text) from public,anon,service_role;
grant execute on function public.reader_handoff_ask(jsonb,text) to authenticated;
revoke all on function public.reader_connector_command(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.reader_connector_command(uuid,text,text,jsonb) to service_role;
