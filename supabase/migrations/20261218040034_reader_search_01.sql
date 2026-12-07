-- OS-L34: search only the signed-in owner's active books.
-- Recognize a printed Markdown heading before pagination. This reads only its
-- supplied text; the caller remains responsible for owner-scoped documents.
create function public.reader_search_heading(p_body text, p_query text)
returns text language plpgsql immutable strict security invoker set search_path = '' as $heading$
declare
  syntax constant text := $label$(?:(?:(?:equation|eq[.]?)[[:space:]]+)?\([[:space:]]*([[:alnum:].]+)[[:space:]]*\)|(?:(§)[[:space:]]*|([[:alpha:]][[:alpha:] .-]*)[[:space:]]+)([[:alpha:]]?[0-9]+(?:[.][0-9]+)*[[:alpha:]]?))$label$;
  quote_prefix constant text := '^ {0,3}> ?(.*)$';
  list_prefix constant text := '^( {0,3}(?:[-+*]|([0-9]{1,9})[.)]) {1,4})([^ \t].*)$';
  thematic_break constant text := '^ {0,3}(?:([*][ \t]*){3,}|([-][ \t]*){3,}|(_[ \t]*){3,})$';
  wanted text[];
  parts text[];
  wanted_kind text;
  actual_kind text;
  raw text;
  line text;
  title text;
  source_quote text;
  paragraph text;
  paragraph_source text;
  fence text;
  html_end text;
  containers integer[] := '{}';
  container integer;
  continued integer;
