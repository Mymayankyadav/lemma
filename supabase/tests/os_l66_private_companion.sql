-- Run on a disposable branch database with the synthetic Life owner fixture
-- (tests/mcp/sql/fixtures/life/owner.sql) and OS-L66 migration installed.
-- All test changes are rolled back; never point this test at production.
begin;
create extension if not exists pgtap;
set local search_path = public, extensions, pg_temp;
select plan(67);

select is((select relpersistence::text from pg_class where oid='lemma_life.private_companion_items'::regclass),'u','private table is unlogged');
select ok((select relrowsecurity from pg_class where oid='lemma_life.private_companion_items'::regclass),'RLS enabled');
select is((select count(*)::integer from pg_policies where schemaname='lemma_life' and tablename='private_companion_items'),0,'no RLS policy grants access');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('anon','lemma_life.private_companion_items',p)),'anon cannot touch private table');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('authenticated','lemma_life.private_companion_items',p)),'authenticated cannot touch private table');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('service_role','lemma_life.private_companion_items',p)),'service role must use RPCs');

-- Verify effective table ACLs on the additional live-only tables as well.
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('anon','lemma_life.private_companion_closures',p)),'anon cannot access the close barrier');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('authenticated','lemma_life.private_companion_closures',p)),'authenticated cannot access the close barrier');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('anon','lemma_life.private_companion_audit',p)),'anon cannot access audit');
select ok(not exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege('authenticated','lemma_life.private_companion_audit',p)),'authenticated cannot access audit');

create temp table os_l66_test (
  owner_id uuid, other_id uuid, owner_session uuid, device_id uuid, device_key_id uuid, key_id text,
  session_id uuid, client_id uuid, oauth_id uuid, oauth_session uuid, grant_id uuid, generation bigint,
  capture_id uuid, turn_id uuid, second_capture_id uuid, sent_at text, capture jsonb, turn_payload jsonb,
  other_capture jsonb, result jsonb, allowed boolean, removed integer
);
grant select,update on os_l66_test to service_role;

do $$
declare
  owner_id uuid := life_test.id('owner');
  other_id uuid := life_test.id('other');
  device_id uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  capture_id uuid := gen_random_uuid();
  turn_id uuid := gen_random_uuid();
  second_capture_id uuid := gen_random_uuid();
  chat jsonb := life_test.search_grant(owner_id);
  request_id uuid := gen_random_uuid();
  grant_id uuid := gen_random_uuid();
  sent_at text := lemma_life.cobrowse_wire_time(clock_timestamp());
  key_id text;
  device_key_id uuid;
  capture jsonb;
begin
  insert into public.app_devices(user_id,id,label,device_key,platform)
    values(owner_id,device_id,'OS-L66 synthetic phone','private-companion-test','android');
  perform life_test.claim('owner');
  set local role authenticated;
  select r->>'key_id',(r->>'id')::uuid into key_id,device_key_id from
    (select public.life_register_device_key(device_id,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M') r) q;
  reset role;
  insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    values(owner_id,request_id,(chat->>'client')::uuid,'life.browser',600,0,statement_timestamp(),
      statement_timestamp()+interval '10 minutes','approved',statement_timestamp());
  insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
    values(owner_id,grant_id,(chat->>'client')::uuid,request_id,'life.browser',0,clock_timestamp(),clock_timestamp()+interval '10 minutes');
  capture := jsonb_build_object('sent_at',sent_at,'site_domain','example.invalid','content',jsonb_build_object(
    'capture_id',capture_id,'session_id',session_id,'tab_ref','tab1','kind','selection','url','https://example.invalid/private-path',
    'title','SYNTHETIC-PRIVATE-TITLE','created_at',sent_at,'expires_at',sent_at,'private',true,'text','SYNTHETIC-PRIVATE-TEXT'));
  insert into os_l66_test(owner_id,other_id,owner_session,device_id,device_key_id,key_id,session_id,client_id,oauth_id,oauth_session,
    grant_id,generation,capture_id,turn_id,second_capture_id,sent_at,capture,turn_payload,other_capture)
  values(owner_id,other_id,(select o.session_id from life_test.owners o where o.id=owner_id),device_id,device_key_id,key_id,session_id,
    (chat->>'client')::uuid,(chat->>'oauth')::uuid,(chat->>'session')::uuid,grant_id,0,capture_id,turn_id,second_capture_id,sent_at,capture,
    jsonb_build_object('sent_at',sent_at,'site_domain','example.invalid','code','IAA-AAA','content',jsonb_build_object(
      'turn_id',turn_id,'sent_at',sent_at,'question','SYNTHETIC-PRIVATE-TEXT','capture_ids',jsonb_build_array(capture_id),
      'url','https://example.invalid/private-path','title','SYNTHETIC-PRIVATE-TITLE')),
    jsonb_set(jsonb_set(capture,'{content,capture_id}',to_jsonb(second_capture_id)),'{content,tab_ref}','"tab2"'));
end
$$;

-- Call the service-only RPCs, not the store directly.
set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.other_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('01',32),'hex'),'tab1',f.capture_id,'capture',f.capture,null);
reset role;
select ok((select allowed is false from os_l66_test),'cross-owner put refused');
set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation+1,null,
  f.key_id,decode(repeat('01',32),'hex'),'tab1',f.capture_id,'capture',f.capture,null);
