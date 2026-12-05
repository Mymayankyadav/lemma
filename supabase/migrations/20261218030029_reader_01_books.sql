-- OS-L29: reader data attached to existing sources. All browser writes use reader_command.

create function public.reader_object(value jsonb, allowed text[], required text[] default '{}')
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(value) = 'object'
    then value ?& required and value - allowed = '{}'::jsonb
    else false end
$$;

create function public.reader_integer(value jsonb, minimum integer)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]+$' then
    value::numeric between minimum and 2147483647
    else false end
$$;

create function public.reader_text(value jsonb, minimum integer, maximum integer default 2147483647)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(value) = 'string' and length(value #>> '{}') between minimum and maximum, false)
$$;

create function public.reader_quote_valid(value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select public.reader_object(value, array['exact','prefix','suffix','start','end','page'], array['exact','prefix','suffix'])
    and public.reader_text(value->'exact', 0, 500)
    and public.reader_text(value->'prefix', 0, 64)
    and public.reader_text(value->'suffix', 0, 64)
    and (not value ? 'page' or public.reader_integer(value->'page', 1))
    and (
      (not value ? 'start' and not value ? 'end')
      or (public.reader_integer(value->'start', 0) and public.reader_integer(value->'end', 0)
          and value->'end' >= value->'start')
    )
    and (value->>'exact' <> '' or value ? 'page' or value ? 'start')
$$;

create function public.reader_minutes_valid(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare minutes jsonb;
begin
  if not public.reader_object(value, array['original','explained','crash']) then return false; end if;
  for minutes in select v from jsonb_each(value) as entry(k, v) loop
    if jsonb_typeof(minutes) <> 'number' or minutes < '0'::jsonb then return false; end if;
  end loop;
  return true;
end
$$;

create function public.reader_refs_valid(value jsonb, minimum integer)
returns boolean language plpgsql immutable set search_path = '' as $$
declare ref jsonb;
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) < minimum then return false; end if;
  for ref in select * from jsonb_array_elements(value) loop
    if ref->>'kind' = 'page' and public.reader_object(ref, array['kind','page'], array['kind','page'])
      and public.reader_integer(ref->'page', 1) then continue; end if;
    if ref->>'kind' = 'section' and public.reader_object(ref, array['kind','section_id'], array['kind','section_id'])
      and public.reader_text(ref->'section_id', 1)
      and (ref->>'section_id') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then continue; end if;
    return false;
  end loop;
  return true;
end
$$;

-- A choice answer consists of option strings from the immutable question.
create function public.reader_response_valid(question jsonb, response jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  case question->>'kind'
    when 'short' then return public.reader_text(response, 1);
    when 'mcq' then return public.reader_text(response, 1) and question->'options' @> jsonb_build_array(response);
    when 'msq' then
      if jsonb_typeof(response) is distinct from 'array' then return false; end if;
      return jsonb_array_length(response) > 0 and question->'options' @> response
        and jsonb_array_length(response) = (select count(distinct option) from jsonb_array_elements(response) as x(option));
    else return false;
  end case;
end
$$;

create function public.reader_questions_valid(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare question jsonb; options jsonb; option_count integer;
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) not between 1 and 10 then return false; end if;
  for question in select * from jsonb_array_elements(value) loop
    if not public.reader_object(question, array['id','kind','prompt','options','answer','explanation','anchor'],
        array['id','kind','prompt','options','answer','explanation','anchor'])
      or not public.reader_text(question->'id', 1)
      or not public.reader_text(question->'prompt', 1)
      or not public.reader_text(question->'explanation', 1)
      or not public.reader_quote_valid(question->'anchor') then return false; end if;
    options := question->'options';
    if jsonb_typeof(options) is distinct from 'array' then return false; end if;
    option_count := jsonb_array_length(options);
    if option_count not between 2 and 8 or exists (
      select 1 from jsonb_array_elements(options) as x(option) where not public.reader_text(option, 1)
    ) or option_count <> (select count(distinct option) from jsonb_array_elements(options) as x(option))
    then return false; end if;
    if public.reader_response_valid(question, question->'answer') is distinct from true then return false; end if;
  end loop;
  return jsonb_array_length(value) = (select count(distinct q->>'id') from jsonb_array_elements(value) as x(q));
end
$$;

create function public.reader_blocks_valid(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare block jsonb; section_ids jsonb;
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) not between 1 and 40 then return false; end if;
  for block in select * from jsonb_array_elements(value) loop
    if not public.reader_object(block, array['id','title','section_ids','minutes','check_id','state'],
        array['id','title','section_ids','minutes','state'])
      or not public.reader_text(block->'id', 1)
      or not public.reader_text(block->'title', 1)
      or not public.reader_integer(block->'minutes', 1)
      or coalesce(block->>'state', '') not in ('todo','doing','done','skipped')
      or (block->'check_id' is not null and block->'check_id' <> 'null'::jsonb
        and (not public.reader_text(block->'check_id', 1)
          or (block->>'check_id') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
    then return false; end if;
    section_ids := block->'section_ids';
    if jsonb_typeof(section_ids) is distinct from 'array' then return false; end if;
    if jsonb_array_length(section_ids) = 0 or exists (
      select 1 from jsonb_array_elements(section_ids) as x(ref)
      where not public.reader_text(ref, 1) or (ref #>> '{}') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    ) then return false; end if;
  end loop;
  return jsonb_array_length(value) = (select count(distinct b->>'id') from jsonb_array_elements(value) as x(b));
end
$$;

-- Fresh revisions never reuse a token from a discarded undo branch. Undo
-- can restore a previous token because it also restores that row's contents.
create schema lemma_reader_private;
create sequence lemma_reader_private.revision as integer no cycle;
grant usage on schema lemma_reader_private to service_role;
grant usage on sequence lemma_reader_private.revision to service_role;

create table public.reader_sections (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  source_id uuid not null,
  parent_id uuid check (parent_id <> id),
  ord integer not null check (ord >= 0),
  kind text not null check (kind in ('part','chapter','section','subsection','theorem','definition','lemma',
    'proposition','corollary','proof','example','exercise','remark','figure','equation','other')),
  label text,
  title text not null,
  page_from integer,
  page_to integer,
  anchor text,
  body text not null default '' check (length(body) <= 60000),
  words integer not null default 0 check (words >= 0),
  minutes jsonb not null default '{}' check (public.reader_minutes_valid(minutes)),
  structure_version integer not null check (structure_version > 0),
  active boolean not null default true,
  tsv tsvector generated always as (to_tsvector('english'::regconfig, body)) stored,
  primary key (user_id,id),
  unique (user_id,source_id,id),
  foreign key (user_id,source_id) references public.sources(user_id,id) on delete cascade deferrable,
  foreign key (user_id,source_id,parent_id) references public.reader_sections(user_id,source_id,id) deferrable,
  check ((page_from is null and page_to is null) or
    (page_from is not null and page_to is not null and page_from > 0 and page_to >= page_from))
);
create index reader_sections_tree on public.reader_sections(user_id,source_id,active,parent_id,ord,id);
create index reader_sections_version on public.reader_sections(user_id,source_id,structure_version desc);
create index reader_sections_tsv on public.reader_sections using gin(tsv);

create table public.reader_layers (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  layer text not null check (layer in ('explained','crash')),
  body text not null check (length(body) <= 40000),
  refs jsonb not null check (public.reader_refs_valid(refs, 1)),
  author text not null check (author in ('claude','owner')),
  handoff_id uuid,
  stale boolean not null default false,
  cleared boolean not null default false,
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  tsv tsvector generated always as (to_tsvector('english'::regconfig, body)) stored,
  primary key (user_id,id),
  unique (user_id,source_id,section_id,layer),
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) on delete cascade deferrable,
  check ((author = 'claude') = (handoff_id is not null))
);
create index reader_layers_tsv on public.reader_layers using gin(tsv);

create table public.reader_marks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  kind text not null check (kind in ('highlight','bookmark','note')),
  layer text not null check (layer in ('original','explained','crash')),
  colour text check (colour in ('yellow','pink','green','blue')),
  anchor jsonb not null check (public.reader_quote_valid(anchor)),
  note text check (length(note) <= 4000),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) on delete cascade deferrable
);
create index reader_marks_section on public.reader_marks(user_id,source_id,section_id);

create table public.reader_positions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  layer text not null check (layer in ('original','explained','crash')),
  anchor jsonb check (anchor is null or public.reader_quote_valid(anchor)),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id),
  foreign key (user_id,source_id) references public.sources(user_id,id) on delete cascade deferrable,
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) deferrable
);

create table public.reader_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  layer text not null check (layer in ('original','explained','crash')),
  status text not null check (status in ('unread','reading','skimmed','done','skipped')),
  seconds_read integer not null default 0 check (seconds_read >= 0),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id,section_id,layer),
  foreign key (user_id,source_id) references public.sources(user_id,id) on delete cascade deferrable,
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) deferrable
);

