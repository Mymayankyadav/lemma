-- Postgres Changes applies table RLS to inserts and updates, but not deletes.
-- Realtime's decoder only delivers events to rows in realtime.subscription.
do $migration$
begin
  if not exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;

  -- Run the cleanup with the migration owner's grants.
  create function lemma_oauth.remove_oauth_realtime_subscription() returns trigger
  language plpgsql security definer set search_path = '' as $guard$
  begin
    delete from realtime.subscription
    where id = new.id and (claims -> 'client_id') is not null;
    return null;
  end;
  $guard$;
  revoke execute on function lemma_oauth.remove_oauth_realtime_subscription() from public;

  -- An AFTER trigger removes the registration before commit, including when
  -- a token refresh upserts new claims over an existing browser registration.
  create trigger lemma_remove_oauth_subscription
    after insert or update of claims on realtime.subscription
    for each row when ((new.claims -> 'client_id') is not null)
    execute function lemma_oauth.remove_oauth_realtime_subscription();

  -- OAuth is still disabled. Check under the trigger's write lock so an
  -- unexpected preexisting OAuth registration cannot go unguarded.
  if exists (select 1 from realtime.subscription where (claims -> 'client_id') is not null) then
    raise exception 'Close existing OAuth Postgres Changes subscriptions before installing the Lemma subscription guard';
  end if;
end;
$migration$;