reset role;
select ok((select allowed is false from os_l66_test),'stale generation put refused');
set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('01',32),'hex'),'tab1',f.capture_id,'capture',f.capture,null);
reset role;
select ok((select allowed from os_l66_test),'owner and live generation can put');
set local role service_role;
update os_l66_test f set result=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'capture',jsonb_build_object('capture_id',f.capture_id));
reset role;
select is((select result->>'code' from os_l66_test),'refused','unattached capture is not readable before claim');
set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('02',32),'hex'),'tab1',f.turn_id,'handoff_turn',f.turn_payload,null);
reset role;
select ok((select allowed from os_l66_test),'owner creates private turn');
set local role service_role;
update os_l66_test f set result=public.private_companion_read(f.other_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'turn','{"code":"IAA-AAA"}');
reset role;
select is((select result->>'code' from os_l66_test),'denied','other owner cannot claim private turn');
set local role service_role;
update os_l66_test f set result=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'turn','{"code":"IAA-AAA"}');
reset role;
select ok((select result#>'{value,turn}' @> '{"private":true,"live_only":true,"state":"claimed"}'::jsonb from os_l66_test),'owner chat claims private turn');
set local role service_role;
update os_l66_test f set result=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'capture',jsonb_build_object('capture_id',f.capture_id));
reset role;
select ok((select result#>'{value,capture}' @> '{"private":true,"live_only":true,"text":"SYNTHETIC-PRIVATE-TEXT"}'::jsonb from os_l66_test),'claimed chat reads private capture');
set local role service_role;
update os_l66_test f set removed=public.private_companion_close(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation+1,null,
  f.key_id,decode(repeat('03',32),'hex'),'tab1');
reset role;
select is((select removed from os_l66_test),-1,'stale generation close refused');
set local role service_role;
update os_l66_test f set removed=public.private_companion_close(f.other_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('03',32),'hex'),'tab1');
reset role;
select is((select removed from os_l66_test),-1,'cross-owner close refused');
set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('04',32),'hex'),'tab2',f.second_capture_id,'capture',f.other_capture,null);
update os_l66_test f set removed=public.private_companion_close(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('03',32),'hex'),'tab1');
reset role;
select is((select removed from os_l66_test),2,'signed close deletes only matching tab items');
select is((select count(*)::integer from lemma_life.private_companion_items i join os_l66_test f on (i.owner_id,i.session_id)=(f.owner_id,f.session_id)),1,'other tab remains');
update lemma_life.private_companion_items i set created_at=statement_timestamp()-interval '31 minutes',expires_at=statement_timestamp()-interval '1 minute'
  from os_l66_test f where (i.owner_id,i.id)=(f.owner_id,f.second_capture_id);
-- Set the expiry exactly relative to the creation timestamp for the table check.
select lemma_life.sweep_private_companion();
select is((select count(*)::integer from lemma_life.private_companion_items i join os_l66_test f on (i.owner_id,i.session_id)=(f.owner_id,f.session_id)),0,'sweep removes expired rows');
delete from lemma_life.private_companion_closures c using os_l66_test f where (c.owner_id,c.session_id)=(f.owner_id,f.session_id);

-- A claimed Private turn may have no captures. The successful empty page
-- still needs a categorical audit row without any content fields.
create temp table os_l66_empty as select f.*,gen_random_uuid() as empty_turn,
  null::jsonb as claim,null::jsonb as empty_page,0::integer as audit_before from os_l66_test f;
