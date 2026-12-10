-- Retain the bounded book read and its existing authorization and pagination.
-- Expose the IDs needed to attach checks, in the plan's saved block order.
create or replace function public.reader_connector_read(
  p_owner uuid,p_connector_hash text,p_what text,p_id uuid,p_layer text,p_offset integer,p_limit integer
) returns jsonb language plpgsql stable security definer set search_path='' as $reader$
declare
  book public.sources%rowtype;
  section public.reader_sections%rowtype;
  selected_layer public.reader_layers%rowtype;
  project_slug text;
  ids uuid[];
  items jsonb;
  position jsonb;
  mark_counts jsonb;
  plans jsonb;
  figure_count integer;
  figure_index integer;
  payload jsonb;
  content text;
  flags jsonb;
  body_length integer;
  next_offset integer;
  excerpt text;
  split_at integer;
begin
  perform public.reader_connector_access(p_owner,p_connector_hash);
  if coalesce(p_what,'') not in ('reader_books','reader_book','reader_section','reader_marks','reader_position')
    or p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 50
    or (p_what='reader_marks' and p_limit>3)
    or (p_what='reader_position' and p_offset<>0)
    or (p_what='reader_books') is distinct from (p_id is null)
    or (p_what='reader_section' and coalesce(p_layer,'') not in ('original','explained','crash'))
    or (p_what<>'reader_section' and p_layer is not null) then
    raise exception 'Invalid reader selector, id, layer, limit or cursor' using errcode='22023';
  end if;

  if p_what='reader_books' then
    select array_agg(q.id order by q.title,q.id) into ids from (
      select s.id,s.title from public.sources s join public.projects p on p.user_id=s.user_id and p.id=s.project_id
      where s.user_id=p_owner and p.status<>'archived' and not p.system
        and exists(select 1 from public.reader_sections rs where rs.user_id=p_owner and rs.source_id=s.id)
      order by s.title,s.id offset p_offset limit p_limit+1
    ) q;
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'project',p.slug,'source',s.short,
      'pageCount',s.page_count,'sectionCount',(select count(*) from public.reader_sections rs
        where rs.user_id=p_owner and rs.source_id=s.id and rs.active),
      'position',(select jsonb_build_object('sectionId',rp.section_id,'layer',rp.layer) from public.reader_positions rp
        where rp.user_id=p_owner and rp.source_id=s.id),
      'progress',(select coalesce(jsonb_object_agg(progress.layer,progress.stats),'{}'::jsonb) from (
        select rp.layer,jsonb_build_object('done',count(*) filter(where rp.status='done'),
          'skimmed',count(*) filter(where rp.status='skimmed'),'reading',count(*) filter(where rp.status='reading'),
          'skipped',count(*) filter(where rp.status='skipped'),'seconds',sum(rp.seconds_read)) stats
        from public.reader_progress rp join public.reader_sections rs on rs.user_id=rp.user_id and rs.id=rp.section_id
        where rp.user_id=p_owner and rs.source_id=s.id and rs.active group by rp.layer
      ) progress),
      'coverage',(select jsonb_build_object('explained',count(*) filter(where l.layer='explained' and not l.stale),
        'crash',count(*) filter(where l.layer='crash' and not l.stale), 'stale',count(*) filter(where l.stale))
        from public.reader_layers l join public.reader_sections rs on rs.user_id=l.user_id and rs.id=l.section_id
        where l.user_id=p_owner and rs.source_id=s.id and rs.active and not l.cleared)) order by selected.ord),'[]'::jsonb) into items
    from unnest(ids[1:p_limit]) with ordinality selected(id,ord)
    join public.sources s on s.user_id=p_owner and s.id=selected.id
    join public.projects p on p.user_id=s.user_id and p.id=s.project_id;
    return jsonb_build_object('books',items,'nextOffset',case when cardinality(ids)>p_limit then p_offset+p_limit end);
  end if;

  if p_what in ('reader_section','reader_marks') then
    select * into section from public.reader_sections where user_id=p_owner and id=p_id;
    if not found and p_what='reader_section' then raise exception 'Reader section unavailable' using errcode='42501'; end if;
  end if;
  select s.* into book from public.sources s
    join public.projects p on p.user_id=s.user_id and p.id=s.project_id
    where s.user_id=p_owner and s.id=coalesce(section.source_id,p_id) and p.status<>'archived' and not p.system
      and exists(select 1 from public.reader_sections rs where rs.user_id=p_owner and rs.source_id=s.id);
  if not found then raise exception 'Reader book unavailable' using errcode='42501'; end if;
  select p.slug into project_slug from public.projects p where p.user_id=p_owner and p.id=book.project_id;

  if p_what in ('reader_book','reader_position') then
    select jsonb_build_object('sectionId',rp.section_id,'layer',rp.layer,'anchor',rp.anchor) into position
      from public.reader_positions rp where rp.user_id=p_owner and rp.source_id=book.id;
    if p_what='reader_position' then return jsonb_build_object('id',book.id,'position',position); end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'parentId',q.parent_id,'ord',q.ord,'kind',q.kind,'label',q.label,
      'title',q.title,'pageFrom',q.page_from,'pageTo',q.page_to,'anchor',q.anchor,
      'minutes',q.minutes,'structureVersion',q.structure_version,'layers',jsonb_build_object('original',jsonb_build_object('present',true))||coalesce((
        select jsonb_object_agg(l.layer,jsonb_build_object('id',l.id,'version',l.version,'stale',l.stale,'present',not l.cleared))
        from public.reader_layers l where l.user_id=p_owner and l.section_id=q.id),'{}'::jsonb))
      order by q.parent_id nulls first,q.ord,q.id),'[]'::jsonb),
      case when count(*)>p_limit then p_offset+p_limit end into items,next_offset
      from (select s.* from public.reader_sections s where s.user_id=p_owner and s.source_id=book.id and s.active
        order by s.parent_id nulls first,s.ord,s.id offset p_offset limit p_limit+1) q;
    if next_offset is not null then items:=items-p_limit; end if;
    select jsonb_build_object('highlight',count(*) filter(where m.kind='highlight'),
      'bookmark',count(*) filter(where m.kind='bookmark'),'note',count(*) filter(where m.kind='note')) into mark_counts
      from public.reader_marks m where m.user_id=p_owner and m.source_id=book.id;
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'goal',p.goal,'endsAt',p.ends_at,'minutes',p.minutes,
        'blocks',(select jsonb_agg(jsonb_build_object('id',block->'id','title',left(block->>'title',120)) order by ord)
          from jsonb_array_elements(p.blocks) with ordinality as b(block,ord)))
        order by p.ends_at desc,p.id),'[]'::jsonb) into plans from (
        select * from public.reader_plans pl where pl.user_id=p_owner and pl.source_id=book.id order by pl.ends_at desc,pl.id limit 20
      ) p;
    return jsonb_build_object('id',book.id,'title',book.title,'source',book.short,'project',project_slug,
      'pageCount',book.page_count,'sections',items,'position',position,'markCounts',mark_counts,'plans',plans,'nextOffset',next_offset);
  end if;

  if p_what='reader_marks' then
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'sectionId',m.section_id,'kind',m.kind,'colour',m.colour,
      'layer',m.layer,'anchor',m.anchor,'note',m.note,'version',m.version) order by m.id),'[]'::jsonb),
      case when count(*)>p_limit then p_offset+p_limit end into items,next_offset
      from (select m.* from public.reader_marks m where m.user_id=p_owner and m.source_id=book.id
        and (section.id is null or m.section_id=section.id) order by m.id offset p_offset limit p_limit+1) m;
    if next_offset is not null then items:=items-p_limit; end if;
    return jsonb_build_object('id',p_id,'sourceId',book.id,'marks',items,'nextOffset',next_offset);
  end if;

  if p_layer='original' then
    content:=coalesce(section.body,'');
    flags:=jsonb_build_object('structureVersion',section.structure_version);
  else
    select * into selected_layer from public.reader_layers l
      where l.user_id=p_owner and l.section_id=section.id and l.layer=p_layer and not l.cleared;
    if not found then raise exception 'Reader layer unavailable. Choose original or a layer listed in reader_book.' using errcode='22023'; end if;
    content:=selected_layer.body;
    flags:=jsonb_build_object('id',selected_layer.id,'version',selected_layer.version,'stale',selected_layer.stale,
      'author',selected_layer.author,'refs',jsonb_path_query_array(selected_layer.refs,'$[0 to 49]'),
      'refCount',jsonb_array_length(selected_layer.refs));
  end if;
  body_length:=char_length(content);
  select count(*) into figure_count from public.reader_figures f where f.user_id=p_owner and f.section_id=section.id;
  if p_offset>body_length+figure_count or (p_offset>0 and p_offset=body_length+figure_count) then
    raise exception 'Reader section cursor is out of range' using errcode='22023';
  end if;
  if p_offset<body_length then
    excerpt:=substr(content,p_offset+1,12000);
    if p_offset+char_length(excerpt)<body_length then
      split_at:=strpos(reverse(excerpt),E'\n\n');
      if split_at between 1 and 6000 then excerpt:=left(excerpt,char_length(excerpt)-split_at+1); end if;
    end if;
    next_offset:=p_offset+char_length(excerpt);
  else
    next_offset:=p_offset;
  end if;
  -- A section page includes at most one full spec (64 KB). Further figures use
  -- the same cursor after all of the Markdown has been returned.
  if next_offset>=body_length and next_offset-body_length<figure_count then
    figure_index:=next_offset-body_length;
    select jsonb_build_object('id',f.id,'anchor',f.anchor,'caption',f.caption,'author',f.author,'version',f.version,
      'spec',f.spec) into payload from public.reader_figures f where f.user_id=p_owner and f.section_id=section.id
      order by f.id offset figure_index limit 1;
    next_offset:=next_offset+1;
  end if;
  return jsonb_build_object('id',section.id,'sourceId',book.id,'source',book.short,'project',project_slug,
    'title',section.title,'label',section.label,'layer',p_layer,'revision',flags,'active',section.active,
    'pageFrom',section.page_from,'pageTo',section.page_to,
    'blocks',case when excerpt is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('type','markdown','markdown',excerpt)) end,
    'figures',case when payload is null then '[]'::jsonb else jsonb_build_array(payload) end,
    'nextOffset',case when next_offset<body_length+figure_count then next_offset end);
