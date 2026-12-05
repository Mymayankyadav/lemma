-- Device commands are the only table published for Postgres Changes.
-- Keep the existing owner policy and require an app session in addition to it.
do $$
begin
  -- SQL-only databases can omit the Supabase Realtime publication.
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    create policy lemma_realtime_app_session on public.device_commands
      as restrictive for select to authenticated
      using ((select auth.jwt() -> 'client_id') is null);
  end if;
end;
$$;