begin
  wanted := regexp_match(lower(regexp_replace(btrim(p_query), '[[:space:]]+', ' ', 'g')), '^#?' || syntax || '$');
  if wanted is null or coalesce(wanted[1], wanted[4]) !~ '[0-9]' then return null; end if;
  wanted_kind := case when wanted[1] is not null then 'equation'
    when wanted[2] is not null then '§' when wanted[3] in ('eq', 'eq.') then 'equation'
    when wanted[3] in ('fig', 'fig.') then 'figure' else wanted[3] end;
  foreach raw in array regexp_split_to_array(p_body, E'\n') loop
    line := rtrim(raw, E'\r');
    title := null;
    source_quote := raw;
    -- A quote consumes its marker. A list item consumes its content indent.
    continued := 0;
    foreach container in array containers loop
      if container = 0 then
        parts := regexp_match(line, quote_prefix);
        exit when parts is null;
        line := parts[1];
      elsif line ~ '^[[:space:]]*$' then
        line := '';
      elsif left(line, container) = repeat(' ', container) then
        line := substr(line, container + 1);
      else
        exit;
      end if;
      continued := continued + 1;
    end loop;
    if continued < cardinality(containers) then
      containers := containers[1:continued];
      fence := null;
      html_end := null;
      paragraph := null;
    end if;
    if html_end is not null then
      if html_end = 'blank' and line ~ '^[[:space:]]*$' or html_end <> 'blank' and line ~* html_end then html_end := null; end if;
      continue;
    end if;
    if fence is not null then
      parts := regexp_match(line, '^ {0,3}(`{3,}|~{3,})[ \t]*$');
      if parts is not null and left(parts[1], 1) = left(fence, 1) and char_length(parts[1]) >= char_length(fence) then fence := null; end if;
      continue;
    end if;
    -- Markers inside a fence or HTML block are literal. Open new containers
    -- only after checking those blocks in the existing container scope.
    loop
      parts := regexp_match(line, quote_prefix);
      if parts is not null then
        containers := array_append(containers, 0);
        line := parts[1];
      else
        exit when line ~ thematic_break;
        parts := regexp_match(line, list_prefix);
        exit when parts is null or (paragraph is not null and parts[2] is not null and parts[2]::integer <> 1);
        containers := array_append(containers, char_length(parts[1]));
        line := parts[3];
      end if;
      paragraph := null;
    end loop;
    parts := regexp_match(line, '^ {0,3}(`{3,}|~{3,})(.*)$');
    if parts is not null and (left(parts[1], 1) <> '`' or strpos(parts[2], '`') = 0) then
      fence := parts[1]; paragraph := null; continue;
    end if;
    parts := regexp_match(line, '^ {0,3}<(script|pre|style|textarea)(?:[[:space:]>]|$)', 'i');
    if parts is not null then
      html_end := '</' || lower(parts[1]) || '[[:space:]]*>';
    elsif line ~ '^ {0,3}<!--' then html_end := '-->';
    elsif line ~ '^ {0,3}<[?]' then html_end := '[?]>';
    elsif line ~ '^ {0,3}<![A-Z]' then html_end := '>';
    elsif line ~ '^ {0,3}<!\[CDATA\[' then html_end := '\]\]>';
    elsif line ~* '^ {0,3}</?(address|article|aside|blockquote|body|caption|center|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|legend|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:[[:space:]/>]|$)' then html_end := 'blank';
    elsif paragraph is null and line ~ $html$^ {0,3}</?[[:alpha:]][[:alnum:]-]*(?:[[:space:]]+[[:alpha:]_:][[:alnum:]_.:-]*(?:[[:space:]]*=[[:space:]]*(?:[^[:space:]"'=<>`]+|"[^"]*"|'[^']*'))?)*[[:space:]]*/?>[[:space:]]*$$html$ then html_end := 'blank';
    end if;
    if html_end is not null then
      if html_end <> 'blank' and line ~* html_end then html_end := null; end if;
      paragraph := null; continue;
    end if;
    parts := regexp_match(line, '^ {0,3}[#]{1,6}[ \t]+(.*)$');
    if parts is not null then
      title := parts[1]; paragraph := null;
    elsif paragraph is not null and line ~ '^ {0,3}(=+|-+)[ \t]*$' then
      title := paragraph; source_quote := paragraph_source || E'\n' || raw; paragraph := null;
    elsif line ~ '^[[:space:]]*$|^( {4}|\t)|^ {0,3}(>|[-+*][ \t]+|[0-9]+[.)][ \t]+)|^ {0,3}[#]{1,6}[ \t]*$'
      or line ~ thematic_break then
      paragraph := null;
    elsif paragraph is null then
      paragraph := line;
      paragraph_source := raw;
    else
      paragraph := paragraph || E'\n' || line;
      paragraph_source := paragraph_source || E'\n' || raw;
    end if;
    if title is null then continue; end if;
    title := regexp_replace(regexp_replace(title, $link$\[([^]]*)\]\([^)]*\)$link$, '\1', 'g'), '<[^>]*>', '', 'g');
    for pass in 1..4 loop
      title := regexp_replace(title, $strong$\*\*([^*[:space:]](?:[^*]*[^*[:space:]])?)\*\*|(^|[^[:alnum:]])__([^_[:space:]](?:[^_]*[^_[:space:]])?)__(?=$|[^[:alnum:]])$strong$, '\1\2\3', 'g');
      title := regexp_replace(title, $em$(^|[^[:alnum:]])([*_])([^[:space:]*_](?:[^*_]*?[^[:space:]*_])?)\2(?=$|[^[:alnum:]])$em$, '\1\3', 'g');
    end loop;
    title := regexp_replace(title, $code$`([^`]+)`$code$, '\1', 'g');
    title := regexp_replace(title, $math$\$([^$]+)\$$math$, '\1', 'g');
    title := lower(normalize(regexp_replace(title, '[[:space:]]+', ' ', 'g'), NFC));
    parts := regexp_match(btrim(title), '^' || syntax || '(?=$|[[:space:]:.,–—-])');
    if parts is null then continue; end if;
    actual_kind := case when parts[1] is not null then 'equation'
      when parts[2] is not null then '§' when parts[3] in ('eq', 'eq.') then 'equation'
      when parts[3] in ('fig', 'fig.') then 'figure' else parts[3] end;
    if actual_kind = wanted_kind and coalesce(parts[1], parts[4]) = coalesce(wanted[1], wanted[4]) then return source_quote; end if;
  end loop;
  return null;
end;
$heading$;

revoke all on function public.reader_search_heading(text, text) from public, anon, authenticated, service_role;
grant execute on function public.reader_search_heading(text, text) to authenticated;

create function public.reader_search(
  p_query text,
  p_book uuid default null,
  p_offset integer default 0,
  p_limit integer default 31
)
returns table (
  hit_id text,
  book_id uuid,
  book_title text,
  section_id uuid,
  section_title text,
  layer text,
  kind text,
  anchor text,
  page integer,
  snippet text,
  excerpt text,
  quote text,
  rank real
)
language sql stable security invoker set search_path = '' as $search$
  with recursive input as (
    select auth.uid() as owner, btrim(p_query) as term
    where char_length(btrim(p_query)) between 1 and 240 and auth.uid() is not null
  ), terms as (
    select owner, term, lower(regexp_replace(term, '[[:space:]]+', ' ', 'g')) as folded,
      regexp_replace(
        case when (left(term, 2) = chr(92) || '(' and right(term, 2) = chr(92) || ')')
               or (left(term, 2) = chr(92) || '[' and right(term, 2) = chr(92) || ']')
          then substr(term, 3, char_length(term) - 4) else term end,
        '[[:space:]{}$]+', '', 'g'
      ) as compact,
      plainto_tsquery('english'::regconfig, term) as words,
      case when term ~ '[\\^_={}+$*/<>]' or (strpos(term, '-') > 0 and
          term ~ '^[[:space:]]*[(]?[[:space:]]*-?[[:space:]]*([[:alpha:]]|[[:digit:]]+([.][[:digit:]]+)?)[[:space:]]*(-[[:space:]]*([[:alpha:]]|[[:digit:]]+([.][[:digit:]]+)?)[[:space:]]*)*[)]?[[:space:]]*$') then
        regexp_replace(
          case when (left(term, 2) = chr(92) || '(' and right(term, 2) = chr(92) || ')')
                 or (left(term, 2) = chr(92) || '[' and right(term, 2) = chr(92) || ']')
            then substr(term, 3, char_length(term) - 4) else term end,
          '[[:space:]{}$]+', '', 'g'
        )
      end as tex
    from input
  ), patterns as (
    -- Build literal patterns, with optional grouping/spacing only for TeX.
    -- One inline dollar may be crossed; two delimiters mark separate formulas.
    select terms.*, (
      select string_agg(
        case when ch = ' ' and terms.tex is null then '[[:space:]]+'
          when strpos(chr(92) || '.$^|?*+()[]{}', ch) > 0 then chr(92) || ch
          else ch end,
        case when terms.tex is null then '' else '[[:space:]{}]*[$]?[[:space:]{}]*' end
        order by ord
      )
      from regexp_split_to_table(coalesce(terms.tex, terms.folded), '') with ordinality as chars(ch, ord)
      where ch <> ''
    ) as literal_pattern, (
      select string_agg(
        case when strpos(chr(92) || '.$^|?*+()[]{}', ch) > 0 then chr(92) || ch else ch end,
        '[[:space:]{}$]*' order by ord
      )
      from regexp_split_to_table(terms.compact, '') with ordinality as chars(ch, ord)
      where ch <> ''
    ) as math_pattern
    from terms
  ), sections as materialized (
    select s.*, b.title as book_title, b.filename as book_filename, b.outline::jsonb as book_outline
    from input i
    join public.reader_sections s on s.user_id = i.owner and s.active
    join public.sources b on b.user_id = i.owner and b.id = s.source_id
    where p_book is null or s.source_id = p_book
  ), books as (
    select distinct user_id, source_id, book_title, book_filename, book_outline from sections
  ), section_paths(source_id, id, path, visited) as (
    select s.source_id, s.id, array[s.ord], array[s.id]
    from sections s
    where s.parent_id is null or not exists (
      select 1 from sections parent where parent.source_id = s.source_id and parent.id = s.parent_id
    )
    union all
    select s.source_id, s.id, parent.path || s.ord, parent.visited || s.id
    from section_paths parent join sections s on s.source_id = parent.source_id and s.parent_id = parent.id
    where not s.id = any(parent.visited)
  ), virtual_outline as (
    select b.source_id, entry.ordinality, entry.value->>'title' as title,
      case when entry.value->>'page' ~ '^[0-9]{1,9}$' then (entry.value->>'page')::integer end as page,
      case when entry.value->>'level' in ('0','1') then (entry.value->>'level')::integer end as level
    from books b cross join lateral jsonb_array_elements(
      case when jsonb_typeof(b.book_outline) = 'array' then b.book_outline else '[]'::jsonb end
    ) with ordinality entry(value, ordinality)
    -- Text imports can be identified by MIME at upload, so do not require a
    -- particular text suffix. Legacy nameless PDFs retain physical routing.
    where nullif(b.book_filename, '') is not null and b.book_filename !~* '[.]pdf$'
  ), heading_texts(basis, source_id, id, page, level, title, position) as (
    select 'outline', o.source_id, null::uuid, o.page, o.level, o.title,
      array[o.page::bigint, o.ordinality]
    from virtual_outline o where o.page > 0 and o.level is not null and nullif(o.title, '') is not null
    union all
    select 'section', s.source_id, s.id, null::integer,
      case s.kind when 'chapter' then 0 when 'section' then 1 end, s.title,
      coalesce(p.path, array[s.ord])::bigint[]
    from sections s left join section_paths p on p.source_id = s.source_id and p.id = s.id
    where s.kind in ('chapter','section')
  ), heading_plain as (
    select h.*, regexp_replace(regexp_replace(regexp_replace(h.title,
      $link$\[([^]]*)\]\([^)]*\)$link$, '\1', 'g'),
      $format$\\(emph|textbf|textit|textsc|textrm|textsf|texttt|textnormal|underline|mbox)[*]?[[:space:]]*$format$, '', 'g'),
      '<[^>]*>|[*_`{}$]', '', 'g') as plain
    from heading_texts h
  ), heading_numbers as (
    select h.*, regexp_match(btrim(h.plain),
      '^(part|chapter|section|§)[[:space:]]*([0-9]+(?:[.][0-9]+)*|[A-Z](?:[.][0-9]+)*|[IVXLCDM]+)(?:[.:][[:space:]]*|[[:space:]]+|$)(.*)$',
      'i') as prefixed, regexp_match(btrim(h.plain),
      '^([0-9]+(?:[.][0-9]+)*)(?:[.:][[:space:]]*|[[:space:]]+)([^[:space:]].*)$') as numbered
    from heading_plain h
  ), heading_keys as (
    select h.*, regexp_replace(lower(normalize(coalesce(
      nullif(btrim(h.prefixed[3]), ''), h.numbered[2], btrim(h.plain)
    ), NFC)), '[[:space:]]+', ' ', 'g') as heading_key
    from heading_numbers h
  ), numbered_headings as (
    select h.*, row_number() over (
      partition by basis, source_id, level, heading_key order by position, id
    ) as occurrence, count(*) over (partition by basis, source_id, level, heading_key) as copies
    from heading_keys h
  ), virtual_targets as (
    -- Pair repeated headings only when both sequences agree. Reader ordinals
    -- are sibling-local, so section order must use the full ancestor path.
    select o.source_id, o.page, o.position, s.id
    from numbered_headings o left join numbered_headings s on s.basis = 'section'
      and s.source_id = o.source_id and s.level = o.level and s.heading_key = o.heading_key and s.heading_key <> ''
      and s.copies = o.copies and s.occurrence = o.occurrence
    where o.basis = 'outline'
  ), labels as (
    select s.id::text as hit_id, s.source_id as book_id, s.book_title,
      s.id as section_id, s.title as section_title, 'original'::text as layer, 'label'::text as kind,
      null::text as anchor, null::integer as page, coalesce(names.printed, s.title) as body,
      null::tsvector as vector, s.ord, 100::real as rank, true as literal
    from sections s
    cross join terms t
    cross join lateral (
      select case when nullif(btrim(s.label), '') is null then null
        when s.kind = 'equation' then '(' || btrim(s.label, ' ()') || ')'
        when lower(s.label) like lower(s.kind) || ' %' then s.label
        else initcap(s.kind) || ' ' || btrim(s.label) end
    ) names(printed)
    where regexp_replace(t.folded, '^#', '') in (
      lower(s.label),
      lower(s.anchor),
      lower(names.printed),
      case when s.kind = 'equation' then 'equation ' || lower(btrim(s.label, ' ()')) end,
      case when s.kind = 'equation' then 'equation ' || lower(names.printed) end,
      case when s.kind in ('section', 'subsection') then '§' || lower(btrim(s.label, '§ ')) end,
      case when s.kind in ('section', 'subsection') then '§ ' || lower(btrim(s.label, '§ ')) end
    )
  ), documents(hit_id, book_id, book_title, section_id, section_title, layer, kind, anchor, page, body, vector, ord, weight) as (
    select s.id::text, s.source_id, s.book_title, s.id, s.title, 'original', 'section', null::text,
      null::integer, s.title || E'\n' || s.body, to_tsvector('english'::regconfig, s.title) || s.tsv, s.ord, 4
    from sections s
    union all
    select l.id::text, s.source_id, s.book_title, s.id, s.title, l.layer, 'layer', null,
      null, l.body, l.tsv, s.ord, 3
    from sections s
    join public.reader_layers l on l.user_id = s.user_id and l.source_id = s.source_id
      and l.section_id = s.id and not l.cleared
    union all
    select a.id::text, s.source_id, s.book_title, s.id, s.title, a.layer, 'answer', null,
      null, a.answer, a.tsv, s.ord, 1
    from sections s
    join public.reader_turns a on a.user_id = s.user_id and a.source_id = s.source_id
      and a.section_id = s.id and a.state = 'answered'
    union all
    select p.page::text, b.source_id, b.book_title, null, null, 'original', 'page', null,
      p.page, p.body, p.tsv, null, 2
    from books b
    join public.source_pages p on p.user_id = b.user_id and p.source_id = b.source_id
  ), formulas as materialized (
    -- Tokenize Markdown and LaTeX math, including escaped delimiters and
    -- adjacent formulas. Text-only LaTeX uploads need no stored file to search.
    -- Bare searches normalize known math only, never neighbouring prose.
    select d.hit_id, d.book_id, d.kind, d.layer, f.at,
      coalesce(f.parts[1], f.parts[2], f.parts[3], f.parts[4],
        case when f.parts[5] in ('alignat', 'alignat*')
          then regexp_replace(f.parts[6], $arg$^\s*\{\s*[0-9]+\s*\}$arg$, '')
          else f.parts[6] end) as body,
      coalesce(f.parts[1], f.parts[4], f.parts[6]) is not null as display
    from documents d
    cross join (values ($env$(?:equation|align(?:at)?|gather|multline|displaymath|flalign)\*?$env$)) math_syntax(environment)
    cross join lateral (
      select $escape$\\(?![][()]|(?:begin|end)\s*\{\s*$escape$ || math_syntax.environment || $escape$\s*\}).$escape$ as escaped
    ) tex
    cross join lateral regexp_matches(d.body, $math$(?:
        \$\$((?:\\.|[^\\$]|\$(?!\$))+)\$\$
      | \$(?!\$)((?:\\.|[^\\$\r\n])+)\$
      | \\\(((?:$math$ || tex.escaped || $math$|[^\\$\r\n]|\r?\n(?![ \t]*\r?\n))+)\\\)
      | \\\[((?:$math$ || tex.escaped || $math$|[^\\$])+)\\\]
      | \\begin\s*\{\s*($math$ || math_syntax.environment || $math$)\s*\}
        ((?:$math$ || tex.escaped || $math$|[^\\$])+)
        \\end\s*\{\s*($math$ || math_syntax.environment || $math$)\s*\}
      | \\. | [^\\$]+ | \$\$ | \$
      )$math$, 'gx') with ordinality as f(parts, at)
    where coalesce(f.parts[1], f.parts[2], f.parts[3], f.parts[4]) is not null or f.parts[5] = f.parts[7]
  ), formula_matches as materialized (
    select distinct on (f.hit_id, f.book_id, f.kind, f.layer)
      f.*, (regexp_match(f.body, t.math_pattern))[1] as found
    from formulas f cross join patterns t
    where t.compact <> '' and strpos(regexp_replace(f.body, '[[:space:]{}$]+', '', 'g'), t.compact) > 0
    order by f.hit_id, f.book_id, f.kind, f.layer, f.at
  ), tag_matches as materialized (
    -- Raw Markdown can contain fenced examples. Return a text match; only the
    -- parsed destination can establish that a tag belongs to an equation.
    select distinct on (f.hit_id, f.book_id, f.kind, f.layer)
      f.hit_id, f.book_id, f.kind, f.layer, tags.parts[1] as found
    from formulas f
    cross join terms t
    cross join lateral regexp_matches(f.body,
      $tag$(?<!\\)(?:\\\\)*(\\tag\*?[[:space:]]*\{[[:space:]]*([[:alnum:].]+)[[:space:]]*\})$tag$,
      'g') with ordinality tags(parts, at)
    where f.display and btrim(regexp_replace(t.folded, '^(equation|eq[.]?)[[:space:]]+', ''), '# ()') = lower(tags.parts[2])
    order by f.hit_id, f.book_id, f.kind, f.layer, f.at, tags.at
  ), heading_matches as materialized (
    select d.hit_id, d.book_id, d.kind, d.layer, h.found
    from documents d cross join terms t
    cross join lateral (select public.reader_search_heading(d.body, t.term) as found) h
    where d.kind = 'layer' and h.found is not null
  ), matched as materialized (
    select d.*, t.owner, t.words, m.literal, f.found as math_found, tag.found as tag_found, h.found as heading_found
    from documents d cross join patterns t
    left join formula_matches f on f.hit_id = d.hit_id and f.book_id = d.book_id and f.kind = d.kind and f.layer = d.layer
    left join tag_matches tag on tag.hit_id = d.hit_id and tag.book_id = d.book_id and tag.kind = d.kind and tag.layer = d.layer
    left join heading_matches h on h.hit_id = d.hit_id and h.book_id = d.book_id and h.kind = d.kind and h.layer = d.layer
    cross join lateral (
      select f.found is not null or tag.found is not null or h.found is not null or case when t.tex is not null then t.tex <> '' and
          strpos(regexp_replace(d.body, '[[:space:]{}$]+', '', 'g'), t.tex) > 0 and d.body ~ t.literal_pattern
        else strpos(lower(regexp_replace(d.body, '[[:space:]]+', ' ', 'g')), t.folded) > 0
        end
    ) m(literal)
    where m.literal or (t.tex is null and d.vector @@ t.words)
  ), ranked as (
    select labels.*, null::text as math_found, null::text as tag_found, null::text as heading_found from labels
    union all
    select m.hit_id, m.book_id, m.book_title, coalesce(m.section_id, s.id), coalesce(m.section_title, s.title), m.layer,
      m.kind, m.anchor, m.page, m.body, m.vector, coalesce(m.ord, s.ord),
      (case when m.tag_found is not null or m.heading_found is not null then 90 when m.literal then 60 else 30 end +
        m.weight + least(5, 5 * ts_rank_cd(m.vector, m.words)))::real, m.literal, m.math_found, m.tag_found, m.heading_found
    from matched m
    left join lateral (
      -- Select the actual boundary before its section: an unmatched or retired
      -- newer heading must not inherit the preceding heading's destination.
      select v.id from virtual_targets v
      where m.kind = 'page' and v.source_id = m.book_id and v.page <= m.page
      order by v.page desc, v.position desc limit 1
    ) virtual_target on true
    left join lateral (
      select candidate.id, candidate.title, candidate.ord
      from public.reader_sections candidate
      where m.kind = 'page' and candidate.user_id = m.owner and candidate.source_id = m.book_id and candidate.active
      -- A page with no containing section can still be opened in the book.
      order by coalesce(m.page between candidate.page_from and candidate.page_to, false) desc,
        case when m.page between candidate.page_from and candidate.page_to
          then candidate.page_to - candidate.page_from end asc nulls last,
        case when m.page between candidate.page_from and candidate.page_to then -candidate.ord end,
        (candidate.id = virtual_target.id) desc nulls last,
        (candidate.page_from is not null and candidate.page_to is not null) desc,
        candidate.ord, candidate.id
      limit 1
    ) s on true
  ), picked as materialized (
    select * from ranked
    order by rank desc, book_title, book_id, ord, section_id, kind, hit_id
    limit least(61, greatest(1, coalesce(p_limit, 31)))
    offset greatest(0, coalesce(p_offset, 0))
  ), passages as (
    select r.*, case when r.kind = 'label' then r.body
      when r.literal then coalesce(
        r.tag_found, r.heading_found, (regexp_match(r.body, t.literal_pattern, case when t.tex is null then 'i' else '' end))[1], r.math_found)
      else null end as found,
      case when not r.literal then ts_headline('english'::regconfig, r.body, t.words,
        'StartSel=‹, StopSel=›, MinWords=10, MaxWords=24, MaxFragments=1') end as headline
    from picked r cross join patterns t
  ), contexts as (
    select p.*, q.quote as context_quote
    from passages p cross join terms t
    left join lateral (
      -- Keep the shortest highlighted window covering every query lexeme.
      -- A title sharing one stem must not drag the quote away from the body.
      select candidate.quote
      from (select regexp_split_to_array(p.headline, '[‹›]') as parts) split
      cross join lateral generate_series(2, cardinality(split.parts), 2) starts(at)
      cross join lateral generate_series(starts.at, cardinality(split.parts), 2) ends(at)
      cross join lateral (select array_to_string(split.parts[starts.at:ends.at], '') as quote) candidate
      where to_tsvector('english'::regconfig, candidate.quote) @@ t.words
      order by char_length(candidate.quote), starts.at, ends.at
      limit 1
    ) q on p.headline is not null
  ), locations as (
    select p.*, strpos(p.body, p.found) as at from contexts p
  ), snippets as (
    select p.*, case
      when p.headline is not null then replace(replace(p.headline, '‹', ''), '›', '')
      when p.at > 0 then
        case when p.at > 50 then '…' else '' end ||
        substr(p.body, greatest(1, p.at - 50), least(400, char_length(p.found) + 110)) ||
        case when p.at + char_length(p.found) + 60 <= char_length(p.body) then '…' else '' end
      else left(p.body, 300)
      end as preview
    from locations p
  )
  select p.hit_id, p.book_id, p.book_title, p.section_id, p.section_title,
    p.layer, p.kind, p.anchor, p.page,
    left(regexp_replace(btrim(p.preview), '[[:space:]]+', ' ', 'g'), 400),
    case when p.kind = 'answer' then p.preview end,
    left(coalesce(regexp_replace(p.tag_found, '[[:space:]]+', '', 'g'), p.found, p.context_quote,
      regexp_replace((regexp_match(p.headline, '‹(.*)›'))[1], '[‹›]', '', 'g')), 400),
    p.rank
  from snippets p
  order by p.rank desc, p.book_title, p.book_id, p.ord, p.section_id, p.kind, p.hit_id;
$search$;

revoke all on function public.reader_search(text, uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.reader_search(text, uuid, integer, integer) to authenticated;
