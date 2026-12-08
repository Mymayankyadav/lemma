-- OS-L43: derived, first-party search. The source tables remain authoritative.
create table public.search_documents (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('card','concept','note','source','book','book_section',
    'task','calendar_block','deadline','project','memory','collection','collection_row','capture',
    'activity','mail','proposal','pinned_answer','research_report')),
  ref_id text not null,
  title text not null,
  body text not null default '' check (char_length(body) <= 2000),
  url text,
  host text,
  subject_id uuid,
  updated_at timestamptz not null,
  tsv tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, title), 'A')
    || setweight(to_tsvector('simple'::regconfig, body), 'B')
  ) stored,
  unique (kind, ref_id)
);
alter table public.search_documents enable row level security;
create policy search_documents_owner_read on public.search_documents for select to authenticated
  using (
    owner_id = (select auth.uid())
    -- Life's source policies also exclude delegated OAuth sessions.
    and (
      (kind not in ('memory','collection','collection_row','activity','mail','research_report') and ref_id not like 'life:%')
      or owner_id = (select lemma_life.first_party_owner())
    )
    -- Read the original ACL where it depends on another row or on time.
    -- Project archives and Life expiry take effect even without a source write.
    and case
      when kind = 'project' then exists (
        select 1 from public.projects p
        where (p.user_id, p.id) = (search_documents.owner_id, ref_id::uuid)
      )
      when kind = 'card' then exists (
        select 1 from public.notes n
        where (n.user_id, n.id) = (search_documents.owner_id, ref_id::uuid)
      )
      when kind = 'concept' then exists (
        select 1 from public.subjects s
        where (s.user_id, s.id) = (search_documents.owner_id, search_documents.subject_id)
      )
      when kind in ('source','book') then exists (
        select 1 from public.sources s
        where (s.user_id, s.id) = (search_documents.owner_id, ref_id::uuid)
      )
      when kind = 'book_section' then exists (
        select 1 from public.reader_sections r
        join public.sources s on (s.user_id, s.id) = (r.user_id, r.source_id)
        where (r.user_id, r.id) = (search_documents.owner_id, split_part(ref_id, ':', 2)::uuid) and r.active
      )
      when kind = 'pinned_answer' then exists (
        select 1 from public.reader_turns t
        join public.reader_sections r on (r.user_id, r.id) = (t.user_id, t.section_id)
        join public.sources s on (s.user_id, s.id) = (r.user_id, r.source_id)
        where (t.user_id, t.id) = (search_documents.owner_id, split_part(ref_id, ':', 2)::uuid) and r.active
      )
      when kind = 'note' and ref_id like 'reader:%' then exists (
        select 1 from public.reader_marks m
        join public.reader_sections r on (r.user_id, r.id) = (m.user_id, m.section_id)
        join public.sources s on (s.user_id, s.id) = (r.user_id, r.source_id)
        where (m.user_id, m.id) = (search_documents.owner_id, split_part(ref_id, ':', 3)::uuid) and r.active
      )
      when kind = 'proposal' and ref_id not like 'life:%' then exists (
        select 1 from public.proposals p
        where (p.user_id, p.id) = (search_documents.owner_id, ref_id::uuid)
      )
      when kind = 'activity' then exists (
        select 1 from public.life_activity_items a
        where (a.user_id, a.id) = (search_documents.owner_id, split_part(ref_id, ':', 2)::uuid)
      )
      when kind = 'mail' then exists (
        select 1 from public.life_mail_messages m
        where (m.user_id, m.id) = (search_documents.owner_id, split_part(ref_id, ':', 2)::uuid)
      )
      else true
    end
  );
revoke insert, update, delete, truncate on table public.search_documents from anon, authenticated;
grant select on table public.search_documents to authenticated;

-- Shared projection for the write trigger and backfill. A null title denotes a
-- source row that must not appear. Composite source keys include their owner.
create function lemma_life.search_project_document(source regclass, item jsonb)
returns public.search_documents language plpgsql stable set search_path = '' as $project$
declare
  doc public.search_documents;
  parent_slug text;
  link text;
  link_path text;
  collection_columns jsonb;
  column_spec jsonb;
  cell_text text;
  collection_links text := '';
