create function lemma_life.research_enabled(p_owner uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.settings s
    where s.user_id = p_owner and s.flags->'researchRuns' = 'true'::jsonb)
    and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner)
$$;

-- Only the trusted service facade can carry provenance into a journal write.
create function lemma_life.research_journal_context(p_tool text,p_summary text)
returns void language plpgsql set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Research gateway required' using errcode = '42501';
  end if;
  perform set_config('lemma.source',coalesce(nullif(current_setting('lemma.source',true),''),'app'),true);
  perform set_config('lemma.tool',coalesce(nullif(current_setting('lemma.tool',true),''),p_tool),true);
  perform set_config('lemma.summary',left(coalesce(nullif(current_setting('lemma.summary',true),''),p_summary),200),true);
end
$$;

create function lemma_life.research_shelf(p_owner uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  shelf_id uuid;
  shelf_slug text := 'research-reports';
begin
  perform pg_advisory_xact_lock(hashtextextended('research-shelf:' || p_owner::text,0));
  select p.id into shelf_id from public.projects p where p.user_id = p_owner
    and p.goal = 'Reports saved from Life Research.' and p.slug like 'research-reports%'
    and p.status <> 'archived' and not p.system
    order by p.created_at,p.id limit 1 for share;
  if found then return shelf_id; end if;
  shelf_id := gen_random_uuid();
  if exists (select 1 from public.projects p where p.user_id = p_owner and p.slug = shelf_slug) then
    shelf_slug := shelf_slug || '-' || left(replace(shelf_id::text,'-',''),20);
  end if;
  insert into public.projects (id,user_id,slug,title,goal,status)
    values (shelf_id,p_owner,shelf_slug,'Research','Reports saved from Life Research.','active');
  return shelf_id;
end
$$;

create function lemma_life.research_write_markdown(p_owner uuid,p_path uuid,p_title text,p_filename text,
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
  if jsonb_array_length(p_sections) not between 1 and 256 or octet_length(p_sections::text) > 786432 then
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

-- A first report creates its shelf atomically. If later reports share that
-- shelf, undo only removes the original report; it preserves their parent.
-- The inverse action row, created by the owner-checked Undo function, is the
-- authority here. Caller-supplied provenance settings cannot activate it.
create function lemma_life.research_keep_shared_shelf()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.actions a where a.txid = txid_current()
      and a.user_id = old.user_id and a.undoes is not null)
    and exists (select 1 from public.sources s where (s.user_id,s.project_id) = (old.user_id,old.id)) then
    return null;
  end if;
  return old;
end
$$;
revoke all on function lemma_life.research_keep_shared_shelf() from public, anon, authenticated, service_role;
create trigger research_keep_shared_shelf before delete on public.projects
  for each row when (old.goal = 'Reports saved from Life Research.' and old.slug like 'research-reports%')
  execute function lemma_life.research_keep_shared_shelf();

revoke all on function lemma_life.research_enabled(uuid), lemma_life.research_journal_context(text,text),
  lemma_life.research_shelf(uuid), lemma_life.research_write_markdown(uuid,uuid,text,text,text,jsonb)
  from public, anon, authenticated, service_role;

-- The reader-import Edge verifies a first-party owner before calling this RPC.
-- A lost response can be retried with the same operation ID and source receipt.
create function public.life_research_import_markdown(p_owner_id uuid,p_path_id uuid,p_title text,
  p_markdown text,p_sections jsonb,p_operation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  request jsonb;
  result jsonb;
  book_id uuid;
  action_no bigint;
begin
  perform lemma_life.research_journal_context('reader_import','Import Markdown into the Reader');
  if not lemma_life.research_enabled(p_owner_id) then
    raise exception 'Research is unavailable' using errcode = '42501';
  end if;
  if p_operation_id is null or p_path_id is null or octet_length(p_markdown) > 262144 then
    raise exception 'Invalid Markdown import' using errcode = '22023';
  end if;
  request := jsonb_build_object('path_id',p_path_id,'title',p_title,'markdown',p_markdown);
  result := public.lemma_trusted_receipt_begin(p_owner_id,p_operation_id,'reader_import_markdown',request);
  if result is not null then
    if not result ? 'source_id' then
      raise exception 'Markdown operation ID already used' using errcode = '22023';
    end if;
    return result;
  end if;
  -- Share the undo lock order before touching the Path, source or outline.
  lock table public.projects,public.reader_sections,public.sources in row exclusive mode;
  if exists (select 1 from public.actions where txid = txid_current()) then
    raise exception 'Markdown import requires a new journal transaction' using errcode = '22023';
  end if;
  book_id := lemma_life.research_write_markdown(p_owner_id,p_path_id,p_title,'document.md',p_markdown,p_sections);
  select a.no into strict action_no from public.actions a where a.txid = txid_current();
  result := jsonb_build_object('source_id',book_id,'action_no',action_no);
  return public.lemma_trusted_receipt_finish(p_owner_id,p_operation_id,'reader_import_markdown',request,result);
end
$$;
revoke all on function public.life_research_import_markdown(uuid,uuid,text,text,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.life_research_import_markdown(uuid,uuid,text,text,jsonb,uuid) to service_role;
