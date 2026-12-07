-- The disposable Life schema does not load account-deletion state.
create function public.lemma_block_account_deletion_writes()
returns trigger language plpgsql set search_path = '' as $$
begin
  return new;
end
$$;