grant select,update on os_l66_empty to service_role;
set local role service_role;
update os_l66_empty f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('21',32),'hex'),'tab1',f.empty_turn,'handoff_turn',
  jsonb_set(jsonb_set(jsonb_set(f.turn_payload,'{content,turn_id}',to_jsonb(f.empty_turn)),
    '{content,capture_ids}','[]'::jsonb),'{code}','"OAB-AAA"'),null);
reset role;
select ok((select allowed from os_l66_empty),'zero-capture Private turn admitted');
set local role service_role;
update os_l66_empty f set claim=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'turn','{"code":"OAB-AAA"}');
reset role;
select ok((select claim#>>'{value,turn,state}'='claimed' from os_l66_empty),'zero-capture Private turn claimed');
update os_l66_empty f set audit_before=(select count(*)::integer from lemma_life.private_companion_audit a
  where a.owner_id=f.owner_id and a.kind='captures' and a.operation='read' and a.outcome='done');
set local role service_role;
update os_l66_empty f set empty_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.claim#>>'{value,since}'));
reset role;
select ok((select empty_page#>'{value,captures}'='[]'::jsonb
  and empty_page#>>'{value,has_more}'='false' from os_l66_empty),'zero-capture Private page succeeds');
select is((select (select count(*)::integer from lemma_life.private_companion_audit a
   where a.owner_id=f.owner_id and a.kind='captures' and a.operation='read' and a.outcome='done')
   - f.audit_before from os_l66_empty f),1,'empty page writes exactly one categorical read audit');

-- Mixed hand-off: three durable Personal slots and two live Private slots,
-- with the page break falling immediately before the second Private capture.
create temp table os_l66_mixed as select f.*,gen_random_uuid() as mixed_turn,
  gen_random_uuid() as personal_a,gen_random_uuid() as personal_b,gen_random_uuid() as personal_c,
  gen_random_uuid() as private_a,gen_random_uuid() as private_b,
  null::jsonb as first_page,null::jsonb as second_page,null::jsonb as expired_page
  from os_l66_test f;
grant select,update on os_l66_mixed to service_role;
set local role service_role;
update os_l66_mixed f set allowed=(
  public.life_cobrowse_record_capture(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
    (f.capture->'content')||jsonb_build_object('capture_id',f.personal_a,'private',false),decode(repeat('11',32),'hex'))
  and public.life_cobrowse_record_capture(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
    (f.capture->'content')||jsonb_build_object('capture_id',f.personal_b,'private',false),decode(repeat('12',32),'hex'))
  and public.life_cobrowse_record_capture(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
    (f.capture->'content')||jsonb_build_object('capture_id',f.personal_c,'private',false),decode(repeat('13',32),'hex')));
reset role;
select ok((select allowed from os_l66_mixed),'three Personal captures admitted by ordinary signed RPC');
set local role service_role;
update os_l66_mixed f set allowed=(
  public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
    decode(repeat('14',32),'hex'),'tab1',f.private_a,'capture',jsonb_set(f.capture,'{content,capture_id}',to_jsonb(f.private_a)),null)
  and public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
    decode(repeat('15',32),'hex'),'tab2',f.private_b,'capture',
    jsonb_set(jsonb_set(f.capture,'{content,capture_id}',to_jsonb(f.private_b)),'{content,tab_ref}','"tab2"'),null));
reset role;
select ok((select allowed from os_l66_mixed),'two Private captures admitted to live store only');
set local role service_role;
update os_l66_mixed f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,f.key_id,
  decode(repeat('16',32),'hex'),'tab1',f.mixed_turn,'handoff_turn',
  jsonb_set(jsonb_set(jsonb_set(f.turn_payload,'{content,turn_id}',to_jsonb(f.mixed_turn)),
    '{content,capture_ids}',jsonb_build_array(f.personal_a,f.private_a,f.personal_b,f.personal_c,f.private_b)),'{code}','"OAA-AAA"'),null);
reset role;
select ok((select allowed from os_l66_mixed),'mixed turn is admitted with signed order');
set local role service_role;
update os_l66_mixed f set result=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'turn','{"code":"OAA-AAA"}');
reset role;
select ok((select result#>'{value,turn,capture_ids}'=jsonb_build_array(personal_a,private_a,personal_b,personal_c,private_b)
  from os_l66_mixed),'claim preserves signed mixed capture order');