create table public.reader_figures (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  anchor jsonb not null check (public.reader_quote_valid(anchor)),
  spec jsonb not null check (jsonb_typeof(spec) = 'object' and octet_length(spec::text) <= 65536),
  caption text not null default '',
  author text not null check (author in ('claude','owner')),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id,id),
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) on delete cascade deferrable
);
create index reader_figures_section on public.reader_figures(user_id,source_id,section_id);

create table public.reader_plans (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  goal text not null check (goal in ('exam','skim')),
  ends_at timestamptz not null check (isfinite(ends_at)),
  minutes integer not null check (minutes > 0),
  blocks jsonb not null check (public.reader_blocks_valid(blocks)),
  exam_id uuid,
  exam_project_id uuid,
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id,id),
  foreign key (user_id,source_id) references public.sources(user_id,id) on delete cascade deferrable,
  foreign key (user_id,exam_project_id,exam_id) references public.exam_sittings(user_id,project_id,id)
    on delete set null (exam_project_id,exam_id) deferrable,
  check ((exam_id is null) = (exam_project_id is null))
);
create index reader_plans_exam on public.reader_plans(user_id,exam_project_id,exam_id) where exam_id is not null;

create table public.reader_checks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid,
  plan_id uuid,
  block_id text,
  questions jsonb not null check (public.reader_questions_valid(questions)),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id,id),
  unique (user_id,source_id,plan_id,block_id),
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) on delete cascade deferrable,
  foreign key (user_id,source_id,plan_id) references public.reader_plans(user_id,source_id,id) on delete cascade deferrable,
  check ((section_id is not null and plan_id is null and block_id is null) or
    (section_id is null and plan_id is not null and block_id is not null and length(block_id) > 0))
);
create index reader_checks_section on public.reader_checks(user_id,source_id,section_id);

create table public.reader_check_answers (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  check_id uuid not null,
  question_id text not null check (length(question_id) > 0),
  answer jsonb not null check (jsonb_typeof(answer) in ('string','array')),
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  primary key (user_id,id),
  unique (user_id,source_id,check_id,question_id),
  foreign key (user_id,source_id,check_id) references public.reader_checks(user_id,source_id,id) on delete cascade deferrable
);

create table public.reader_turns (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  section_id uuid not null,
  layer text not null check (layer in ('original','explained','crash')),
  anchor jsonb not null check (public.reader_quote_valid(anchor)),
  question text not null check (length(question) between 1 and 4000),
  state text not null default 'waiting' check (state in ('waiting','claimed','answered','cancelled')),
  answer text check (length(answer) between 1 and 20000),
  answer_refs jsonb not null default '[]' check (public.reader_refs_valid(answer_refs, 0)),
  figure_id uuid,
  check_id uuid,
  version integer not null default nextval('lemma_reader_private.revision') check (version > 0),
  tsv tsvector generated always as (to_tsvector('english'::regconfig, coalesce(answer,''))) stored,
  primary key (user_id,id),
  foreign key (user_id,source_id,section_id) references public.reader_sections(user_id,source_id,id) on delete cascade deferrable,
  foreign key (user_id,source_id,figure_id) references public.reader_figures(user_id,source_id,id)
    on delete set null (figure_id) deferrable,
  foreign key (user_id,source_id,check_id) references public.reader_checks(user_id,source_id,id)
    on delete set null (check_id) deferrable,
  check ((state = 'answered') = (answer is not null)),
  check (state = 'answered' or (answer_refs = '[]'::jsonb and figure_id is null and check_id is null))
);
create index reader_turns_section on public.reader_turns(user_id,source_id,section_id);
create index reader_turns_figure on public.reader_turns(user_id,source_id,figure_id) where figure_id is not null;
create index reader_turns_check on public.reader_turns(user_id,source_id,check_id) where check_id is not null;
create index reader_turns_tsv on public.reader_turns using gin(tsv);

