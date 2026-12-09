begin;
create temp table test_capture(token jsonb, note_id uuid, url_id uuid, file_id uuid);
grant all on test_capture to authenticated, service_role;
set local role authenticated;
select life_test.claim('owner');
insert into test_capture values (public.life_create_capture_token('Phone Shortcut'),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
select life_test.ok((select label from public.life_capture_tokens) = 'Phone Shortcut','owner reads capture token metadata');
select life_test.denies('select token_hash from public.life_capture_tokens');
select life_test.denies('select public.life_submit_capture(null,null,null,null)');
select life_test.denies('select public.life_create_capture_token(''Phone Shortcut'')','22023');
select life_test.claim('other');
select life_test.ok(not public.life_revoke_capture_token((token->>'id')::uuid),'other owner cannot revoke a token') from test_capture;
select life_test.claim('owner',true);
select life_test.ok((select count(id) from public.life_capture_tokens) = 0,'OAuth cannot read capture tokens');
select life_test.denies('select public.life_create_capture_token(''OAuth'')');

reset role;
select life_test.ok((select token_hash = sha256(convert_to(token->>'token','UTF8'))
  and octet_length(token_hash) = 32 from public.life_capture_tokens cross join test_capture),
  'only the hash of the returned token is stored');

set local role service_role;
-- Simulate a capture written by the old Edge function, which trimmed before submitting.
do $$
declare
  digest text := (select encode(sha256(convert_to(token->>'token','UTF8')),'hex') from test_capture);
  legacy_id uuid := gen_random_uuid();
  plain_id uuid := gen_random_uuid();
  retry_text text := E'\t  Saved idea\n' || chr(65279);
begin
  perform public.life_submit_capture(digest,legacy_id,'text','Saved idea');
  perform life_test.ok(public.life_submit_capture(digest,legacy_id,'text_verbatim',retry_text)->>'id' = legacy_id::text,
    'an unchanged pre-upgrade request replays its old capture');
  perform life_test.ok(public.life_submit_capture(digest,legacy_id,'text_verbatim',repeat(' ',8000) || 'Saved idea')->>'id' = legacy_id::text,
    'an old request that fit the trimmed length limit can still replay');
  perform life_test.denies(format('select public.life_submit_capture(%L,%L,''text_verbatim'',''Another idea'')',digest,legacy_id),'23505');
  perform public.life_submit_capture(digest,plain_id,'text_verbatim','Saved idea');
  perform life_test.denies(format('select public.life_submit_capture(%L,%L,''text_verbatim'',%L)',digest,plain_id,retry_text),'23505');
  perform life_test.denies(format('select public.life_submit_capture(%L,%L,''text_verbatim'',%L)',digest,gen_random_uuid(),
    repeat(' ',8000) || 'x'),'22001');
end
$$;
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  note_id,'text_verbatim',E'  Saved idea\n')->>'id' = note_id::text,'text capture uses hashed token') from test_capture;
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  note_id,'text_verbatim',E'  Saved idea\n')->>'id' = note_id::text,'capture retry is idempotent') from test_capture;
select life_test.denies($sql$select public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  note_id,'text_verbatim','Saved idea') from test_capture$sql$,'23505');
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  url_id,'url','https://example.test/article')->>'id' = url_id::text,'URL capture') from test_capture;
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  file_id,'file','YWJj','notes.txt')->>'id' = file_id::text,'file capture') from test_capture;
select life_test.denies($sql$select public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  gen_random_uuid(),'file','YWJj','../bad.txt') from test_capture$sql$,'22023');
select life_test.denies($sql$select public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  gen_random_uuid(),'text',repeat('a',8001)) from test_capture$sql$,'22023');

set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.inbox_items_v where domain = 'life' and kind = 'capture') = 5,
  'Inbox receives five distinct captures across both writer versions');
select life_test.ok((select payload->>'text' from public.life_proposals where id = note_id) = E'  Saved idea\n',
  'changed-content retry preserves the exact original capture') from test_capture;
