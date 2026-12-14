-- Run on the disposable branch database, never production.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions,pg_catalog;
select plan(8);

select ok(not has_table_privilege('anon','lemma_life.browser_step_details','INSERT')
  and not has_table_privilege('anon','lemma_life.browser_step_details','UPDATE')
  and not has_table_privilege('anon','lemma_life.browser_step_details','DELETE')
  and not has_table_privilege('anon','lemma_life.browser_step_details','TRUNCATE'),'anon cannot mutate details');
select ok(not has_table_privilege('authenticated','lemma_life.browser_step_details','INSERT')
  and not has_table_privilege('authenticated','lemma_life.browser_step_details','UPDATE')
  and not has_table_privilege('authenticated','lemma_life.browser_step_details','DELETE')
  and not has_table_privilege('authenticated','lemma_life.browser_step_details','TRUNCATE'),'authenticated cannot mutate details');
select ok(not has_function_privilege('anon','lemma_life.browser_record_step_details(uuid,uuid,integer,text,jsonb,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.life_browser_record_step_details(uuid,uuid,integer,text,jsonb,text)','EXECUTE')
  and has_function_privilege('service_role','public.life_browser_record_step_details(uuid,uuid,integer,text,jsonb,text)','EXECUTE'),
  'only service role can invoke the recorder');

insert into auth.users(id,email) values
  ('90000000-0000-4000-8000-000000000061','os-l62-owner@example.invalid'),
  ('90000000-0000-4000-8000-000000000062','os-l62-other@example.invalid');
insert into auth.sessions(id,user_id) values
  ('90000000-0000-4000-8000-000000000063','90000000-0000-4000-8000-000000000061'),
  ('90000000-0000-4000-8000-000000000064','90000000-0000-4000-8000-000000000062');
insert into lemma_life.browser_step_details(user_id,request_key,position,kind,detail) values
  ('90000000-0000-4000-8000-000000000061','90000000-0000-4000-8000-000000000065',1,'key','{"key":"Enter"}'),
  ('90000000-0000-4000-8000-000000000062','90000000-0000-4000-8000-000000000065',1,'tap','{"screenshot":"s3","x":210,"y":488}');

set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claims','{"iss":"https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1",
    "role":"authenticated","aud":"authenticated","is_anonymous":false,
    "sub":"90000000-0000-4000-8000-000000000061","session_id":"90000000-0000-4000-8000-000000000063"}',true);
end $$;
select is((select count(*) from lemma_life.browser_step_details),1::bigint,'owner reads only own row');
select is((select detail->>'key' from lemma_life.browser_step_details),'Enter','owner sees their exact detail');
do $$ begin
  perform set_config('request.jwt.claims','{"iss":"https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1",
    "role":"authenticated","aud":"authenticated","is_anonymous":false,
    "sub":"90000000-0000-4000-8000-000000000061","session_id":"90000000-0000-4000-8000-000000000063",
    "client_id":"90000000-0000-4000-8000-000000000066"}',true);
end $$;
select is((select count(*) from lemma_life.browser_step_details),0::bigint,'OAuth token cannot read owner audit details');
reset role;

set local role service_role;
select throws_ok($sql$select public.life_browser_record_step_details(
  '90000000-0000-4000-8000-000000000061','90000000-0000-4000-8000-000000000065',1,'type_focused',
  '{"text":"must never be stored"}',null)$sql$,'22023','Invalid browser step detail','typed text rejected');
select throws_ok($sql$select public.life_browser_record_step_details(
  '90000000-0000-4000-8000-000000000061','90000000-0000-4000-8000-000000000065',1,'key',
  '{"key":{"text":"nested secret"}}',null)$sql$,'22023','Invalid browser step detail','nested text rejected');
reset role;
select * from finish();
rollback;