end
$reader$;

-- A page beyond the transcription can be known solely from a section's range.
-- Recheck affected saved citations against the final book when that range shrinks
-- or disappears, including outline Undo. Other recorded ranges remain valid evidence.
create function public.reader_section_page_ref_guard() returns trigger
language plpgsql security definer set search_path='' as $guard$
declare cited jsonb;
begin
  if old.page_from is null or old.page_to is null then return null; end if;
  if tg_op='UPDATE' and new.page_from<=old.page_from and new.page_to>=old.page_to then
    return null;
  end if;
  for cited in
    select distinct ref from (
      select l.refs from public.reader_layers l
        where (l.user_id,l.source_id)=(old.user_id,old.source_id) and not l.cleared
      union all
      select t.answer_refs from public.reader_turns t where (t.user_id,t.source_id)=(old.user_id,old.source_id)
    ) citations cross join lateral jsonb_array_elements(citations.refs) as r(ref)
    where ref->>'kind'='page' and (ref->>'page')::integer between old.page_from and old.page_to
  loop
    perform public.reader_check_refs(old.user_id,old.source_id,jsonb_build_array(cited));
  end loop;
  return null;
end
$guard$;
revoke all on function public.reader_section_page_ref_guard() from public,anon,authenticated;

create constraint trigger reader_section_page_refs after update of page_from,page_to or delete on public.reader_sections
  deferrable initially deferred for each row execute function public.reader_section_page_ref_guard();

-- A clear keeps the old refs for Undo. Validate them if that layer comes back.
create constraint trigger reader_layer_restored_refs after update of cleared on public.reader_layers
  deferrable initially deferred for each row when (old.cleared and not new.cleared)
  execute function public.reader_journalled_refs();