select life_test.ok(public.life_capture_file(file_id) = 'YWJj','owner can download capture bytes') from test_capture;
select life_test.claim('other');
select life_test.ok(public.life_capture_file(file_id) is null,'other owner cannot download') from test_capture;
select life_test.claim('owner');
select life_test.ok(public.life_revoke_capture_token((token->>'id')::uuid),'owner revokes device token') from test_capture;
set local role service_role;
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  gen_random_uuid(),'text','Refused') is null,'revoked device cannot submit') from test_capture;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_discard_capture(file_id),'owner discards a capture') from test_capture;
select life_test.ok(public.life_capture_file(file_id) is null,'discard removes attachment') from test_capture;

-- Daily metrics are written by the same first-party owner context as capture settings.
select life_test.ok(public.life_upsert_health_day(current_date,1000,1500,1500) = jsonb_build_object('day',current_date),
  'health accepts a 25-hour local day');
select public.life_upsert_health_day(current_date - 30,1000000,null,0);
select public.life_upsert_health_day(current_date + 1,0,0,0);

select life_test.ok(public.life_upsert_usage_day(current_date,
  '[{"dimension":"category","key":"reading","minutes":1500},{"dimension":"app","key":"reading","minutes":0}]')->>'row_count' = '2',
  'usage accepts a 25-hour local day and the same key in both dimensions');
select public.life_upsert_usage_day(current_date - 30,
  (select jsonb_agg(jsonb_build_object('dimension','app','key','com.example.app' || i,'minutes',i))
    from generate_series(1,200) as apps(i)));
select public.life_upsert_usage_day(current_date + 1,
  jsonb_build_array(jsonb_build_object('dimension','category','key',' ' || repeat('x',200) || ' ','minutes',1)));