select ok((select (result#>>'{value,since}')::timestamptz>=timestamptz '9000-01-01' from os_l66_mixed),'claim exposes the first turn-bound cursor');
set local role service_role;
update os_l66_mixed f set first_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.result#>>'{value,since}'));
update os_l66_mixed f set second_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.first_page#>>'{value,since}'));
reset role;
select ok((select (select jsonb_agg(x->'capture_id') from jsonb_array_elements(first_page#>'{value,captures}') x)
  =jsonb_build_array(personal_a,private_a,personal_b,personal_c)
  and first_page#>>'{value,captures,0,private}'='false'
  and first_page#>>'{value,captures,1,live_only}'='true'
  and first_page#>>'{value,has_more}'='true' from os_l66_mixed),'one ordered mixed page ending with Personal');
select ok((select second_page#>>'{value,captures,0,capture_id}'=private_b::text
  and second_page#>>'{value,captures,0,live_only}'='true' and second_page#>>'{value,has_more}'='false'
  from os_l66_mixed),'next page begins with Private and ends without repeats');
update lemma_life.private_companion_items i set created_at=statement_timestamp()-interval '31 minutes',
  expires_at=statement_timestamp()-interval '1 minute' from os_l66_mixed f where (i.owner_id,i.id)=(f.owner_id,f.private_b);
select lemma_life.sweep_private_companion();
set local role service_role;
update os_l66_mixed f set expired_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.first_page#>>'{value,since}'));
update os_l66_mixed f set result=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'capture',jsonb_build_object('capture_id',f.private_b));
reset role;
select ok((select expired_page#>'{value,captures}'=jsonb_build_array(jsonb_build_object(
  'capture_id',private_b,'private',true,'live_only',true,'gone',true))
  and expired_page#>>'{value,since}'=second_page#>>'{value,since}'
  and expired_page#>>'{value,has_more}'='false' from os_l66_mixed),'expired item keeps its slot and cursor without alternate-store lookup');
select is((select result->>'code' from os_l66_mixed),'refused','expired Private ID does not route to legacy reader');
select is((select result#>>'{details,gone}' from os_l66_mixed),'true','expired direct read reports gone');
select ok(not exists(select 1 from public.life_owner_captures c join os_l66_mixed f
  on c.id in (f.private_a,f.private_b)),'no Private capture in durable capture table');

-- A life.watch attachment authorizes 51 Personal captures older than
-- the life.browser hand-off's remaining Private capture.
create temp table os_l66_leading as select f.*,gen_random_uuid() as watch_session,
  gen_random_uuid() as watch_request,gen_random_uuid() as watch_grant,
  gen_random_uuid() as page_key,gen_random_uuid() as next_key,
  null::jsonb as leading_page,null::jsonb as trailing_page from os_l66_mixed f;
grant select,update on os_l66_leading to service_role;
insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
  select owner_id,watch_request,client_id,'life.watch',600,generation,statement_timestamp(),
    statement_timestamp()+interval '10 minutes','approved',statement_timestamp()
  from os_l66_leading;
insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
  select owner_id,watch_grant,client_id,watch_request,'life.watch',generation,clock_timestamp(),clock_timestamp()+interval '10 minutes'
  from os_l66_leading;
insert into public.life_browser_sessions(user_id,id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
  select owner_id,watch_session,device_id,device_key_id,generation,'watch',client_id,
    'OS-L66 Personal list','active',clock_timestamp()+interval '10 minutes' from os_l66_leading;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner_id,watch_session,1 from os_l66_leading;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
  select owner_id,watch_session,client_id,'life.watch',watch_grant,1 from os_l66_leading;
insert into lemma_life.cobrowse_access_requests(user_id,request_id,auth_session_id)
  select owner_id,watch_request,oauth_session from os_l66_leading;
insert into lemma_life.mcp_approval_devices(user_id,request_id,device_id,device_key_id)
  select owner_id,watch_request,device_id,device_key_id from os_l66_leading;
insert into lemma_life.cobrowse_upload_sessions(owner_id,session_id,device_id,device_key_id,generation)
  select owner_id,watch_session,device_id,device_key_id,generation from os_l66_leading;
insert into public.life_owner_captures(id,owner_id,session_id,kind,url,title,meta,created_at,expires_at,attachment_version,upload_sha256)
  select gen_random_uuid(),f.owner_id,f.watch_session,'selection','https://example.invalid/earlier','Synthetic earlier item',
    '{"tab_ref":"tab1"}',i.created_at-n*interval '1 second',i.created_at-n*interval '1 second'+interval '24 hours',
    1,decode(repeat('41',32),'hex')
  from os_l66_leading f join lemma_life.private_companion_items i on (i.owner_id,i.id)=(f.owner_id,f.private_a)
  cross join generate_series(1,51) n;
set local role service_role;
update os_l66_leading f set leading_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,f.page_key,'captures','{}'::jsonb);
update os_l66_leading f set trailing_page=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,f.next_key,'captures',
  jsonb_build_object('since',f.leading_page#>>'{value,since}'));
reset role;
select ok((select jsonb_array_length(leading_page#>'{value,captures}')=50 and leading_page#>>'{value,has_more}'='true'
  and not exists(select 1 from jsonb_array_elements(leading_page#>'{value,captures}') c
    where c->>'private' is distinct from 'false') from os_l66_leading),'the first full page contains only Personal captures');
select ok(exists(select 1 from os_l66_leading f join public.life_grant_uses u
  on (u.user_id,u.request_key)=(f.owner_id,f.page_key) join lemma_life.mcp_call_details d using(user_id,request_key)
  where (u.client_id,u.grant_id,u.scope,u.decision)=(f.client_id,f.watch_grant,'life.watch','served')
    and (d.tool,d.operation,d.outcome)=('browser_read','captures','done')),
  'the Personal-only first page records a served receipt with its Watch list grant and scope');
select ok((select jsonb_array_length(trailing_page#>'{value,captures}')=2 and trailing_page#>>'{value,has_more}'='false'
  and trailing_page#>>'{value,captures,0,private}'='false'
  and trailing_page#>>'{value,captures,1,capture_id}'=private_a::text
  and trailing_page#>>'{value,captures,1,live_only}'='true' from os_l66_leading),
  'the next page returns the final Personal capture and the live Private capture');
select ok(exists(select 1 from os_l66_leading f join public.life_grant_uses u
  on (u.user_id,u.request_key)=(f.owner_id,f.next_key) join lemma_life.mcp_call_details d using(user_id,request_key)
  where (u.client_id,u.grant_id,u.scope,u.decision)=(f.client_id,f.grant_id,'life.browser','served')
    and (d.tool,d.operation,d.outcome)=('browser_read','captures','done')),
  'the page containing Private data records a served receipt under its own browser grant');
update public.life_grants g set revoked_at=clock_timestamp() from os_l66_leading f
  where (g.user_id,g.id)=(f.owner_id,f.watch_grant);

-- The preceding hand-off still owns one readable Private capture. Retire
-- this tab through the same close path before counting the next fixture.
set local role service_role;
update os_l66_mixed f set removed=public.private_companion_close(f.owner_id,f.owner_session,f.session_id,
  f.device_id,f.generation,null,f.key_id,decode(repeat('17',32),'hex'),'tab1');
reset role;
select ok((select removed>0 and not exists (
  select 1 from lemma_life.private_companion_items i where i.owner_id=f.owner_id and i.id=f.private_a
) from os_l66_mixed f),'previously claimed Private slot is retired before the next list');

-- Ordinary attached capture list: 52 total items (51 Personal, one Private)
-- require a merged first page and a coherent Personal-only second page.
create temp table os_l66_attached as select f.*,gen_random_uuid() as attached_session,
  gen_random_uuid() as personal_capture,gen_random_uuid() as private_capture,
  null::jsonb as first_list,null::jsonb as legacy_second,null::jsonb as private_second from os_l66_test f;
grant select,update on os_l66_attached to service_role;
insert into public.life_browser_sessions(user_id,id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
  select owner_id,attached_session,device_id,device_key_id,generation,'drive',client_id,
    'OS-L66 attached list','active',clock_timestamp()+interval '20 minutes' from os_l66_attached;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner_id,attached_session,1 from os_l66_attached;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
  select owner_id,attached_session,client_id,'life.browser',grant_id,1 from os_l66_attached;
insert into lemma_life.cobrowse_access_requests(user_id,request_id,auth_session_id)
  select f.owner_id,g.request_id,f.oauth_session from os_l66_attached f
    join public.life_grants g on (g.user_id,g.id)=(f.owner_id,f.grant_id);
insert into lemma_life.mcp_approval_devices(user_id,request_id,device_id,device_key_id)
  select f.owner_id,g.request_id,f.device_id,f.device_key_id from os_l66_attached f
    join public.life_grants g on (g.user_id,g.id)=(f.owner_id,f.grant_id);
set local role service_role;
update os_l66_attached f set allowed=public.life_cobrowse_record_capture(f.owner_id,f.owner_session,
  f.attached_session,f.device_id,f.generation,1,f.key_id,
  (f.capture->'content')||jsonb_build_object('capture_id',f.personal_capture,'session_id',f.attached_session,
    'private',false),decode(repeat('31',32),'hex'));
reset role;
select ok((select allowed from os_l66_attached),'Personal capture admitted via attached RPC');
set local role service_role;
update os_l66_attached f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.attached_session,
  f.device_id,f.generation,1,f.key_id,decode(repeat('32',32),'hex'),'tab1',f.private_capture,'capture',
  jsonb_set(jsonb_set(f.capture,'{content,capture_id}',to_jsonb(f.private_capture)),
    '{content,session_id}',to_jsonb(f.attached_session)),null);
reset role;
select ok((select allowed from os_l66_attached),'live Private capture admitted on same attachment');
insert into public.life_owner_captures(id,owner_id,session_id,kind,url,title,meta,created_at,expires_at,attachment_version,upload_sha256)
select gen_random_uuid(),f.owner_id,f.attached_session,'selection','https://example.invalid/list',
  'Synthetic Personal list item','{"tab_ref":"tab1"}'::jsonb,i.created_at+n*interval '1 millisecond',
  i.created_at+n*interval '1 millisecond'+interval '24 hours',1,decode(repeat('33',32),'hex')
from os_l66_attached f join lemma_life.private_companion_items i
  on (i.owner_id,i.id)=(f.owner_id,f.private_capture) cross join generate_series(1,50) n;
set local role service_role;
update os_l66_attached f set first_list=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures','{}'::jsonb);
reset role;
select ok((select jsonb_array_length(first_list#>'{value,captures}')=50
  and first_list#>>'{value,has_more}'='true'
  and not exists(select 1 from jsonb_array_elements(first_list#>'{value,captures}') c
    where jsonb_typeof(c->'tab_ref') is distinct from 'string')
  and exists(select 1 from jsonb_array_elements(first_list#>'{value,captures}') c
    where c->>'capture_id'=personal_capture::text and c->>'private'='false')
  and exists(select 1 from jsonb_array_elements(first_list#>'{value,captures}') c
    where c->>'capture_id'=private_capture::text and c->>'live_only'='true')
  from os_l66_attached),'ordinary attached page contains Personal plus Private');
set local role service_role;
update os_l66_attached f set private_second=public.private_companion_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.first_list#>>'{value,since}'));
update os_l66_attached f set legacy_second=public.life_cobrowse_read(f.owner_id,f.oauth_id,f.oauth_session,
  extract(epoch from clock_timestamp()+interval '10 minutes')::bigint,gen_random_uuid(),'captures',
  jsonb_build_object('since',f.first_list#>>'{value,since}'));
reset role;
select ok((select private_second->>'miss'='true'
  and jsonb_array_length(legacy_second#>'{value,captures}')=2
  and legacy_second#>>'{value,has_more}'='false'
  and (legacy_second#>>'{value,since}')::timestamptz>(first_list#>>'{value,since}')::timestamptz
  and not exists(select 1 from jsonb_array_elements(legacy_second#>'{value,captures}') c
    join lateral jsonb_array_elements(first_list#>'{value,captures}') p
      on c->>'capture_id'=p->>'capture_id')
  from os_l66_attached),'next page preserves remaining Personal captures and cursor');

set local role service_role;
update os_l66_test f set allowed=public.private_companion_put(f.owner_id,f.owner_session,f.session_id,f.device_id,f.generation,null,
  f.key_id,decode(repeat('01',32),'hex'),'tab3',f.capture_id,'capture',
  jsonb_set(f.capture,'{content,tab_ref}','"tab3"'),null);
reset role;
select ok((select allowed and exists (
  select 1 from lemma_life.private_companion_items i where i.owner_id=f.owner_id and i.id=f.capture_id
) from os_l66_test f),'Stop fixture starts with a live Private capture');
update public.life_policy p set enabled=false,generation=p.generation+1 from os_l66_test f where p.user_id=f.owner_id;
select is((select count(*)::integer from lemma_life.private_companion_items i join os_l66_test f on (i.owner_id,i.session_id)=(f.owner_id,f.session_id)),0,'Stop deletes items in the same transaction');
select ok(not exists(select 1 from lemma_life.private_companion_audit a join os_l66_test f on a.owner_id=f.owner_id
  where to_jsonb(a)::text like '%SYNTHETIC-PRIVATE-%' or to_jsonb(a)::text like '%private-path%'),'audit never contains private text, title or URL path');
select ok(exists(select 1 from lemma_life.private_companion_audit a join os_l66_test f on a.owner_id=f.owner_id
  where a.kind='capture' and a.operation='put' and a.outcome='done' and a.site_domain='example.invalid'),'audit has only categorical metadata and domain');

-- A revoked grant cleans every Private tab of that session synchronously,
-- including a sibling tab not directly carrying the grant.
create temp table os_l66_revoke as select f.*,gen_random_uuid() as revoked_session,
  gen_random_uuid() as unrelated_session,gen_random_uuid() as linked_item,
  gen_random_uuid() as sibling_item,gen_random_uuid() as unrelated_item from os_l66_test f;
insert into lemma_life.private_companion_items(owner_id,session_id,device_id,device_key_id,generation,
  attached_grant_id,tab_ref,id,kind,payload,upload_sha256,created_at,expires_at)
select f.owner_id,case when n=3 then f.unrelated_session else f.revoked_session end,
  f.device_id,f.device_key_id,f.generation,case when n=1 then f.grant_id else null end,
  case when n=2 then 'tab2' else 'tab1' end,
  case n when 1 then f.linked_item when 2 then f.sibling_item else f.unrelated_item end,
  'capture','{}'::jsonb,decode(repeat('34',32),'hex'),
  statement_timestamp(),statement_timestamp()+interval '30 minutes'
from os_l66_revoke f cross join generate_series(1,3) n;
select is((select count(*)::integer from lemma_life.private_companion_items i join os_l66_revoke f
  on (i.owner_id,i.session_id)=(f.owner_id,f.revoked_session)),2,'two Private tabs staged for revocation');
update public.life_grants g set revoked_at=clock_timestamp() from os_l66_revoke f
  where (g.user_id,g.id)=(f.owner_id,f.grant_id);
select ok((select not exists(select 1 from lemma_life.private_companion_items i
    where (i.owner_id,i.session_id)=(f.owner_id,f.revoked_session))
  and exists(select 1 from lemma_life.private_companion_items i
    where (i.owner_id,i.session_id)=(f.owner_id,f.unrelated_session))
  from os_l66_revoke f),'grant revocation deletes sibling tabs before transaction ends');

-- Conservative audit-domain module: longest recognized suffix wins.
select is(lemma_life.private_companion_audit_domain('courses.example.com'),'example.com','single-label suffix drops subdomains');
select is(lemma_life.private_companion_audit_domain('example.org'),'example.org','already registrable domain is retained');
select is(lemma_life.private_companion_audit_domain('staff.school.ac.uk'),'school.ac.uk','ac.uk suffix');
select is(lemma_life.private_companion_audit_domain('shop.example.co.uk'),'example.co.uk','co.uk suffix');
select is(lemma_life.private_companion_audit_domain('a.b.example.co.in'),'example.co.in','co.in suffix');
select is(lemma_life.private_companion_audit_domain('internal.example.com.au'),'example.com.au','com.au suffix');
select is(lemma_life.private_companion_audit_domain('co.uk'),'omitted','public suffix alone is omitted');
select is(lemma_life.private_companion_audit_domain('foo.example.unknown'),'omitted','unknown suffix is omitted');
select is(lemma_life.private_companion_audit_domain('foo.example.uk'),'omitted','unrecognized country suffix is not guessed');
select is(lemma_life.private_companion_audit_domain('192.0.2.1'),'omitted','IP address omitted');
select is(lemma_life.private_companion_audit_domain('example.com/private-path'),'omitted','path is omitted');
select is(lemma_life.private_companion_audit_domain('a..example.com'),'omitted','malformed host is omitted');
select is(lemma_life.private_companion_audit_domain(null),'omitted','missing domain is literal omitted');
select ok(exists(select 1 from lemma_life.private_companion_audit a join os_l66_test f on a.owner_id=f.owner_id
  where a.site_domain='omitted'),'audit stores literal omitted for missing or refused domain');
select * from finish();
rollback;
