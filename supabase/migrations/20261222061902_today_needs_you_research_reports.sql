-- OS-L47 stores its Reader link in reader_ref; report.reader_ref is the JSON
-- wire shape. Preserve the helper's signature, owner/access checks and ACLs.
create or replace function lemma_life.today_research_reports(p_owner uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  reports jsonb;
begin
  if to_regclass('public.life_research_runs') is null then return '[]'::jsonb; end if;
  execute $query$
    with runs as (select to_jsonb(r) as item from public.life_research_runs r where r.user_id = $1),
    done as (
      select coalesce(item->>'run_id',item->>'id') as id,item->>'question' as question,
        coalesce(item->>'reader_ref',item#>>'{report,reader_ref}',item->>'report_source_id',item->>'report_reader_ref') as report_id,
        coalesce(item->>'finished_at',item->>'updated_at',item->>'created_at') as finished_at
      from runs where coalesce(item->>'state',item->>'status') = 'done'
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'question',d.question,'reportId',d.report_id)
      order by d.finished_at desc nulls last,d.id),'[]'::jsonb)
    from done d join public.reader_books b on b.user_id = $1 and b.source_id::text = d.report_id
    where d.id is not null and d.question is not null and not exists (
      select from public.project_deletions x where (x.user_id,x.project_id) = ($1,b.project_id)
    ) and exists (
      select from public.reader_sections s where (s.user_id,s.source_id) = ($1,b.source_id) and s.active
    )
  $query$ into reports using p_owner;
  return reports;
end
$$;
revoke all on function lemma_life.today_research_reports(uuid) from public,anon,authenticated,service_role;
