-- Reader app commands stay disabled in the generic connector registry. This
-- narrow bridge authenticates the current connector and exposes only the D25
-- operations. The app RPC owns optimistic checks, receipts and reversible writes.
create function public.reader_connector_write(p_owner uuid,p_source text,p_connector_hash text,p_code text,p_command jsonb)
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
    stamp:=clock_timestamp();
    update public.reader_handoffs h set connected_at=stamp,expires_at=stamp+interval '10 minutes'
      where h.id=handoff.id and h.connected_at is null;
  end if;
  perform public.reader_connector_secret(p_owner,p_connector_hash,true);
  return response;
end
$writer$;
revoke all on function public.reader_connector_write(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.reader_connector_write(uuid,text,text,text,jsonb) to service_role;
