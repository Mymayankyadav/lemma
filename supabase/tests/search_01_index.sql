begin;

insert into auth.users(id) values ('f5000000-0000-4000-8000-000000000001'), ('f5000000-0000-4000-8000-000000000002');
alter table public.tasks disable trigger search_sync_document;
alter table public.tasks disable trigger lemma_log_change;
insert into public.tasks(id, user_id, title, body) values
  ('f5000000-0000-4000-8000-00000000000a','f5000000-0000-4000-8000-000000000001','Orchid fieldbook',repeat('a ', 1200)),
  ('f5000000-0000-4000-8000-00000000000b','f5000000-0000-4000-8000-000000000002','Orchid fieldbook private','Other owner');
alter table public.tasks enable trigger search_sync_document;
alter table public.tasks enable trigger lemma_log_change;
select lemma_life.search_backfill();

do $$
declare
  first_pass jsonb;
  privilege text;
begin
  foreach privilege in array array['INSERT','UPDATE','DELETE','TRUNCATE'] loop
    if has_table_privilege('authenticated', 'public.search_documents', privilege)
      or has_table_privilege('anon', 'public.search_documents', privilege) then
      raise exception 'Search table write grant remains for %', privilege;
    end if;
  end loop;
  if has_function_privilege('anon', 'lemma_life.search_sync_document()', 'EXECUTE')
    or has_function_privilege('authenticated', 'lemma_life.search_sync_document()', 'EXECUTE')
    or has_function_privilege('service_role', 'public.search_everything(text,text[],integer)', 'EXECUTE') then
    raise exception 'An unexpected role can execute a search function';
  end if;

  select jsonb_agg(to_jsonb(d) order by ref_id) into first_pass from public.search_documents d
    where owner_id in ('f5000000-0000-4000-8000-000000000001','f5000000-0000-4000-8000-000000000002');
  if jsonb_array_length(first_pass) is distinct from 2 then raise exception 'Backfill missed source rows'; end if;
  perform lemma_life.search_backfill();
  if first_pass is distinct from (select jsonb_agg(to_jsonb(d) order by ref_id) from public.search_documents d
    where owner_id in ('f5000000-0000-4000-8000-000000000001','f5000000-0000-4000-8000-000000000002'))
  then raise exception 'Backfill changed on replay'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f5000000-0000-4000-8000-000000000001"}', true);
select set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true);
do $$
declare
  term text;
begin
  if (select count(*) from public.search_everything('orchid field', array['task'])) <> 1
    or (select ref_id from public.search_everything('orchid field')) <> 'f5000000-0000-4000-8000-00000000000a'
    or (select length(body) from public.search_documents where kind='task' and title='Orchid fieldbook') <> 2000
    or exists (select 1 from public.search_everything('orch field'))
    or exists (select 1 from public.search_everything('orchid field', array['card']))
    or exists (select 1 from public.search_everything('orchid | nevermatch'))
    or exists (select 1 from public.search_everything('orchid field', lim => 0))
    or exists (select 1 from public.search_everything('orchid field', kinds => '{}'))
    or exists (select 1 from public.search_everything('& : |'))
    or not exists (select 1 from public.search_everything('orchid & field'))
  then raise exception 'Prefix, body bound, kind filter or owner isolation failed'; end if;
  foreach term in array array['', ' ', '&', ':', '|', '''', '"', 'a'' & : | "', E'tab\tand\nnewline', 'O''Brien', E'C:\\bin']
  loop
    perform * from public.search_everything(term);
  end loop;
  begin
    insert into public.search_documents(owner_id,kind,ref_id,title,updated_at)
      values ('f5000000-0000-4000-8000-000000000001','task','forged','Forgery', now());
    raise exception 'Authenticated search index write was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role anon;
do $$
begin
  begin
    perform * from public.search_everything('orchid');
    raise exception 'Anonymous search was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.tasks set title='Orchid catalogue' where id='f5000000-0000-4000-8000-00000000000a';
do $$
begin
  if not exists (select 1 from public.search_documents where title='Orchid catalogue')
    then raise exception 'Update did not propagate'; end if;
end $$;
delete from public.tasks where id='f5000000-0000-4000-8000-00000000000a';
do $$
begin
  if exists (select 1 from public.search_documents where ref_id='f5000000-0000-4000-8000-00000000000a')
    then raise exception 'Delete did not propagate'; end if;
end $$;

rollback;
