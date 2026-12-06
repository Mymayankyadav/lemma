-- Persist plan-specific reading through the existing versioned command and Undo.
create or replace function public.reader_blocks_valid(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare block jsonb; section_ids jsonb; read_sections jsonb;
begin
  if jsonb_typeof(value) is distinct from 'array' then return false; end if;
  if jsonb_array_length(value) not between 1 and 40 then return false; end if;
  for block in select * from jsonb_array_elements(value) loop
    if not public.reader_object(block, array['id','title','section_ids','minutes','check_id','state','read_sections'],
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

    if block ? 'read_sections' then
      read_sections := block->'read_sections';
      if jsonb_typeof(read_sections) is distinct from 'array' then return false; end if;
      if exists (
        select 1 from jsonb_array_elements(read_sections) as x(evidence)
        where not public.reader_object(evidence, array['section_id','layer'], array['section_id','layer'])
          or not public.reader_text(evidence->'section_id', 1)
          or not exists (select 1 from jsonb_array_elements_text(section_ids) as ids(section_id)
            where lower(ids.section_id) = lower(evidence->>'section_id'))
          or coalesce(evidence->>'layer', '') not in ('original','explained','crash')
      ) or exists (
        select 1 from jsonb_array_elements(read_sections) as x(evidence)
        group by lower(evidence->>'section_id'), evidence->>'layer'
        having count(*) > 1
      ) then return false; end if;
    end if;
  end loop;
  return jsonb_array_length(value) = (select count(distinct b->>'id') from jsonb_array_elements(value) as x(b));
end
$$;

create or replace function public.reader_plan_blocks(p_owner uuid, p_source uuid, p_plan uuid, blocks jsonb)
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

  -- A client that omits evidence keeps prior reads for sections still in the block.
  -- Retained block checks remain linked, and removed checks stay reversible.
  with previous as (
    select prior.block
    from public.reader_plans p
    cross join lateral jsonb_array_elements(p.blocks) as prior(block)
    where (p.user_id,p.source_id,p.id) = (p_owner,p_source,p_plan)
  )
  select jsonb_agg(b.block
    || case when c.id is null then '{}'::jsonb else jsonb_build_object('check_id',c.id) end
    || case when b.block ? 'read_sections' or previous.block->'read_sections' is null then '{}'::jsonb
      else jsonb_build_object('read_sections', coalesce((
        select jsonb_agg(saved.evidence order by saved.ord)
        from jsonb_array_elements(previous.block->'read_sections') with ordinality as saved(evidence,ord)
        where exists (select 1 from jsonb_array_elements_text(b.block->'section_ids') as ids(section_id)
          where lower(ids.section_id) = lower(saved.evidence->>'section_id'))
      ), '[]'::jsonb))
    end order by b.ord)
    into normalized
  from jsonb_array_elements(blocks) with ordinality as b(block,ord)
  left join previous on previous.block->>'id' = b.block->>'id'
  left join public.reader_checks c on (c.user_id,c.source_id,c.plan_id,c.block_id) =
    (p_owner,p_source,p_plan,b.block->>'id');
  delete from public.reader_checks c where (c.user_id,c.source_id,c.plan_id) = (p_owner,p_source,p_plan)
    and not exists (select 1 from jsonb_array_elements(blocks) as b(block) where block->>'id' = c.block_id);
  return normalized;
end
$$;