begin
  doc.owner_id := (item->>'user_id')::uuid;
  doc.ref_id := item->>'id';
  doc.title := item->>'title';
  doc.subject_id := (item->>'subject_id')::uuid;
  doc.updated_at := coalesce((item->>'updated_at')::timestamptz,
    (item->>'created_at')::timestamptz, (item->>'received_at')::timestamptz,
    (item->>'occurred_at')::timestamptz, '-infinity');
  case source
    -- The app's card is a note number. public.cards holds its scheduling slots.
    when 'public.notes'::regclass then
      doc.kind := 'card';
      doc.title := case when item->>'status' <> 'deleted' then item->>'front' end;
      doc.body := item->>'back';
      doc.url := '/cards/' || (item->>'no');
    when 'public.concepts'::regclass then
      doc.kind := 'concept';
      doc.title := item->>'name';
      doc.body := item->>'blurb';
      doc.url := '/atlas?id=' || doc.ref_id;
    when 'public.sources'::regclass then
      doc.kind := case when item->>'kind' = 'book' then 'book' else 'source' end;
      doc.body := concat_ws(' ', item->>'filename', item->>'short');
      select p.slug, p.subject_id into parent_slug, doc.subject_id
      from public.projects p where (p.user_id, p.id) = (doc.owner_id, (item->>'project_id')::uuid);
      if doc.kind = 'book' then
        doc.url := '/read/' || doc.ref_id;
      else
        doc.url := '/p/' || parent_slug || '?tab=sources&source=' || doc.ref_id;
      end if;
    when 'public.reader_sections'::regclass then
      doc.kind := 'book_section';
      doc.url := '/read/' || (item->>'source_id') || '/' || doc.ref_id;
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
      doc.title := case when (item->>'active')::boolean then doc.title end;
      doc.body := item->>'label';
    when 'public.reader_marks'::regclass then
      doc.kind := 'note';
      doc.ref_id := 'reader:' || doc.owner_id::text || ':' || doc.ref_id;
      doc.body := case when item->>'kind' = 'note' then item->>'note' end;
      doc.title := nullif(left(btrim(doc.body), 120), '');
      doc.url := '/read/' || (item->>'source_id') || '/' || (item->>'section_id') || '?layer=' || (item->>'layer');
    when 'public.reader_turns'::regclass then
      doc.kind := 'pinned_answer';
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
      -- Reader pins each completed reply to its passage.
      doc.title := case when item->>'state' = 'answered' then item->>'question' end;
      doc.body := item->>'answer';
      doc.updated_at := coalesce((item->>'requested_at')::timestamptz, doc.updated_at);
      doc.url := '/read/' || (item->>'source_id') || '/' || (item->>'section_id') || '?layer=' || (item->>'layer');
    when 'public.tasks'::regclass then
      doc.kind := 'task';
      doc.body := item->>'body';
      doc.url := '/tasks';
    when 'public.calendar_blocks'::regclass then
      doc.kind := 'calendar_block';
      doc.updated_at := coalesce((item->>'updated_at')::timestamptz, (item->>'starts_at')::timestamptz);
      begin
        doc.url := '/calendar?view=day&date=' || to_char(
          (item->>'starts_at')::timestamptz at time zone (item->>'time_zone'), 'YYYY-MM-DD');
      exception when invalid_parameter_value then
        doc.url := '/calendar?view=day';
      end;
    when 'public.deadlines'::regclass then
      doc.kind := 'deadline';
      doc.url := '/calendar?view=day&date=' || coalesce(item->>'due_date',
        to_char((item->>'due_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD'));
    when 'public.projects'::regclass then
      doc.kind := 'project';
      doc.body := item->>'goal';
      doc.title := case when not coalesce((item->>'system')::boolean, false) then doc.title end;
      doc.url := '/p/' || (item->>'slug');
    when 'public.memories'::regclass then
      doc.kind := 'memory';
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
      doc.body := item->>'body';
      doc.url := '/life/memory';
    when 'public.life_collections'::regclass then
      doc.kind := 'collection';
      doc.url := '/life/web?collection=' || doc.ref_id;
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
    when 'public.life_collection_rows'::regclass then
      doc.kind := 'collection_row';
      doc.ref_id := doc.owner_id::text || ':' || (item->>'collection_id') || ':' || (item->>'position');
      -- Index the cells the collection displays. The first URL is the primary
      -- destination; every declared URL contributes safe hostname/path words.
      select c.created_at, c.columns into doc.updated_at, collection_columns
      from public.life_collections c
      where (c.user_id, c.id) = (doc.owner_id, (item->>'collection_id')::uuid);
      link := nullif(item->>'url', '');
      doc.title := nullif(btrim(doc.title), '');
      doc.body := item->>'note';
      for column_spec in select value from jsonb_array_elements(coalesce(collection_columns, '[]'::jsonb)) loop
        cell_text := item->'data'->>coalesce(column_spec->>'key', column_spec->>'name');
        if column_spec->>'type' = 'url' then
          if cell_text ~* '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' and strpos(cell_text, chr(92)) = 0 then
            link := coalesce(link, cell_text);
            link_path := regexp_replace(split_part(split_part(cell_text, '?', 1), '#', 1), '^https?://', '', 'i');
            collection_links := left(concat_ws(' ', nullif(collection_links, ''), left(link_path, 384),
              left(regexp_replace(link_path, '[^[:alnum:]]+', ' ', 'g'), 384)), 2000);
          end if;
        elsif column_spec->>'type' in ('text', 'string', 'number', 'boolean') then
          if column_spec->>'type' in ('text', 'string') then doc.title := coalesce(doc.title, nullif(left(btrim(cell_text), 240), '')); end if;
          doc.body := left(concat_ws(' ', nullif(doc.body, ''), nullif(cell_text, '')), 2000);
        end if;
      end loop;
      doc.title := coalesce(doc.title, link, 'Collection row');
      doc.body := left(concat_ws(' ', nullif(collection_links, ''), nullif(doc.body, '')), 2000);
      doc.url := '/life/web?collection=' || (item->>'collection_id');
    when 'public.quick_captures'::regclass then
      doc.kind := 'capture';
      doc.ref_id := 'quick:' || doc.ref_id;
      doc.body := item->>'body';
      doc.title := coalesce(nullif(left(btrim(doc.body), 120), ''), 'Capture');
      link := substring(doc.body from '(?i)^[[:space:]]*(https?://[^[:space:]]+)[[:space:]]*$');
      doc.url := '/proposals';
    when 'public.life_activity_items'::regclass then
      doc.kind := 'activity';
      if item->>'kind' = 'web' then
        -- Web activity contributes saved link metadata only.
        select m.external_url into link from lemma_life.sync_activity_metadata m
        where (m.user_id, m.activity_id) = (doc.owner_id, doc.ref_id::uuid);
      elsif item->>'kind' <> 'mail' then
        doc.body := item->>'summary';
      end if;
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
      doc.title := case when not (item->>'dismissed')::boolean and item->>'kind' <> 'mail' then doc.title end;
      doc.url := '/life/activity';
    when 'public.life_mail_messages'::regclass then
      doc.kind := 'mail';
      doc.ref_id := doc.owner_id::text || ':' || doc.ref_id;
      doc.title := item->>'subject';
      doc.body := item->>'snippet';
      doc.url := '/life/mail';
    when 'public.proposals'::regclass then
      doc.kind := 'proposal';
      doc.title := coalesce(item->'payload'->>'title', item->'payload'->>'front', item->>'kind');
      doc.body := item->>'reason';
      doc.updated_at := coalesce((item->>'decided_at')::timestamptz, doc.updated_at);
      doc.url := '/proposals/' || doc.ref_id;
    when 'public.life_proposals'::regclass then
      doc.kind := case (item->>'kind') when 'capture' then 'capture' when 'note' then 'note' else 'proposal' end;
      doc.ref_id := 'life:' || doc.owner_id::text || ':' || doc.ref_id;
      doc.updated_at := coalesce((item->>'decided_at')::timestamptz, doc.updated_at);
      if doc.kind = 'capture' then
        if item->'payload'->>'type' = 'url' then link := item->'payload'->>'url';
        elsif item->'payload'->>'type' = 'text' then doc.body := item->'payload'->>'text';
        end if;
      elsif doc.kind = 'note' then
        doc.body := item->'payload'->>'body';
      end if;
      doc.url := '/life';
  end case;
  if doc.title is not null and source in ('public.reader_sections'::regclass,
    'public.reader_marks'::regclass, 'public.reader_turns'::regclass) then
    select p.subject_id, coalesce(nullif(doc.updated_at, '-infinity'), s.created_at) into doc.subject_id, doc.updated_at
    from public.sources s join public.projects p on (p.user_id, p.id) = (s.user_id, s.project_id)
    where (s.user_id, s.id) = (doc.owner_id, (item->>'source_id')::uuid);
  end if;
  if link ~* '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' and strpos(link, chr(92)) = 0 then
    doc.url := link;
    doc.host := lower(substring(link from '(?i)^https?://([^/?#]+)'));
    -- Saved addresses can match by their hostname and path words.
    link_path := regexp_replace(split_part(split_part(link, '?', 1), '#', 1), '^https?://', '', 'i');
    if doc.title in (link, left(link, 120)) then doc.title := left(link_path, 120); end if;
    if source = 'public.quick_captures'::regclass then doc.body := null; end if;
    doc.body := concat_ws(' ', nullif(doc.body, ''), left(link_path, 384),
      left(regexp_replace(link_path, '[^[:alnum:]]+', ' ', 'g'), 384));
  end if;
  doc.body := left(coalesce(doc.body, ''), 2000);
  doc.updated_at := coalesce(doc.updated_at, '-infinity');
  return doc;
end
$project$;
revoke all on function lemma_life.search_project_document(regclass,jsonb) from public, anon, authenticated, service_role;

create function lemma_life.search_sync_document()
returns trigger language plpgsql security definer set search_path = '' as $sync$
declare
  prior public.search_documents;
  doc public.search_documents;
  activity jsonb;
begin
  if tg_relid = 'lemma_life.sync_activity_metadata'::regclass then
    -- Sync writes the URL separately from the activity row. Its FK owns the
    -- activity identity, so a cascading delete is handled by the base trigger.
    if tg_op = 'DELETE' then
      select to_jsonb(a) into activity from public.life_activity_items a
      where (a.user_id, a.id) = (old.user_id, old.activity_id) and a.kind = 'web';
    else
      select to_jsonb(a) into activity from public.life_activity_items a
      where (a.user_id, a.id) = (new.user_id, new.activity_id) and a.kind = 'web';
    end if;
    if activity is null then return null; end if;
    doc := lemma_life.search_project_document('public.life_activity_items'::regclass, activity);
  else
    if tg_op <> 'DELETE' then doc := lemma_life.search_project_document(tg_relid, to_jsonb(new)); end if;
    if tg_op <> 'INSERT' then
      -- Source kind, composite keys and visibility can change on update.
      prior := lemma_life.search_project_document(tg_relid, to_jsonb(old));
      if doc.title is null or (prior.kind, prior.ref_id, prior.owner_id) is distinct from (doc.kind, doc.ref_id, doc.owner_id) then
        delete from public.search_documents d
        where (d.kind, d.ref_id, d.owner_id) = (prior.kind, prior.ref_id, prior.owner_id);
      end if;
    end if;
  end if;
  if doc.title is null then return null; end if;
  insert into public.search_documents as d (owner_id, kind, ref_id, title, body, url, host, subject_id, updated_at)
  values (doc.owner_id, doc.kind, doc.ref_id, doc.title, doc.body, doc.url, doc.host, doc.subject_id, doc.updated_at)
  on conflict (kind, ref_id) do update set
    title = excluded.title, body = excluded.body, url = excluded.url, host = excluded.host,
    subject_id = excluded.subject_id, updated_at = excluded.updated_at
  where d.owner_id = excluded.owner_id
    and (d.title, d.body, d.url, d.host, d.subject_id, d.updated_at)
      is distinct from (excluded.title, excluded.body, excluded.url, excluded.host, excluded.subject_id, excluded.updated_at);
  return null;
end
$sync$;
revoke all on function lemma_life.search_sync_document() from public, anon, authenticated, service_role;

-- Kept private so the same backfill can be verified on an already built index.
-- A cursor streams bounded batches with no changes to source rows.
create function lemma_life.search_backfill()
returns void language plpgsql set search_path = '' as $backfill$
declare
  source regclass;
  items refcursor;
  item jsonb;
  doc public.search_documents;
  batch public.search_documents[];
  exhausted boolean;
begin
  foreach source in array array['public.notes','public.concepts','public.sources',
    'public.reader_sections','public.reader_marks','public.reader_turns','public.tasks','public.calendar_blocks','public.deadlines','public.projects',
    'public.memories','public.life_collections','public.life_collection_rows','public.quick_captures',
    'public.life_activity_items','public.life_mail_messages','public.proposals','public.life_proposals']::regclass[]
  loop
    open items for execute format('select to_jsonb(s) from %s s', source);
    loop
      batch := '{}';
      exhausted := false;
      for n in 1..500 loop
        fetch items into item;
        if not found then exhausted := true; exit; end if;
        doc := lemma_life.search_project_document(source, item);
        if doc.title is not null then batch := array_append(batch, doc); end if;
      end loop;
      insert into public.search_documents (owner_id, kind, ref_id, title, body, url, host, subject_id, updated_at)
      select b.owner_id, b.kind, b.ref_id, b.title, b.body, b.url, b.host, b.subject_id, b.updated_at
      from unnest(batch) b
      on conflict (kind, ref_id) do nothing;
      exit when exhausted;
    end loop;
    close items;
  end loop;
end
$backfill$;
revoke all on function lemma_life.search_backfill() from public, anon, authenticated, service_role;

create trigger search_sync_document after insert or update or delete on public.notes for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.concepts for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.sources for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.reader_sections for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.reader_marks for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.reader_turns for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.tasks for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.calendar_blocks for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.deadlines for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.projects for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.memories for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.life_collections for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.life_collection_rows for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.quick_captures for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.life_activity_items for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on lemma_life.sync_activity_metadata for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.life_mail_messages for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.proposals for each row execute function lemma_life.search_sync_document();
create trigger search_sync_document after insert or update or delete on public.life_proposals for each row execute function lemma_life.search_sync_document();

select lemma_life.search_backfill();
create index search_documents_tsv on public.search_documents using gin (tsv);
create index search_documents_owner_kind_recent on public.search_documents (owner_id, kind, updated_at desc);

create function public.search_everything(q text, kinds text[] default null, lim int default 40)
returns table (kind text, ref_id text, title text, snippet text, url text, host text, updated_at timestamptz, score real)
language plpgsql stable security invoker set search_path = '' as $search$
declare
  terms tsquery;
begin
  -- Parse each whitespace-delimited word as data, then quote its literal
  -- lexemes. Only this function adds tsquery syntax.
  with lexemes as (
    select t.word_no, w.lexeme
    from regexp_split_to_table(left(q, 512), '[[:space:]]+') with ordinality as t(word, word_no)
    cross join lateral unnest(tsvector_to_array(to_tsvector('simple'::regconfig, t.word))) as w(lexeme)
  ), last_word as (select max(word_no) as n from lexemes)
  select string_agg(
    '''' || replace(replace(l.lexeme, chr(92), repeat(chr(92), 2)), '''', '''''') || ''''
      || case when l.word_no = last_word.n then ':*' else '' end, ' & '
    order by l.word_no, l.lexeme
  )::tsquery into terms
  from lexemes l cross join last_word;
  if terms is null then return; end if;
  return query
    select ranked.kind, ranked.ref_id, ranked.title,
      ts_headline('simple'::regconfig, coalesce(nullif(ranked.body, ''), ranked.title), terms,
        'StartSel=«, StopSel=», MaxWords=24, MinWords=8, MaxFragments=1'),
      case when deadline.due_kind = 'instant' then '/calendar?view=day&date=' || to_char(
        deadline.due_at at time zone coalesce(owner_settings.time_zone, 'UTC'), 'YYYY-MM-DD')
        else ranked.url end,
      ranked.host, ranked.updated_at, ranked.rank
    from (
      select d.owner_id, d.kind, d.ref_id, d.title, d.body, d.url, d.host, d.updated_at,
        least(1, ts_rank_cd(array[0.025,0.05,0.2,1.0]::real[], d.tsv, terms, 32)
          + case when isfinite(d.updated_at) and d.updated_at > statement_timestamp() - interval '30 days'
            then 0.1 * (1 - greatest(0, extract(epoch from (statement_timestamp() - d.updated_at))) / 2592000)
            else 0 end)::real as rank
      from public.search_documents d
      where d.tsv @@ terms and (kinds is null or d.kind = any(kinds))
      order by rank desc, d.updated_at desc, d.kind, d.ref_id
      limit least(100, greatest(0, coalesce(lim, 40)))
    ) ranked
    -- Resolve a timed deadline's day in the Calendar's current account timezone,
    -- including after a settings change. Both reads retain invoker RLS.
    left join public.deadlines deadline on ranked.kind = 'deadline' and deadline.user_id = ranked.owner_id and deadline.id::text = ranked.ref_id
    left join public.settings owner_settings on owner_settings.user_id = deadline.user_id
    order by ranked.rank desc, ranked.updated_at desc, ranked.kind, ranked.ref_id;
end
$search$;
revoke all on function public.search_everything(text,text[],int) from public, anon, authenticated, service_role;
grant execute on function public.search_everything(text,text[],int) to authenticated;
