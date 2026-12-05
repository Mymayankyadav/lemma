-- Register this function as a PostgREST pre-request hook in the Owner migration.
-- The hook runs before tables, views and RPCs, including security-definer RPCs.
create schema lemma_oauth;
grant usage on schema lemma_oauth to anon, authenticated, service_role;

create function lemma_oauth.check_data_request() returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return;
  end if;
  -- Use -> so a present JSON null claim is also refused.
  if (auth.jwt() -> 'client_id') is not null then
    raise insufficient_privilege using message = 'OAuth client tokens must use the MCP gateway';
  end if;
end;
$$;
revoke execute on function lemma_oauth.check_data_request() from public;
grant execute on function lemma_oauth.check_data_request() to anon, authenticated, service_role;

-- Storage uses its own API. Match every bucket and operation alongside the
-- existing owner policies. SQL-only fixtures can omit the Storage schema.
do $$
begin
  if pg_catalog.to_regclass('storage.objects') is not null then
    create policy lemma_storage_app_session on storage.objects
      as restrictive for all to authenticated
      using ((select auth.jwt() -> 'client_id') is null)
      with check ((select auth.jwt() -> 'client_id') is null);
  end if;
end;
$$;
