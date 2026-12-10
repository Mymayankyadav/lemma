-- BUG2141 / A-013: save_pages may plan disjoint batches from the same old extent.
-- Keep the maximum when the source row is locked for update; other source edits
-- and audited Undo retain their existing behavior.
create function public.lemma_preserve_transcript_extent() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.page_count := greatest(old.page_count,new.page_count);
  return new;
end;
$$;
revoke all on function public.lemma_preserve_transcript_extent() from public,anon,authenticated,service_role;
create trigger lemma_preserve_transcript_extent
before update of page_count on public.sources for each row
when (current_setting('role',true)='service_role' and current_setting('lemma.tool',true)='save_pages')
execute function public.lemma_preserve_transcript_extent();