-- Security-invoker listing keeps the existing source ACL and the reader's owner policy.
create view public.reader_books with (security_invoker = true) as
select s.user_id, s.id as source_id, s.project_id, s.title, s.page_count, r.structure_version
from public.sources s
join lateral (
  select structure_version from public.reader_sections
  where user_id = s.user_id and source_id = s.id
  order by structure_version desc limit 1
) r on true;
grant select on public.reader_books to authenticated, service_role;

-- The generic journal stores and restores versions as part of the row. Treat
-- normal writes and FK-driven edits alike, and let the trusted undo restore them.
create function public.reader_touch_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('lemma.tool', true) = 'undo'
    and new.version is distinct from old.version
    and current_user not in ('anon','authenticated','service_role') then return new; end if;
  new.version := nextval('lemma_reader_private.revision');
  return new;
end
$$;

do $reader_acl$
declare resource text;
begin
  foreach resource in array array['reader_sections','reader_layers','reader_marks','reader_positions','reader_progress',
    'reader_figures','reader_checks','reader_check_answers','reader_plans','reader_turns']
  loop
    execute format('alter table public.%I enable row level security', resource);
    execute format('create policy reader_owner_read on public.%I for select to authenticated using (user_id = (select auth.uid()))', resource);
    execute format('grant select on public.%I to authenticated, service_role', resource);
    execute format('create trigger lemma_account_delete_write_guard before insert or update or delete on public.%I
      for each row execute function public.lemma_block_account_deletion_writes()', resource);
    if resource <> 'reader_sections' then
      execute format('create trigger reader_touch_version before update on public.%I
        for each row execute function public.reader_touch_version()', resource);
    end if;
    -- Source deletion journals its dependent rows, including reading data.
    -- The history guard prevents undo of a standalone position or progress edit.
    execute format('create trigger lemma_log_change after insert or update or delete on public.%I
      for each row execute function public.log_change()', resource);
    insert into public.lemma_undo_tables(table_name) values (resource);
  end loop;
end
$reader_acl$;

revoke insert, update, delete, truncate, references, trigger on public.reader_sections from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_layers from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_marks from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_positions from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_progress from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_figures from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_checks from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_check_answers from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_plans from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.reader_turns from public, anon, authenticated;

-- App/worker command contracts. The existing generic MCP surface stays disabled
-- for reader resources until reader-specific connector authorization lands.
insert into public.lemma_command_resources(resource,command_fn,mcp_ok,"schema") values
  ('reader_sections','reader_command',false,'{"operations":["replace"],"fields":["sections"]}'),
  ('reader_layers','reader_command',false,'{"operations":["set","clear"],"fields":["body","refs","structure_version","handoff_id"]}'),
  ('reader_marks','reader_command',false,'{"operations":["create","update","delete"],"fields":["section_id","kind","layer","colour","anchor","note"]}'),
  ('reader_positions','reader_command',false,'{"operations":["set"],"fields":["section_id","layer","anchor"]}'),
  ('reader_progress','reader_command',false,'{"operations":["set"],"fields":["status","seconds_read"]}'),
  ('reader_figures','reader_command',false,'{"operations":["create","update","delete"],"fields":["section_id","anchor","spec","caption"]}'),
  ('reader_checks','reader_command',false,'{"operations":["create"],"fields":["section_id","plan_id","block_id","questions"]}'),
  ('reader_check_answers','reader_command',false,'{"operations":["answer"],"fields":["answer"]}'),
  ('reader_plans','reader_command',false,'{"operations":["create","update","delete"],"fields":["goal","ends_at","minutes","blocks","exam_id"]}'),
  ('reader_turns','reader_command',false,'{"operations":["ask","cancel"],"fields":["section_id","layer","anchor","question"]}');

create function public.reader_check_refs(p_owner uuid, p_source uuid, refs jsonb)
returns void language plpgsql set search_path = '' as $$
declare ref jsonb;
begin
  for ref in select * from jsonb_array_elements(refs) loop
    if ref->>'kind' = 'section' and not exists (
      select 1 from public.reader_sections where user_id = p_owner and source_id = p_source
        and id = (ref->>'section_id')::uuid
    ) then raise exception 'Reader section reference is outside this book' using errcode = '23503'; end if;
    if ref->>'kind' = 'page' and not exists (
      select 1 from public.sources where user_id = p_owner and id = p_source and page_count >= (ref->>'page')::integer
    ) and not exists (
      select 1 from public.source_pages where user_id = p_owner and source_id = p_source and page = (ref->>'page')::integer
    ) then raise exception 'Reader page reference is outside this book' using errcode = '23503'; end if;
  end loop;
end
$$;

create function public.reader_plan_blocks(p_owner uuid, p_source uuid, p_plan uuid, blocks jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare normalized jsonb;
begin
  if exists (
    select 1 from jsonb_array_elements(blocks) as b(block)
    cross join lateral jsonb_array_elements_text(block->'section_ids') as ids(section_id)
    where not exists (select 1 from public.reader_sections s
      where (s.user_id,s.source_id,s.id) = (p_owner,p_source,section_id::uuid))
  ) then raise exception 'Plan sections must belong to this book' using errcode = '23503'; end if;
  if exists (
    select 1 from jsonb_array_elements(blocks) as b(block)
    where (block->>'check_id') is not null and not exists (
      select 1 from public.reader_checks c where (c.user_id,c.source_id,c.plan_id,c.block_id,c.id) =
        (p_owner,p_source,p_plan,block->>'id',(block->>'check_id')::uuid)
    )
  ) then raise exception 'A plan block check must belong to that block' using errcode = '23503'; end if;

  -- Retained blocks keep their checks if the patch omits the link. Removing
  -- a block removes its check and answers inside the same reversible action.
  select jsonb_agg(case when c.id is null then block else block || jsonb_build_object('check_id',c.id) end order by ord)
    into normalized
  from jsonb_array_elements(blocks) with ordinality as b(block,ord)
  left join public.reader_checks c on (c.user_id,c.source_id,c.plan_id,c.block_id) =
    (p_owner,p_source,p_plan,block->>'id');
  delete from public.reader_checks c where (c.user_id,c.source_id,c.plan_id) = (p_owner,p_source,p_plan)
    and not exists (select 1 from jsonb_array_elements(blocks) as b(block) where block->>'id' = c.block_id);
  return normalized;
end
$$;

-- JSON citations and block members are book-scoped like relational references.
-- Keep them valid if generic undo removes a section that they still refer to.
create function public.reader_section_delete_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.reader_sections s where (s.user_id,s.source_id,s.id) = (old.user_id,old.source_id,old.id)) then
    return null;
  end if;
  if exists (
    select 1 from public.reader_layers l cross join lateral jsonb_array_elements(l.refs) as r(ref)
    where (l.user_id,l.source_id) = (old.user_id,old.source_id) and ref->>'kind' = 'section'
      and (ref->>'section_id')::uuid = old.id
  ) or exists (
    select 1 from public.reader_turns t cross join lateral jsonb_array_elements(t.answer_refs) as r(ref)
    where (t.user_id,t.source_id) = (old.user_id,old.source_id) and ref->>'kind' = 'section'
      and (ref->>'section_id')::uuid = old.id
  ) or exists (
    select 1 from public.reader_plans p cross join lateral jsonb_array_elements(p.blocks) as b(block)
    cross join lateral jsonb_array_elements_text(block->'section_ids') as ids(section_id)
    where (p.user_id,p.source_id) = (old.user_id,old.source_id) and section_id::uuid = old.id
  ) then raise exception 'Reader section is still referenced by this book' using errcode = '23503'; end if;
  return null;
end
$$;
create constraint trigger reader_section_delete_refs after delete on public.reader_sections
  deferrable initially deferred for each row execute function public.reader_section_delete_refs();

-- Undo links the inverse here after applying changes in its transaction.
-- Check dependencies across rows in both directions, using the net state of
-- the intervening journal changes so undo and redo participate in order.
create function public.reader_history_undo_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ignored_section_fields constant text[] := array['structure_version','tsv'];
begin
  if exists (
    select 1 from public.action_changes where action_no = new.undoes
      and table_name in ('reader_positions','reader_progress')
  ) and not exists (
    select 1 from public.action_changes where action_no = new.undoes
      and table_name not in ('reader_positions','reader_progress')
  ) then
    raise exception 'Reader position and progress edits are audit-only' using errcode = '0A000';
  end if;

  if exists (
    select 1 from public.action_changes where action_no = new.undoes and table_name = 'reader_sections'
  ) then
    if exists (
      with affected as (
        select c.row_pk->>'id' as id, coalesce(c.new,c.old)->>'source_id' as source_id
        from public.action_changes c
        where c.action_no = new.undoes and c.table_name = 'reader_sections'
          and c.old - ignored_section_fields is distinct from c.new - ignored_section_fields
      ), latest_annotations as (
        select distinct on (c.table_name,c.row_pk) c.new as snapshot,
          first_value(c.old) over (partition by c.table_name,c.row_pk order by a.no,c.seq) as previous_snapshot
        from public.actions a join public.action_changes c on c.action_no = a.no
        where a.user_id = new.user_id and a.no > new.undoes and a.no < new.no
          and c.table_name in ('reader_layers','reader_marks')
        order by c.table_name,c.row_pk,a.no desc,c.seq desc
      )
      select 1 from latest_annotations
      join affected s on s.source_id = snapshot->>'source_id'
        and (s.id = snapshot->>'section_id' or exists (
          select 1 from jsonb_array_elements(snapshot->'refs') as r(ref)
          where ref->>'kind' = 'section' and lower(ref->>'section_id') = s.id
        ))
      where snapshot is distinct from previous_snapshot
    ) then
      raise exception 'Undo newer reader layers or marks before restoring this outline' using errcode = '40001';
    end if;
  elsif exists (
    with dependencies as (
      select distinct (c.new->>'source_id')::uuid as source_id, d.section_id
      from public.action_changes c
      cross join lateral (
        select (c.new->>'section_id')::uuid as section_id
        union all
        select (ref->>'section_id')::uuid from jsonb_array_elements(c.new->'refs') as r(ref)
        where ref->>'kind' = 'section'
      ) d
      where c.action_no = new.no and c.table_name in ('reader_layers','reader_marks') and c.new is not null
    )
    select 1 from dependencies d
    join lateral (
      select c.old from public.action_changes c
      where c.table_name = 'reader_sections' and c.row_pk = jsonb_build_object('user_id',new.user_id,'id',d.section_id)
        and c.action_no > new.undoes and c.action_no < new.no
        and c.old - ignored_section_fields is distinct from c.new - ignored_section_fields
      order by c.action_no,c.seq limit 1
    ) earlier on true
    left join public.reader_sections s on (s.user_id,s.source_id,s.id) = (new.user_id,d.source_id,d.section_id)
    where earlier.old - ignored_section_fields is distinct from to_jsonb(s) - ignored_section_fields
  ) then
    raise exception 'Restore the previous reader outline before restoring this layer or mark' using errcode = '40001';
  end if;
  return new;
end
$$;
create trigger reader_history_undo_guard after update of undoes on public.actions
  for each row when (new.undoes is not null and old.undoes is distinct from new.undoes)
  execute function public.reader_history_undo_guard();

-- Check the final row after deferred FK restoration by generic undo/redo.
create function public.reader_journalled_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare refs jsonb;
begin
  if tg_table_name = 'reader_layers' then
    select l.refs into refs from public.reader_layers l where (l.user_id,l.id) = (new.user_id,new.id);
  else
    select t.answer_refs into refs from public.reader_turns t where (t.user_id,t.id) = (new.user_id,new.id);
  end if;
  if refs is not null then perform public.reader_check_refs(new.user_id,new.source_id,refs); end if;
  return null;
end
$$;
create constraint trigger reader_layer_refs after insert or update of refs on public.reader_layers
  deferrable initially deferred for each row execute function public.reader_journalled_refs();
create constraint trigger reader_turn_refs after insert or update of answer_refs on public.reader_turns
  deferrable initially deferred for each row execute function public.reader_journalled_refs();

-- Start is counted in Unicode characters, as are the quote limits. A repeated
-- best match returns a score but no offset so callers can leave a mark attached
-- to its previous section when the replacement is ambiguous.
create function public.reader_quote_hit(body text, quote jsonb)
returns table(start_at integer, score integer)
language plpgsql immutable set search_path = '' as $$
declare
  exact text := quote->>'exact';
  prefix text := quote->>'prefix';
  suffix text := quote->>'suffix';
  candidate record;
  first_at integer;
begin
  if body is null or exact = '' then return; end if;
  for candidate in
    select * from (values
      (prefix || exact || suffix, length(prefix), (prefix <> '')::int + (suffix <> '')::int),
      (prefix || exact, length(prefix), (prefix <> '')::int),
      (exact || suffix, 0, (suffix <> '')::int),
      (exact, 0, 0)
    ) as patterns(needle, prefix_length, context_score)
  loop
    first_at := strpos(body, candidate.needle);
    if first_at = 0 then continue; end if;
    score := candidate.context_score;
    start_at := case when strpos(substr(body, first_at + 1), candidate.needle) = 0
      then first_at + candidate.prefix_length - 1 end;
    return next;
  end loop;
end
$$;

create function public.reader_reanchor_marks(p_owner uuid, p_source uuid, changed_sections uuid[])
returns void language plpgsql set search_path = '' as $$
declare
  mark public.reader_marks%rowtype;
  best record;
  next_anchor jsonb;
begin
  for mark in
    select m.* from public.reader_marks m
    join public.reader_sections s on (s.user_id,s.source_id,s.id) = (m.user_id,m.source_id,m.section_id)
    where (m.user_id,m.source_id) = (p_owner,p_source) and (
      not s.active or (m.layer = 'original' and (
        s.id = any(changed_sections) or strpos(s.body, m.anchor->>'exact') = 0))
    )
  loop
    -- Quote context outranks page hints and stable section IDs. Tied matches
    -- keep the complete original anchor on the last known section.
    with candidates as (
      select s.id, h.start_at,
        h.score,
        coalesce((mark.anchor->>'page')::int between s.page_from and s.page_to, false) as on_page,
        s.id = mark.section_id as same_section
      from public.reader_sections s
      left join public.reader_layers l on (l.user_id,l.source_id,l.section_id,l.layer) =
        (s.user_id,s.source_id,s.id,mark.layer) and not l.cleared
      cross join lateral public.reader_quote_hit(
        case when mark.layer = 'original' then s.body else l.body end, mark.anchor
      ) h
      where (s.user_id,s.source_id) = (p_owner,p_source) and s.active and h.score is not null
        and (mark.layer = 'original' or l.id is not null)
      union all
      select s.id, null, 0, true, s.id = mark.section_id
      from public.reader_sections s
      where (s.user_id,s.source_id) = (p_owner,p_source) and s.active
        and mark.layer = 'original' and mark.anchor->>'exact' = ''
        and (mark.anchor->>'page')::int between s.page_from and s.page_to
    ), ranked as (
      select *, dense_rank() over (order by score desc, on_page desc, same_section desc) as rank
      from candidates
    ), distinct_matches as (
      select id, start_at from ranked where rank = 1 group by id, start_at
    )
    select m.id, m.start_at, s.page_from, s.page_to, count(*) over () as ties into best
    from distinct_matches m join public.reader_sections s
      on (s.user_id,s.source_id,s.id) = (p_owner,p_source,m.id)
    limit 1;

    if not found or best.ties <> 1 or (best.start_at is null and mark.anchor->>'exact' <> '') then continue; end if;
    next_anchor := mark.anchor;
    if best.start_at is not null and (best.id <> mark.section_id or mark.anchor ? 'start') then
      next_anchor := next_anchor || jsonb_build_object(
        'start', best.start_at, 'end', best.start_at + length(mark.anchor->>'exact'));
    elsif best.id <> mark.section_id then
      next_anchor := next_anchor - array['start','end'];
    end if;
    -- A stale hint can draw a mark to a duplicate on a later rebuild.
    -- Only the original layer is confined to the section's page range.
    if mark.layer = 'original' and best.page_from is not null
      and (next_anchor->>'page')::int not between best.page_from and best.page_to then
      next_anchor := next_anchor - 'page';
      if best.page_from = best.page_to then
        next_anchor := next_anchor || jsonb_build_object('page',best.page_from);
      end if;
    end if;
    if (best.id, next_anchor) is distinct from (mark.section_id, mark.anchor) then
      update public.reader_marks set section_id = best.id, anchor = next_anchor
      where (user_id,id) = (p_owner,mark.id);
    end if;
  end loop;
end
$$;

create function public.reader_replace_structure(p_owner uuid, p_source uuid, next_version integer, sections jsonb)
returns void language plpgsql set search_path = '' as $$
declare affected uuid[]; written integer; previous_empty_head uuid;
begin
  if jsonb_typeof(sections) is distinct from 'array' then
    raise exception 'Reader sections must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(sections) = 0 and not exists (
    select 1 from public.reader_sections where (user_id,source_id) = (p_owner,p_source)
  ) then
    raise exception 'A new book needs at least one section' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(sections) as x(section)
    where not public.reader_object(section,
      array['id','parent_id','ord','kind','label','title','page_from','page_to','anchor','body','words','minutes'],
      array['id','ord','kind','title'])
      or not public.reader_text(section->'id', 1) or not public.reader_integer(section->'ord', 0)
      or not public.reader_text(section->'kind', 1) or not public.reader_text(section->'title', 0)
      or (section ? 'body' and not public.reader_text(section->'body', 0, 60000))
  ) then raise exception 'Invalid reader section fields' using errcode = '22023'; end if;

  if exists (
    select 1 from jsonb_to_recordset(sections) as s(id uuid, parent_id uuid, ord integer)
    group by parent_id,ord having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(sections) as s(id uuid) group by id having count(*) > 1
  ) then raise exception 'Duplicate reader section ID or sibling order' using errcode = '22023'; end if;
  if (with recursive incoming as (
    select * from jsonb_to_recordset(sections) as s(id uuid, parent_id uuid)
  ), tree(id) as (
    select id from incoming where parent_id is null
    union all
    select i.id from incoming i join tree t on i.parent_id = t.id
  ) select count(*) from tree) <> jsonb_array_length(sections) then
    raise exception 'Reader section parents must form a tree within this book' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.reader_sections where (user_id,source_id) = (p_owner,p_source) and active
  ) then
    select id into previous_empty_head from public.reader_sections
    where (user_id,source_id) = (p_owner,p_source)
    order by structure_version desc, id limit 1;
  end if;

  select array_agg(s.id) into affected
  from public.reader_sections s
  left join jsonb_to_recordset(sections) as n(id uuid, parent_id uuid, ord integer, kind text, label text,
    title text, page_from integer, page_to integer, anchor text, body text, words integer, minutes jsonb) using (id)
  where (s.user_id,s.source_id) = (p_owner,p_source) and (
    (s.active and n.id is null) or (n.id is not null and (
      not s.active or (s.parent_id,s.ord,s.kind,s.label,s.title,s.page_from,s.page_to,s.anchor,s.body,s.words,s.minutes)
        is distinct from (n.parent_id,n.ord,n.kind,n.label,n.title,n.page_from,n.page_to,n.anchor,
          coalesce(n.body,''),coalesce(n.words,0),coalesce(n.minutes,'{}'::jsonb))
    ))
  );

  -- Retired sections keep dependent reading data and remain available by ID.
  -- The active outline and all affected layers/marks change in one transaction.
  update public.reader_sections s set active = false, structure_version = next_version
  where (s.user_id,s.source_id) = (p_owner,p_source) and s.active and not exists (
    select 1 from jsonb_to_recordset(sections) as n(id uuid) where n.id = s.id
  );
  insert into public.reader_sections as s (
    user_id, id, source_id, parent_id, ord, kind, label, title, page_from, page_to, anchor, body, words, minutes, structure_version
  )
  select p_owner, n.id, p_source, n.parent_id, n.ord, n.kind, n.label, n.title, n.page_from, n.page_to, n.anchor,
    coalesce(n.body,''), coalesce(n.words,0), coalesce(n.minutes,'{}'::jsonb), next_version
  from jsonb_to_recordset(sections) as n(id uuid, parent_id uuid, ord integer, kind text, label text,
    title text, page_from integer, page_to integer, anchor text, body text, words integer, minutes jsonb)
  on conflict (user_id,id) do update set
    parent_id = excluded.parent_id, ord = excluded.ord, kind = excluded.kind, label = excluded.label,
    title = excluded.title, page_from = excluded.page_from, page_to = excluded.page_to, anchor = excluded.anchor,
    body = excluded.body, words = excluded.words, minutes = excluded.minutes, structure_version = next_version, active = true
  where s.source_id = p_source;
  get diagnostics written = row_count;
  if written <> jsonb_array_length(sections) then
    raise exception 'A reader section ID is already used in another book' using errcode = '23505';
  end if;
  -- When the previous outline is empty, keep its version row in this
  -- journal action. Undo must see the overlap even if new IDs reopen it.
  update public.reader_sections set structure_version = next_version
  where (user_id,id) = (p_owner,previous_empty_head) and structure_version <> next_version;

  update public.reader_layers set stale = true
  where (user_id,source_id) = (p_owner,p_source) and section_id = any(affected);
  perform public.reader_reanchor_marks(p_owner, p_source, affected);
