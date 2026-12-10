-- A layer's handoff_id describes its author. A journal action identifies the
-- grant used for that particular mutation, including standalone writes and clears.
alter table public.actions add column reader_handoff_id uuid;
alter table public.reader_turns add column passage_text text;

create or replace function public.reader_connector_write(p_owner uuid,p_source text,p_connector_hash text,p_code text,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $writer$
declare
  secret text:=public.reader_connector_secret(p_owner,p_connector_hash);
  resource text:=p_command->>'resource';
  op text:=p_command->>'operation';
  patch jsonb:=coalesce(p_command->'patch','{}'::jsonb);
  target_id uuid;
  book_id uuid;
  target jsonb;
  handoff public.reader_handoffs%rowtype;
  response jsonb;
  stamp timestamptz;
begin
  if not public.reader_object(p_command,array['schemaVersion','resource','operation','operationId','expectedVersion','target','patch'],
      array['schemaVersion','resource','operation','operationId','expectedVersion','patch'])
    or p_command->'schemaVersion' is distinct from '1'::jsonb
    or not public.reader_integer(p_command->'expectedVersion',0)
    or not public.reader_text(p_command->'operationId',1)
    or coalesce(p_source,'') not in ('claude','chatgpt','other')
    or not (case resource
      when 'reader_layers' then coalesce(op,'') in ('set','clear')
      when 'reader_figures' then coalesce(op,'') in ('create','update','delete')
      when 'reader_checks' then op is not distinct from 'create'
      when 'reader_plans' then coalesce(op,'') in ('create','update')
      else false end)
    or jsonb_typeof(patch) is distinct from 'object' or octet_length(p_command::text)>260000
    or not public.reader_text(patch->'source_id',1) or patch ? 'handoff_id' then
    raise exception 'Invalid reader write envelope, fields or operation' using errcode='22023';
  end if;
  book_id:=(patch->>'source_id')::uuid;
  patch:=patch-'source_id';
  target_id:=(p_command#>>'{target,id}')::uuid;
  if not exists(select 1 from public.sources s join public.projects p on p.user_id=s.user_id and p.id=s.project_id
    where (s.user_id,s.id)=(p_owner,book_id) and p.status<>'archived' and not p.system
      and exists(select 1 from public.reader_sections r where (r.user_id,r.source_id)=(s.user_id,s.id))) then
    raise exception 'Reader book unavailable' using errcode='42501';
  end if;
  if p_code is not null then
    handoff:=public.reader_active_handoff(p_owner,secret,p_code);
    if handoff.source_id<>book_id then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
  end if;
  target:=jsonb_build_object('source_id',book_id);
  if resource='reader_layers' then
    if target_id is null or coalesce(patch->>'layer','') not in ('explained','crash') then
      raise exception 'Reader layers require target.id and layer explained or crash' using errcode='22023';
    end if;
    target:=target||jsonb_build_object('section_id',target_id,'layer',patch->'layer');
    patch:=patch-'layer';
    if op='set' then
      if handoff.id is null or p_source<>'claude' then
        raise exception 'A Claude layer requires an active reader handoff' using errcode='42501';
      end if;
      if not public.reader_refs_valid(patch->'refs',1) then
        raise exception 'refs must contain page or section citations' using errcode='22023';
      end if;
      if jsonb_array_length(patch->'refs')>50 then
        raise exception 'refs must contain 1..50 page or section citations' using errcode='22023';
      end if;
      patch:=patch||jsonb_build_object('handoff_id',handoff.id);
    end if;
  elsif target_id is not null then
    target:=target||jsonb_build_object('id',target_id);
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_owner,'role','authenticated')::text,true);
  perform set_config('lemma.source',p_source,true);
  perform set_config('lemma.tool','study',true);
  perform set_config('lemma.summary',resource||' '||op,true);
  response:=public.reader_command(p_command||jsonb_build_object('target',target,'patch',patch));
  if handoff.id is not null and response->>'status'='ok'
    and exists(select 1 from public.actions a where a.user_id=p_owner and a.txid=txid_current()
      and a.no=(response->>'actionNo')::bigint) then
    perform public.reader_active_handoff(p_owner,secret,p_code);
    -- Stamp only the mutation created by this call, never a replayed receipt.
    update public.actions set reader_handoff_id=handoff.id
      where user_id=p_owner and txid=txid_current() and no=(response->>'actionNo')::bigint;
    stamp:=clock_timestamp();
    update public.reader_handoffs h set connected_at=stamp,expires_at=stamp+interval '10 minutes'
      where h.id=handoff.id and h.connected_at is null;
  end if;
  perform public.reader_connector_secret(p_owner,p_connector_hash,true);
  return response;
end
$writer$;

create or replace function public.reader_handoff_ask(p jsonb,p_intent text) returns jsonb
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
    or not public.reader_object(patch,array['section_id','layer','anchor','question','passage_text'],array['section_id','layer','anchor','question'])
    or (patch ? 'passage_text' and not public.reader_text(patch->'passage_text',1))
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

create or replace function public.reader_handoff_state(p_handoff public.reader_handoffs) returns jsonb
language sql stable set search_path='' as $state$
  select jsonb_build_object('id',p_handoff.id,'sourceId',p_handoff.source_id,
    'state',case when p_handoff.revoked_at is not null then 'stopped'
      when p_handoff.expires_at<=statement_timestamp() then 'expired'
      when p_handoff.connected_at is null then 'waiting' else 'listening' end,
    'sectionId',p_handoff.section_id,'expiresAt',p_handoff.expires_at,
    'activityFrom',p_handoff.created_at,
    -- Status can synthesize a stop time after connector rotation. Retain the
    -- earlier, recorded stop as the upper bound of this grant's journal.
    'activityUntil',least(p_handoff.expires_at,p_handoff.revoked_at,
      (select h.revoked_at from public.reader_handoffs h where (h.user_id,h.id)=(p_handoff.user_id,p_handoff.id))))
$state$;