select life_test.ok(not has_table_privilege('public.life_health_daily','INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('public.life_usage_daily','INSERT, UPDATE, DELETE, TRUNCATE'),
  'direct daily table writes remain revoked');

select life_test.denies('select public.life_upsert_health_day(' || args || ')','22023')
from (values ('null,0,0,0'), ('''infinity'',0,0,0'), ('current_date - 31,0,0,0'), ('current_date + 2,0,0,0'),
  ('current_date,-1,0,0'), ('current_date,1000001,0,0'), ('current_date,0,-1,0'), ('current_date,0,1501,0'),
  ('current_date,0,0,-1'), ('current_date,0,0,1501')) as invalid(args);
select life_test.denies('select public.life_upsert_usage_day(' || day_arg || ',''[]'')','22023')
from (values ('null'), ('''infinity'''), ('current_date - 31'), ('current_date + 2')) as invalid(day_arg);

select life_test.denies(format('select public.life_upsert_usage_day(current_date,%L::jsonb)',payload),'22023')
from (values
  (null::jsonb), ('null'::jsonb), ('{}'::jsonb), ('[null]'::jsonb),
  ('[{"dimension":"device","key":"reading","minutes":10}]'::jsonb),
  ('[{"dimension":"category","key":"   ","minutes":10}]'::jsonb),
  ('[{"dimension":"category","key":17,"minutes":10}]'::jsonb),
  (jsonb_build_array(jsonb_build_object('dimension','category','key',repeat('x',201),'minutes',10))),
  ('[{"dimension":"category","key":"reading"}]'::jsonb),
  ('[{"dimension":"category","key":"reading","minutes":"10"}]'::jsonb),
  ('[{"dimension":"category","key":"reading","minutes":-1}]'::jsonb),
  ('[{"dimension":"category","key":"reading","minutes":1.5}]'::jsonb),
  ('[{"dimension":"category","key":"reading","minutes":1e100}]'::jsonb),
  ('[{"dimension":"category","key":"new","minutes":10},{"dimension":"app","key":"bad","minutes":1501}]'::jsonb),
  ('[{"dimension":"app","key":"reading","minutes":1},{"dimension":"app","key":"reading","minutes":2}]'::jsonb),
  ((select jsonb_agg(jsonb_build_object('dimension','app','key','com.example.app' || i,'minutes',i))
    from generate_series(1,201) as apps(i)))
) as invalid(payload);
select life_test.denies($sql$select public.life_upsert_usage_day(current_date,
  jsonb_build_array(jsonb_build_object('dimension','category','key','x' || repeat(' ',1000000),'minutes',10)))
$sql$,'22023');

select life_test.ok((select count(*) from public.life_health_daily) = 3
  and (select steps = 1000 and sleep_minutes = 1500 and exercise_minutes = 1500
    from public.life_health_daily where day = current_date), 'invalid health writes leave the existing day intact');
select life_test.ok((select count(*) from public.life_usage_daily) = 203
  and (select count(*) from public.life_usage_daily where day = current_date
    and (dimension,key,minutes) in (('category','reading',1500),('app','reading',0))) = 2,
  'invalid usage writes leave the whole existing day intact');

select life_test.claim('other');
select life_test.ok((select count(*) from public.life_health_daily) = 0
  and (select count(*) from public.life_usage_daily) = 0, 'another owner cannot read the first owner daily rows');
select public.life_upsert_health_day(current_date,17,11,7);
select public.life_upsert_usage_day(current_date,'[{"dimension":"category","key":"reading","minutes":22}]');

select life_test.claim('owner');
select public.life_upsert_health_day(current_date,null,null,null);
select life_test.ok((select count(*) from public.life_health_daily) = 3
  and (select steps is null and sleep_minutes is null and exercise_minutes is null
    from public.life_health_daily where day = current_date), 'health upsert stores null metrics on the existing day');
select public.life_upsert_usage_day(current_date,'[{"dimension":"app","key":"reading","minutes":12}]');
select public.life_upsert_usage_day(current_date,'[{"dimension":"app","key":"reading","minutes":12}]');
select life_test.ok((select count(*) from public.life_usage_daily where day = current_date) = 1
  and (select dimension = 'app' and key = 'reading' and minutes = 12
    from public.life_usage_daily where day = current_date), 'replacement removes omitted rows and can be retried');
select public.life_upsert_usage_day(current_date,'[]');
select life_test.ok((select count(*) from public.life_usage_daily where day = current_date) = 0
  and (select count(*) from public.life_usage_daily where day = current_date - 30) = 200
  and (select key = ' ' || repeat('x',200) || ' ' and minutes = 1
    from public.life_usage_daily where day = current_date + 1), 'clearing one day preserves other days and supplied keys');

select life_test.claim('other');
select life_test.ok((select steps = 17 and sleep_minutes = 11 and exercise_minutes = 7
    from public.life_health_daily where day = current_date)
  and (select dimension = 'category' and key = 'reading' and minutes = 22
    from public.life_usage_daily where day = current_date), 'one owner cannot overwrite another owner daily rows');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_health_daily) = 0
  and (select count(*) from public.life_usage_daily) = 0, 'OAuth cannot read the daily tables');
select life_test.denies('select public.life_upsert_health_day(current_date,1,1,1)');
select life_test.denies('select public.life_upsert_usage_day(current_date,''[]'')');

select life_test.ok(not has_function_privilege(role_name,'public.life_upsert_health_day(date,integer,integer,integer)','EXECUTE')
  and not has_function_privilege(role_name,'public.life_upsert_usage_day(date,jsonb)','EXECUTE'),
  role_name || ' cannot execute either daily writer')
from (values ('anon'), ('service_role')) as roles(role_name);
set local role anon;
select life_test.denies('select public.life_upsert_health_day(current_date,1,1,1)');
select life_test.denies('select public.life_upsert_usage_day(current_date,''[]'')');
rollback;
\echo OS-L9 capture RLS, hashing, file storage, revocation, and daily writers passed