end
$$;

-- Only reader_command can pass a resource name or edited columns to this helper.
-- Format identifiers and bind values separately. Inserting only supplied
-- columns preserves table defaults; updates cannot change identity columns.
create function public.reader_write_row(
  resource text, p_owner uuid, p_source uuid, p_id uuid, patch jsonb, write_kind text
) returns jsonb language plpgsql set search_path = '' as $$
declare columns text; assignments text; row_data jsonb;
begin
  if write_kind = 'delete' then
    execute format('delete from public.%I t where (t.user_id,t.source_id,t.id) = ($1,$2,$3) returning to_jsonb(t)',resource)
      into row_data using p_owner,p_source,p_id;
  elsif write_kind = 'insert' then
    patch := patch || jsonb_build_object('user_id',p_owner,'source_id',p_source,'id',p_id);
    select string_agg(format('%I',k),',' order by k) into columns from jsonb_object_keys(patch) as keys(k);
    execute format('insert into public.%1$I as t (%2$s)
      select %2$s from jsonb_populate_record(null::public.%1$I,$1) returning to_jsonb(t)',resource,columns)
      into row_data using patch;
  else
    select string_agg(format('%1$I = r.%1$I',k),',' order by k)
      into assignments from jsonb_object_keys(patch) as keys(k);
    execute format('update public.%1$I t set %2$s from jsonb_populate_record(null::public.%1$I,$1) r
      where (t.user_id,t.source_id,t.id) = ($2,$3,$4) returning to_jsonb(t)',resource,assignments)
      into row_data using patch,p_owner,p_source,p_id;
  end if;
  return row_data;
end
$$;

create function public.reader_command(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $reader_command$
declare
  owner_id uuid := auth.uid();
  operation_id uuid;
  v_resource text;
  v_operation text;
  target jsonb;
  target_fields text[];
  patch jsonb;
  definition jsonb;
  allowed_fields text[];
  v_source_id uuid;
  row_id uuid;
  v_section_id uuid;
  layer_name text;
  v_check_id uuid;
  v_question_id text;
  v_plan_id uuid;
  block_index integer;
  v_plan_version integer;
  v_author text := 'owner';
  exam_project uuid;
  expected integer;
  current_version integer;
  next_version integer;
  section_version integer;
  row_data jsonb;
  receipt jsonb;
  changed jsonb;
  v_action_no bigint;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not public.reader_object(p, array['operationId','schemaVersion','resource','operation','target','expectedVersion','patch'],
       array['operationId','schemaVersion','resource','operation','target','expectedVersion'])
    or p->'schemaVersion' is distinct from '1'::jsonb
    or not public.reader_text(p->'operationId', 1)
    or not public.reader_integer(p->'expectedVersion', 0)
  then raise exception 'Invalid reader command envelope' using errcode = '22023'; end if;
  operation_id := (p->>'operationId')::uuid;
  expected := (p->>'expectedVersion')::integer;
  v_resource := p->>'resource';
  v_operation := p->>'operation';
  target := p->'target';
  patch := coalesce(p->'patch','{}'::jsonb);

  select r."schema" into definition from public.lemma_command_resources r
    where r.resource = v_resource and r.command_fn = 'reader_command';
  if definition is null or v_operation is null or not (definition->'operations' ? v_operation) then
    raise exception 'Unsupported reader resource or operation' using errcode = '22023';
  end if;
  select array(select jsonb_array_elements_text(definition->'fields')) into allowed_fields;
  if v_operation in ('clear','delete','cancel') then allowed_fields := '{}'; end if;
  if not public.reader_object(patch, allowed_fields) then
    raise exception 'Unknown or invalid reader patch fields' using errcode = '22023';
  end if;

  target_fields := case v_resource
    when 'reader_sections' then array['source_id']
    when 'reader_positions' then array['source_id']
    when 'reader_layers' then array['source_id','section_id','layer']
    when 'reader_progress' then array['source_id','section_id','layer']
    when 'reader_check_answers' then array['source_id','check_id','question_id']
    else array['source_id','id'] end;
  if not public.reader_object(target, target_fields, array['source_id'])
    or not public.reader_text(target->'source_id', 1)
    or (v_operation in ('update','delete','cancel') and not public.reader_text(target->'id', 1))
    or (target ? 'id' and not public.reader_text(target->'id', 1))
  then raise exception 'Invalid reader target' using errcode = '22023'; end if;
  if (v_operation in ('create','ask') and expected <> 0)
     or (v_operation in ('clear','update','delete','cancel') and expected = 0) then
    raise exception 'Invalid expectedVersion for reader operation' using errcode = '22023';
  end if;
  v_source_id := (target->>'source_id')::uuid;
  row_id := (target->>'id')::uuid;

  if not exists (select 1 from public.sources s where (s.user_id,s.id) = (owner_id,v_source_id)) then
    raise exception 'Reader source not found' using errcode = 'P0002';
  end if;
  receipt := public.lemma_trusted_receipt_begin(owner_id, operation_id, v_resource, p);
  if receipt is not null then
    if receipt ? 'changed' then return receipt; end if;
    return receipt || jsonb_build_object('changed','[]'::jsonb,'actionNo',null,
      'conflict',jsonb_build_object('reason','operationId reused with a different payload'));
  end if;

  -- Take locks in the same table order as undo, before locking the source.
  -- The source row serializes command transactions for one book, including
  -- first writes to a natural key that has no row to lock yet.
  lock table public.reader_check_answers, public.reader_checks, public.reader_figures, public.reader_layers,
    public.reader_marks, public.reader_plans, public.reader_positions, public.reader_progress, public.reader_sections,
    public.reader_turns in row exclusive mode;
  perform 1 from public.sources s where (s.user_id,s.id) = (owner_id, v_source_id) for no key update;
  if not found then raise exception 'Reader source not found' using errcode = 'P0002'; end if;

  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','reader_command',true);
    perform set_config('lemma.summary',v_resource || ' ' || v_operation,true);
  elsif current_setting('lemma.source',true) = 'claude' then
    v_author := 'claude';
  end if;

  -- Exam deletion takes its parent row lock before clearing plan links.
  -- Keep that order when setting a link, and lock an existing command
  -- target before reading its version so concurrent FK edits are visible.
  if v_resource = 'reader_plans' and patch->>'exam_id' is not null then
    select e.project_id into exam_project from public.exam_sittings e
      where (e.user_id,e.id) = (owner_id,(patch->>'exam_id')::uuid) for key share;
  end if;
  if v_resource in ('reader_layers','reader_progress') then
    v_section_id := (target->>'section_id')::uuid;
    layer_name := target->>'layer';
    if v_section_id is null or coalesce(layer_name,'') not in ('original','explained','crash')
      or (v_resource = 'reader_layers' and layer_name = 'original') then
      raise exception 'Invalid reader section or layer target' using errcode = '22023';
    end if;
    execute format('select to_jsonb(t) from public.%I t
      where (t.user_id,t.source_id,t.section_id,t.layer) = ($1,$2,$3,$4) for no key update',v_resource)
      into row_data using owner_id,v_source_id,v_section_id,layer_name;
  elsif v_resource = 'reader_positions' then
    select to_jsonb(t) into row_data from public.reader_positions t
      where (t.user_id,t.source_id) = (owner_id,v_source_id) for no key update;
  elsif v_resource = 'reader_check_answers' then
    v_check_id := (target->>'check_id')::uuid;
    v_question_id := target->>'question_id';
    if v_check_id is null or not public.reader_text(target->'question_id', 1) then
      raise exception 'Invalid reader check answer target' using errcode = '22023';
    end if;
    select to_jsonb(t) into row_data from public.reader_check_answers t
      where (t.user_id,t.source_id,t.check_id,t.question_id) = (owner_id,v_source_id,v_check_id,v_question_id) for no key update;
  elsif v_resource <> 'reader_sections' and row_id is not null then
    execute format('select to_jsonb(t) from public.%I t
      where (t.user_id,t.source_id,t.id) = ($1,$2,$3) for no key update',v_resource)
      into row_data using owner_id,v_source_id,row_id;
  end if;

  if v_resource = 'reader_sections' then
    select coalesce(max(s.structure_version),0) into current_version
      from public.reader_sections s where (s.user_id,s.source_id) = (owner_id,v_source_id);
  else
    current_version := coalesce((row_data->>'version')::integer,0);
  end if;

  if expected <> current_version then
    receipt := jsonb_build_object('operationId',operation_id,'status','conflict','changed','[]'::jsonb,'actionNo',null,
      'conflict',jsonb_build_object('expectedVersion',expected,'currentVersion',current_version));
    return public.lemma_trusted_receipt_finish(owner_id,operation_id,v_resource,p,receipt);
  end if;
  if exists (select 1 from public.actions where txid = txid_current()) then
    raise exception 'Reader commands require a new journal transaction' using errcode = '22023';
  end if;

  if v_resource = 'reader_sections' then
    next_version := nextval('lemma_reader_private.revision');
    perform public.reader_replace_structure(owner_id,v_source_id,next_version,patch->'sections');
    changed := jsonb_build_array(jsonb_build_object('id',v_source_id,'version',next_version));
  else
    row_id := coalesce((row_data->>'id')::uuid,row_id,gen_random_uuid());
    if v_operation = 'set' and v_resource in ('reader_layers','reader_progress') then
      select s.structure_version into section_version from public.reader_sections s
      where (s.user_id,s.source_id,s.id) = (owner_id,v_source_id,v_section_id) and s.active;
      if not found then raise exception 'Active reader section not found' using errcode = 'P0002'; end if;
      if current_version = 0 then
        patch := patch || jsonb_build_object('section_id',v_section_id,'layer',layer_name);
      end if;
    elsif patch ? 'section_id' and patch->>'section_id' is not null and not exists (
      select 1 from public.reader_sections s
      where (s.user_id,s.source_id,s.id) = (owner_id,v_source_id,(patch->>'section_id')::uuid) and s.active
    ) then raise exception 'Active reader section not found' using errcode = 'P0002';
    end if;

    case v_resource
      when 'reader_layers' then
        if v_operation = 'clear' then
          if (row_data->>'cleared')::boolean then
            raise exception 'Reader layer is already cleared' using errcode = '22023';
          end if;
          patch := jsonb_build_object('cleared',true);
        else
          if not public.reader_text(patch->'body',0,40000) or not public.reader_refs_valid(patch->'refs',1)
             or not public.reader_integer(patch->'structure_version',1) then
            raise exception 'Reader layer requires a body, references and structure version' using errcode = '22023';
          end if;
          if (patch->>'structure_version')::integer <> section_version then
            receipt := jsonb_build_object('operationId',operation_id,'status','conflict','changed','[]'::jsonb,'actionNo',null,
              'conflict',jsonb_build_object('expectedVersion',expected,'currentVersion',current_version,
                'structureVersion',section_version,'reason','Reader structure changed'));
            return public.lemma_trusted_receipt_finish(owner_id,operation_id,v_resource,p,receipt);
          end if;
          if (patch->>'handoff_id' is not null) <> (v_author = 'claude') then
            raise exception 'A Claude layer requires a trusted reader handoff' using errcode = '22023';
          end if;
          patch := (patch - 'structure_version') || jsonb_build_object(
            'author',v_author,'handoff_id',patch->'handoff_id','cleared',false,'stale',false);
        end if;
      when 'reader_positions' then
        if not (patch ?& array['section_id','layer']) then
          raise exception 'Reader position requires a section and layer' using errcode = '22023';
        end if;
        patch := patch || jsonb_build_object('anchor',patch->'anchor');
      when 'reader_figures' then
        if v_operation = 'create' or patch ? 'spec' then
          patch := patch || jsonb_build_object('author',v_author);
        end if;
      when 'reader_plans' then
        if patch ? 'blocks' then
          if not public.reader_blocks_valid(patch->'blocks') then
            raise exception 'Invalid reader plan blocks' using errcode = '22023';
          end if;
          patch := jsonb_set(patch, '{blocks}', public.reader_plan_blocks(owner_id,v_source_id,row_id,patch->'blocks'));
        end if;
        if patch ? 'exam_id' then
          if patch->>'exam_id' is not null and exam_project is null then
            raise exception 'Reader exam not found' using errcode = 'P0002';
          end if;
          patch := patch || jsonb_build_object('exam_project_id',exam_project);
        end if;
      when 'reader_checks' then
        v_plan_id := (patch->>'plan_id')::uuid;
        if v_plan_id is not null then
          select ord::integer - 1 into block_index from public.reader_plans r
            cross join lateral jsonb_array_elements(r.blocks) with ordinality as b(block,ord)
            where (r.user_id,r.source_id,r.id) = (owner_id,v_source_id,v_plan_id)
              and block->>'id' = patch->>'block_id' and block->>'check_id' is null for no key update of r;
          if not found then raise exception 'Available reader plan block not found' using errcode = 'P0002'; end if;
        end if;
      when 'reader_check_answers' then
        if not exists (select 1 from public.reader_checks c
          cross join lateral jsonb_array_elements(c.questions) as q(question)
          where (c.user_id,c.source_id,c.id) = (owner_id,v_source_id,v_check_id)
            and question->>'id' = v_question_id and public.reader_response_valid(question,patch->'answer')) then
          raise exception 'Invalid answer for this reader check question' using errcode = '22023';
        end if;
        if current_version = 0 then patch := patch || jsonb_build_object('check_id',v_check_id,'question_id',v_question_id); end if;
      when 'reader_turns' then
        if v_operation = 'cancel' then
          if row_data->>'state' not in ('waiting','claimed') then
            raise exception 'Only a waiting or claimed reader turn can be cancelled' using errcode = '22023';
          end if;
          patch := jsonb_build_object('state','cancelled');
        end if;
      else null;
    end case;

    if v_operation <> 'delete' and patch = '{}'::jsonb then
      raise exception 'Reader patch must change at least one field' using errcode = '22023';
    end if;
    row_data := public.reader_write_row(v_resource,owner_id,v_source_id,row_id,patch,
      case when v_operation = 'delete' then 'delete' when current_version = 0 then 'insert' else 'update' end);
    changed := jsonb_build_array(jsonb_build_object('id',row_id,'version',(row_data->>'version')::integer));

    if v_resource = 'reader_checks' and v_plan_id is not null then
      update public.reader_plans r set blocks = jsonb_set(r.blocks,array[block_index::text,'check_id'],to_jsonb(row_id))
      where (r.user_id,r.source_id,r.id) = (owner_id,v_source_id,v_plan_id) returning r.version into v_plan_version;
      changed := changed || jsonb_build_array(jsonb_build_object('id',v_plan_id,'version',v_plan_version,'resource','reader_plans'));
    end if;
  end if;

  select a.no into v_action_no from public.actions a where a.txid = txid_current() and a.user_id = owner_id;
  if v_action_no is null then raise exception 'Reader mutation has no journal action'; end if;
  receipt := jsonb_build_object('operationId',operation_id,'status','ok','changed',changed,'actionNo',v_action_no);
  return public.lemma_trusted_receipt_finish(owner_id,operation_id,v_resource,p,receipt);
end
$reader_command$;

revoke all on function public.reader_object(jsonb,text[],text[]), public.reader_integer(jsonb,integer),
  public.reader_text(jsonb,integer,integer), public.reader_quote_valid(jsonb), public.reader_minutes_valid(jsonb),
  public.reader_refs_valid(jsonb,integer), public.reader_response_valid(jsonb,jsonb), public.reader_questions_valid(jsonb),
  public.reader_blocks_valid(jsonb), public.reader_touch_version(), public.reader_check_refs(uuid,uuid,jsonb),
  public.reader_plan_blocks(uuid,uuid,uuid,jsonb), public.reader_section_delete_refs(), public.reader_history_undo_guard(),
  public.reader_journalled_refs(),
  public.reader_quote_hit(text,jsonb), public.reader_reanchor_marks(uuid,uuid,uuid[]),
  public.reader_replace_structure(uuid,uuid,integer,jsonb), public.reader_write_row(text,uuid,uuid,uuid,jsonb,text)
  from public, anon, authenticated, service_role;
revoke all on function public.reader_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.reader_command(jsonb) to authenticated, service_role;
