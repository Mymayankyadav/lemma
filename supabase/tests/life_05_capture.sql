begin;
insert into public.life_health_daily(user_id,day,steps,sleep_minutes) select id,current_date,1000,420 from life_test.owners;
insert into public.life_usage_daily(user_id,day,app_category,minutes) select id,current_date,'reading',30 from life_test.owners;
create temp table test_capture(token jsonb, note_id uuid, url_id uuid, file_id uuid);
grant all on test_capture to authenticated, service_role;
set local role authenticated;
select life_test.claim('owner');
insert into test_capture values (public.life_create_capture_token('Phone Shortcut'),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
select life_test.ok((select count(*) from public.life_health_daily) = 1
  and (select count(*) from public.life_usage_daily) = 1,'daily tables are owner-scoped');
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
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  note_id,'text','Saved idea')->>'id' = note_id::text,'text capture uses hashed token') from test_capture;
select life_test.ok(public.life_submit_capture(encode(sha256(convert_to(token->>'token','UTF8')),'hex'),
  note_id,'text','Saved idea')->>'id' = note_id::text,'capture retry is idempotent') from test_capture;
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
select life_test.ok((select count(*) from public.inbox_items_v where domain = 'life' and kind = 'capture') = 3,'Inbox receives three captures');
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
rollback;
\echo OS-L9 capture RLS, hashing, file storage and revocation passed
