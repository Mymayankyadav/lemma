-- Only the published Reader copy participates in search. Its private run can
-- be deleted independently. The document remains subject to Life and Reader visibility.
create policy search_report_visible_source on public.search_documents as restrictive
  for select to authenticated using (
    kind <> 'research_report' or exists (
      select from public.sources s where (s.user_id, s.id) = (search_documents.owner_id,
        case when search_documents.kind = 'research_report' then search_documents.ref_id::uuid end)
    )
  );

create view lemma_life.search_report_projection with (security_invoker = true) as
  select r.user_id as owner_id, 'research_report'::text as kind, r.id as report_id,
    s.title, left(r.markdown, 2000) as body, '/read/' || r.id as url, s.created_at as updated_at
  from public.life_research_reports r join public.sources s on (s.user_id, s.id) = (r.user_id, r.id);

create function lemma_life.search_sync_research_report()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    if tg_op = 'DELETE' or (old.user_id, old.id) is distinct from (new.user_id, new.id) then
      delete from public.search_documents
      where kind = 'research_report' and owner_id = old.user_id and ref_id = old.id::text;
    end if;
  end if;
  if tg_op = 'DELETE' then return null; end if;

  -- Serialize publication with a concurrent Reader title change. Restoring the
  -- report before its deferred source is also valid: the source insert syncs it.
  if tg_relid = 'public.life_research_reports'::regclass then
    perform from public.sources where (user_id, id) = (new.user_id, new.id) for no key update;
  end if;
  insert into public.search_documents as d (owner_id, kind, ref_id, title, body, url, updated_at)
    select p.owner_id, p.kind, p.report_id::text, p.title, p.body, p.url, p.updated_at
    from lemma_life.search_report_projection p where p.owner_id = new.user_id and p.report_id = new.id
    on conflict (kind, ref_id) do update set title = excluded.title, body = excluded.body
    where (d.title, d.body) is distinct from (excluded.title, excluded.body);
  return null;
end
$$;
revoke all on function lemma_life.search_sync_research_report() from public, anon, authenticated, service_role;

create trigger search_sync_research_report after insert or update or delete on public.life_research_reports
  for each row execute function lemma_life.search_sync_research_report();
create trigger search_sync_report_source after insert or update of title on public.sources
  for each row execute function lemma_life.search_sync_research_report();

-- Existing reports predate the triggers. Leave their source rows untouched.
insert into public.search_documents (owner_id, kind, ref_id, title, body, url, updated_at)
  select owner_id, kind, report_id::text, title, body, url, updated_at from lemma_life.search_report_projection
  on conflict (kind, ref_id) do nothing;
