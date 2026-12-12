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
  -- A parser upgrade can reject an outline an older version already saved.
  -- NULL sections request an exact receipt lookup without charging or writing.
  if p_sections is null then
    return case when prior_result ? 'source_id' then prior_result
      else jsonb_build_object('status','not_found') end;
  end if;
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

-- Standalone section bodies repeat the document's reference definitions. Keep
-- the existing outline allowance and bound larger outlines by source size,
-- section length and metadata instead of rejecting that required repetition.
create or replace function lemma_life.research_write_markdown(p_owner uuid,p_path uuid,p_title text,p_filename text,
  p_markdown text,p_sections jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  book_id uuid := gen_random_uuid();
  author text := case current_setting('lemma.source',true)
    when 'claude' then 'claude' when 'chatgpt' then 'chatgpt' when 'other' then 'other' else 'user' end;
begin
  if p_title is null or length(btrim(p_title)) not between 1 and 120 or length(p_title) > 120
    or p_markdown is null or octet_length(p_markdown) not between 1 and 262144 or btrim(p_markdown) = ''
    or jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'Invalid Markdown document' using errcode = '22023';
  end if;
  if jsonb_array_length(p_sections) not between 1 and 256 then
    raise exception 'Invalid Markdown outline' using errcode = '22023';
  end if;
  if octet_length(p_sections::text) > 786432 and (
    (select octet_length(jsonb_agg(section - 'body')::text)
      from jsonb_array_elements(p_sections) as outline(section)) > 786432
    or exists (select 1 from jsonb_array_elements(p_sections) as outline(section)
      where octet_length(section->>'body') > least(240000,4 * octet_length(p_markdown) + 16))
  ) then
    raise exception 'Invalid Markdown outline' using errcode = '22023';
  end if;
  perform 1 from public.projects p where (p.user_id,p.id) = (p_owner,p_path)
    and p.status <> 'archived' and not p.system for share;
  if not found then raise exception 'Reader Path is unavailable' using errcode = 'P0002'; end if;
  insert into public.sources(id,user_id,project_id,title,short,filename,kind,origin,status,has_text,bytes)
    values (book_id,p_owner,p_path,btrim(p_title),'md-' || left(replace(book_id::text,'-',''),17),
      p_filename,'book',author,'ready',true,octet_length(p_markdown));
  perform public.reader_replace_structure(p_owner,book_id,nextval('lemma_reader_private.revision')::integer,p_sections);
  return book_id;
end
$$;
