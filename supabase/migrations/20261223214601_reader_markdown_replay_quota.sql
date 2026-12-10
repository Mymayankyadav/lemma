-- Keep the previous RPC for Edge versions which reserve before calling it.
-- The new writer checks an exact receipt before atomically claiming a slot.
create function public.life_research_import_markdown_with_quota(p_owner_id uuid,p_path_id uuid,p_title text,
  p_markdown text,p_sections jsonb,p_operation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  prior_result jsonb;
  slot integer;
  prior public.command_receipts%rowtype;
  slot_digest bytea;
  slot_id uuid;
  reserved boolean := false;
begin
  perform lemma_life.research_journal_context('reader_import','Import Markdown into the Reader');
  if not lemma_life.research_enabled(p_owner_id) then
    raise exception 'Research is unavailable' using errcode = '42501';
  end if;
  if p_operation_id is null or p_path_id is null or octet_length(p_markdown) > 262144 then
    raise exception 'Invalid Markdown import' using errcode = '22023';
  end if;

  prior_result := public.lemma_trusted_receipt_begin(p_owner_id,p_operation_id,'reader_import_markdown',
    jsonb_build_object('path_id',p_path_id,'title',p_title,'markdown',p_markdown));
  if prior_result is not null then
    if not prior_result ? 'source_id' then
      raise exception 'Markdown operation ID already used' using errcode = '22023';
    end if;
    return prior_result;
  end if;
  -- Exact retries share the operation lock above. Markdown and arXiv share
  -- the same rolling slots and rate.ts UUID derivation, including in races.
  for slot in 0..19 loop
    select r.* into prior from public.command_receipts r
      where r.user_id = p_owner_id and r.resource = 'reader_import_quota'
        and r.result->>'slot' = slot::text
      order by r.created_at desc limit 1;
    if found and prior.created_at > clock_timestamp() - interval '1 hour' then continue; end if;
    slot_digest := substring(sha256(convert_to(
      'reader_import_quota/' || p_owner_id::text || '/' || slot::text || '/' ||
      coalesce(prior.operation_id::text,''),'UTF8')) from 1 for 16);
    slot_digest := set_byte(slot_digest,6,(get_byte(slot_digest,6) & 15) | 128);
    slot_digest := set_byte(slot_digest,8,(get_byte(slot_digest,8) & 63) | 128);
    slot_id := encode(slot_digest,'hex')::uuid;
    insert into public.command_receipts(user_id,operation_id,resource,result)
      values(p_owner_id,slot_id,'reader_import_quota',jsonb_build_object('slot',slot))
      on conflict (user_id,operation_id) do nothing;
    if found then reserved := true; exit; end if;
  end loop;
  if not reserved then return jsonb_build_object('status','quota_exceeded'); end if;
  return public.life_research_import_markdown(p_owner_id,p_path_id,p_title,p_markdown,p_sections,p_operation_id);
end
$$;
revoke all on function public.life_research_import_markdown_with_quota(uuid,uuid,text,text,jsonb,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.life_research_import_markdown_with_quota(uuid,uuid,text,text,jsonb,uuid)
  to service_role;
