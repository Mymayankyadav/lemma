-- Run on the disposable Life database via tests/mcp/sql/cobrowse.mjs.
begin;

create function pg_temp.browser_chat(p_owner uuid,p_scope text default null)
returns jsonb language plpgsql as $$
declare
  chat jsonb := life_test.search_grant(p_owner);
  request_id uuid;
  browser_grant uuid;
begin
  if p_scope is null then return chat; end if;
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,deadline_at,decision,decided_at)
    values (p_owner,(chat->>'client')::uuid,p_scope,900,0,clock_timestamp()+interval '10 minutes','approved',clock_timestamp())
    returning id into request_id;
  insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    values (p_owner,request_id,(chat->>'client')::uuid,p_scope,0,statement_timestamp(),statement_timestamp()+interval '15 minutes')
    returning id into browser_grant;
  return chat || jsonb_build_object('browser_grant',browser_grant,'scope',p_scope);
end
$$;

create function pg_temp.cobrowse_read(p_owner uuid,p_chat jsonb,p_op text,p_args jsonb,p_key uuid default gen_random_uuid())
returns jsonb language sql as $$
  select public.life_cobrowse_read(p_owner,(p_chat->>'oauth')::uuid,(p_chat->>'session')::uuid,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,p_key,p_op,p_args)
$$;
create function pg_temp.cobrowse_begin(p_owner uuid,p_chat jsonb,p_key uuid,p_op text,p_session uuid,p_args jsonb)
returns jsonb language sql as $$
  select public.life_cobrowse_begin(p_owner,(p_chat->>'oauth')::uuid,(p_chat->>'session')::uuid,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,p_key,p_op,p_session,p_args,25000)
$$;
create function pg_temp.cobrowse_release(p_owner uuid,p_chat jsonb,p_key uuid,p_valid boolean default true)
returns jsonb language sql as $$
  select public.life_cobrowse_release(p_owner,(p_chat->>'oauth')::uuid,(p_chat->>'session')::uuid,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,p_key,
    (public.life_cobrowse_poll(p_owner,p_key)#>>'{result,completed_at}')::timestamptz,p_valid)
$$;

do $$
declare
  owner_id uuid := life_test.id('owner');
  other_id uuid := life_test.id('other');
  owner_session uuid := (select session_id from life_test.owners where id = owner_id);
  phone uuid := gen_random_uuid();
  local_browser uuid := gen_random_uuid();
  live_browser uuid := gen_random_uuid();
  drive_browser uuid := gen_random_uuid();
  lookup_browser uuid := gen_random_uuid();
  capture_id uuid := gen_random_uuid();
  live_capture_id uuid := gen_random_uuid();
  pinned_capture_id uuid := gen_random_uuid();
  expired_text_id uuid := gen_random_uuid();
  turn_id uuid := gen_random_uuid();
  expired_turn_id uuid := gen_random_uuid();
  fresh_oauth_session uuid := gen_random_uuid();
  code_attempt uuid := gen_random_uuid();
  capture_request uuid := gen_random_uuid();
  view_request uuid := gen_random_uuid();
  media_request uuid := gen_random_uuid();
  waiting_request uuid := gen_random_uuid();
  paused_view_request uuid := gen_random_uuid();
  large_view_request uuid := gen_random_uuid();
  phone_key text;
  path text := owner_id::text || '/' || capture_id::text;
  orphan_path text := owner_id::text || '/' || gen_random_uuid()::text;
  pinned_path text := owner_id::text || '/' || pinned_capture_id::text;
  valid_digest bytea := sha256(convert_to('device-signed fixture','UTF8'));
  test_signature bytea := decode('3006020101020102','hex');
  phone_result jsonb;
  capture_wire jsonb;
  turn_wire jsonb;
  expired_turn jsonb;
  reply jsonb;
  second_page jsonb;
  capture_args jsonb := jsonb_build_object('capture_id',capture_id);
  command_id uuid;
  waiting_command uuid;
  watch_chat jsonb := pg_temp.browser_chat(owner_id,'life.watch');
  drive_chat jsonb := pg_temp.browser_chat(owner_id,'life.browser');
  ungranted_chat jsonb := pg_temp.browser_chat(owner_id);
  other_chat jsonb := pg_temp.browser_chat(other_id,'life.watch');
  view_args jsonb := '{"steps":[{"kind":"say","text":"Look here"},{"kind":"clear_marks"}]}';
  large_view_args jsonb;
  role_name text;
  table_name text;
  worker_secret text;
begin
  insert into public.app_devices(id,user_id,device_key,label,platform) values (phone,owner_id,'cobrowse-fixture-phone','Test Android','android');
  set local role authenticated;
  perform life_test.claim('owner');
  phone_key := public.life_register_device_key(phone,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M')->>'key_id';
  reset role;
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at,state,client_id)
    values (owner_id,live_browser,phone,0,'watch','Attached Watch',clock_timestamp()+interval '12 minutes','active',(watch_chat->>'client')::uuid),
      (owner_id,drive_browser,phone,0,'drive','Attached Drive',clock_timestamp()+interval '12 minutes','active',(drive_chat->>'client')::uuid),
      (owner_id,lookup_browser,phone,0,'lookup','Unattended Lookup',clock_timestamp()+interval '12 minutes','active',(watch_chat->>'client')::uuid);
  insert into lemma_life.browser_attachment_versions values (owner_id,live_browser,1),(owner_id,drive_browser,1);
  insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
    values (owner_id,live_browser,(watch_chat->>'client')::uuid,'life.watch',(watch_chat->>'browser_grant')::uuid,1),
      (owner_id,drive_browser,(drive_chat->>'client')::uuid,'life.browser',(drive_chat->>'browser_grant')::uuid,1);

  perform life_test.ok((select not public and file_size_limit = 1048576 and allowed_mime_types = array['image/jpeg','image/png']
    from storage.buckets where id = 'owner-captures'),'the image bucket is private and bounded');
  insert into storage.objects(bucket_id,name,created_at,metadata)
    values ('owner-captures',path,clock_timestamp(),'{"size":125,"mimetype":"image/jpeg"}'),
      ('owner-captures',pinned_path,clock_timestamp(),'{"size":125,"mimetype":"image/jpeg"}'),
      ('owner-captures',orphan_path,clock_timestamp()-interval '2 hours','{}'),
      ('sources',path,clock_timestamp()-interval '2 hours','{}');
  capture_wire := jsonb_build_object('capture_id',capture_id,'session_id',local_browser,'kind','area','tab_ref','owner-tab',
    'url','https://example.test/handbook','title','Handbook','text','Fixture text','outline','<p>Fixture outline</p>','private',false,
    'created_at',lemma_life.cobrowse_wire_time(clock_timestamp()),'expires_at',lemma_life.cobrowse_wire_time(clock_timestamp()+interval '24 hours'),
    'image',jsonb_build_object('blob',path,'mime','image/jpeg','width',100,'height',100,'bytes',125,'redactions','[]'::jsonb));
  turn_wire := jsonb_build_object('turn_id',turn_id,'sent_at',lemma_life.cobrowse_wire_time(clock_timestamp()),
    'question','How does this work?','capture_ids',array[capture_id],'url','','title','');

  set local role service_role;
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,local_browser,phone)->>'keyId' = phone_key,
    'a current Android key can attest an offline handoff');
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,(watch_chat->>'session')::uuid,local_browser,phone) is null
    and public.life_cobrowse_upload_authority(owner_id,owner_session,lookup_browser,phone) is null,
    'OAuth and unattached Lookup cannot issue phone upload authority');
  perform life_test.ok(not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,
      capture_wire || '{"private":true}'::jsonb,valid_digest)
    and not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,'wrong-key',capture_wire,valid_digest),
    'private or wrong-key uploads do not create captures');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,capture_wire,valid_digest),
    'the verified path stores owner capture metadata and its exact blob key');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,capture_wire,valid_digest)
    and not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,capture_wire,sha256('different'::bytea)),
    'exact signed capture retries are immutable');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,
    jsonb_set(capture_wire || jsonb_build_object('capture_id',pinned_capture_id),'{image,blob}',to_jsonb(pinned_path)),valid_digest),
    'store a second image for the pinned expiry case');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,phone_key,
    (capture_wire - 'image') || jsonb_build_object('capture_id',expired_text_id,'kind','file','url',''),valid_digest),
    'the verified phone can attach a file without a page origin');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'capture',capture_args)->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,drive_chat,'capture',capture_args)->>'code' = 'refused',
    'standing grants and other browser sessions do not release a local capture');

  reply := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,phone_key,turn_wire,valid_digest);
  perform life_test.ok(reply->>'code' ~ '^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$' and reply->>'state' = 'open'
    and public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,phone_key,turn_wire,valid_digest) = reply,
    'the phone gets a single code and exact retry returns the original turn');
  expired_turn := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,phone_key,
    turn_wire || jsonb_build_object('turn_id',expired_turn_id,'capture_ids','[]'::jsonb),valid_digest);
  perform life_test.ok(expired_turn->>'state' = 'open', 'a handoff can contain its question alone');
  perform life_test.ok(public.life_cobrowse_create_turn(owner_id,owner_session,live_browser,phone,phone_key,
    turn_wire || jsonb_build_object('turn_id',gen_random_uuid()),valid_digest) is null,
    'a turn cannot pull another signed session’s captures');
  reset role;

  perform life_test.ok(exists (select 1 from public.browser_handoff_turns t where t.id = turn_id
    and t.code_hash = sha256(convert_to(reply->>'code','UTF8')) and t.expires_at = t.created_at + interval '15 minutes'
    and not (to_jsonb(t)::text like '%"' || (reply->>'code') || '"%')),
    'turn rows retain a digest and the 15-minute deadline without plaintext codes');
  update public.browser_handoff_turns t set created_at = t.created_at - interval '16 minutes',expires_at = t.expires_at - interval '16 minutes'
    where t.id = expired_turn_id;
  insert into auth.sessions(id,user_id,oauth_client_id) values (fresh_oauth_session,owner_id,(watch_chat->>'oauth')::uuid);

  foreach role_name in array array['anon','authenticated'] loop
    execute format('set local role %I',role_name);
    if role_name = 'authenticated' then perform life_test.claim('owner'); end if;
    foreach table_name in array array['life_owner_captures','browser_handoff_turns','life_media_save_rules'] loop
      perform life_test.denies(format('insert into public.%I default values',table_name));
      perform life_test.denies(format('update public.%I set owner_id = null where false',table_name));
      perform life_test.denies(format('delete from public.%I where false',table_name));
      perform life_test.denies(format('truncate table public.%I',table_name));
    end loop;
    perform life_test.denies('select public.life_cobrowse_upload_authority(null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_create_turn(null,null,null,null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_record_capture(null,null,null,null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_read(null,null,null,null,null,null,null)');
    reset role;
  end loop;

  insert into public.life_media_save_rules(owner_id,origin,decision) values (owner_id,'https://example.test','ask-every-time');
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok((select count(id) from public.life_owner_captures) = 3
    and (select count(id) from public.browser_handoff_turns) = 2
    and (select count(origin) from public.life_media_save_rules) = 1,'the owner reads only their capture, turn and media rules');
  perform life_test.denies('select code_hash from public.browser_handoff_turns');
  perform life_test.claim('other');
  perform life_test.ok((select count(id) from public.life_owner_captures) = 0
    and (select count(id) from public.browser_handoff_turns) = 0
    and (select count(origin) from public.life_media_save_rules) = 0,'another owner cannot read any of the three ledgers');
  perform life_test.claim('owner',true);
  perform life_test.ok((select count(id) from public.life_owner_captures) = 0,'the owner OAuth token cannot bypass audited capture reads');
  reset role;

  set local role service_role;
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,other_chat,'turn',jsonb_build_object('code',reply->>'code'))->>'code' = 'denied'
    and pg_temp.cobrowse_read(other_id,other_chat,'turn',jsonb_build_object('code',reply->>'code'))->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,ungranted_chat,'turn',jsonb_build_object('code',reply->>'code'))->>'code' = 'denied'
    and pg_temp.cobrowse_read(other_id,other_chat,'captures','{}')->>'code' = 'denied',
    'a code requires an authenticated owner’s browser grant, and an empty list requires a share context');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'turn',jsonb_build_object('code',expired_turn->>'code'))->>'code' = 'expired',
    'an expired turn cannot be claimed');
  second_page := pg_temp.cobrowse_read(owner_id,watch_chat,'turn',jsonb_build_object('code',reply->>'code'),code_attempt);
  perform life_test.ok(second_page#>>'{value,turn,state}' = 'claimed' and second_page#>'{value,turn,capture_ids}' = to_jsonb(array[capture_id])
    and second_page#>>'{value,untrusted}' = 'true','an authorized claim returns the question and capture IDs marked untrusted');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'turn',jsonb_build_object('code',reply->>'code'))->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,drive_chat,'capture',capture_args)->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,watch_chat || jsonb_build_object('session',fresh_oauth_session),'capture',capture_args)->>'code' = 'refused',
    'replayed codes and other valid grants cannot read the claimed turn');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'capture',capture_args,capture_request)#>>'{value,capture,image,blob}' = path
    and pg_temp.cobrowse_read(owner_id,watch_chat,'capture',capture_args,capture_request)#>>'{value,capture,image,blob}' = path,
    'the claiming token can retrieve and authorize the same audited release after image download');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'capture',jsonb_build_object('capture_id',pinned_capture_id),capture_request)
    ->>'code' = 'refused','an image recheck is bound to one capture ID');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'turn','{"code":"AAA-000"}')->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,watch_chat,'turn','{"code":"AAA-001"}')->>'code' = 'refused',
    'the bounded attempt window counts wrong guesses');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,drive_chat,'turn','{"code":"AAA-002"}')->>'code' = 'budget_exceeded',
    'the owner-wide handoff attempt limit covers multiple valid clients');

  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,phone_key,
    (capture_wire - 'image') || jsonb_build_object('capture_id',live_capture_id,'session_id',live_browser),valid_digest),
    'a capture can be explicitly sent to an active attachment');
  for i in 1..50 loop
    perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,phone_key,
      (capture_wire - 'image') || jsonb_build_object('capture_id',gen_random_uuid(),'session_id',live_browser),valid_digest),
      'many captures can share one signed browser session');
  end loop;
  reply := pg_temp.cobrowse_read(owner_id,watch_chat,'captures','{}');
  second_page := pg_temp.cobrowse_read(owner_id,watch_chat,'captures',jsonb_build_object('since',reply#>>'{value,since}'));
  perform life_test.ok(jsonb_array_length(reply#>'{value,captures}') = 50 and (reply#>>'{value,has_more}')::boolean
    and jsonb_array_length(second_page#>'{value,captures}') = 2 and not (second_page#>>'{value,has_more}')::boolean
    and not (reply#>'{value,captures,0}' ? 'image'), 'capture lists omit images and page without losing or repeating a receipt');

  perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',lookup_browser,view_args)->>'code' = 'denied'
    and pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',local_browser,view_args)->>'code' = 'denied'
    and pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',live_browser,
      jsonb_build_object('steps',(view_args->'steps') || (view_args->'steps') || (view_args->'steps')))->>'code' = 'refused',
    'Lookup, offline handoff, and six steps cannot enqueue a view batch');
  select jsonb_build_object('steps',jsonb_agg(jsonb_build_object('kind','say','text',repeat('🧭',4000))))
    into large_view_args from generate_series(1,5);
  reply := pg_temp.cobrowse_begin(owner_id,watch_chat,large_view_request,'act',live_browser,large_view_args);
  perform life_test.ok(octet_length(large_view_args::text) > 64 * 1024 and reply#>'{command,args}' = large_view_args,
    'five maximum-length Unicode answers fit the view carrier and retain all their wire text');
  perform life_test.ok(pg_temp.cobrowse_release(owner_id,watch_chat,large_view_request)->>'code' = 'needs_phone',
    'the release closes an unclaimed larger view batch');
  reply := pg_temp.cobrowse_begin(owner_id,watch_chat,view_request,'act',live_browser,view_args);
  perform life_test.ok(reply#>>'{command,kind}' = 'act' and reply#>'{command,args}' = view_args,'attached Watch queues view-only steps');
  command_id := (reply#>>'{command,command_id}')::uuid;
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(phone,command_id,1) = reply->'command','the phone claims the exact queued view wire');
  set local role service_role;
  phone_result := '{"kind":"steps","results":[{"step_index":0,"outcome":"refused","code":"secure_field"}]}';
  perform life_test.ok(public.life_record_phone_result(owner_id,owner_session,command_id,phone_key,date_trunc('second',clock_timestamp()),
    'refused',phone_result,2,valid_digest,test_signature),'signed view refusals use the existing phone result store');
  perform set_config('lemma.source','chatgpt',true);
  perform set_config('lemma.tool','server-browser',true);
  perform set_config('lemma.summary','Verified view result',true);
  perform life_test.ok(pg_temp.cobrowse_release(owner_id,watch_chat,view_request)#>'{details,payload}' = phone_result,
    'the secure-field refusal returns only the indexed outcome');
  reset role;

  perform life_test.ok((select count(*) from lemma_life.mcp_call_details d join public.life_grant_uses g using (user_id,request_key)
    where g.user_id = owner_id and ((d.request_key,d.operation,d.outcome) = (code_attempt,'turn','done')
      or (d.request_key,d.operation,d.outcome) = (capture_request,'capture','done'))) = 2,
    'the claim and capture release each commit exactly one grant audit before returning');
  perform life_test.ok(exists (select 1 from lemma_life.cobrowse_view_receipts r
    where (r.user_id,r.request_key,r.position,r.action_class,r.outcome,r.code) = (owner_id,view_request,1,'view','refused','secure_field')
    and r.provenance = '{"source":"chatgpt","tool":"server-browser","summary":"Verified view result"}'::jsonb),
    'the view ledger keeps the classified, redacted refusal and service provenance');
  perform life_test.ok(exists (select 1 from lemma_life.cobrowse_call_steps v where (v.user_id,v.request_key) = (owner_id,large_view_request)
    and v.args is null and cardinality(v.kinds) = 5),'release clears view text while preserving the audit’s step classifications');
  perform life_test.ok(lemma_life.cobrowse_provenance('mcp','browser_read','Read browser') =
    '{"source":"app","tool":"browser_read","summary":"Read browser"}'::jsonb,'another role cannot spoof provenance settings');

  set local role service_role;
  reply := pg_temp.cobrowse_begin(owner_id,drive_chat,paused_view_request,'act',drive_browser,view_args);
  perform life_test.ok(reply#>>'{command,kind}' = 'act','an attached active Drive session still supports Live views');
  command_id := (reply#>>'{command,command_id}')::uuid;
  reset role;
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,protocol_version,kind,args,issued_at,expires_at)
    values (owner_id,phone,0,drive_browser,(drive_chat->>'browser_grant')::uuid,waiting_request::text,1,'act','{}',
      clock_timestamp(),clock_timestamp()+interval '2 minutes') returning id into waiting_command;
  update public.life_device_commands c set status = 'claimed' where (c.user_id,c.id) = (owner_id,waiting_command);
  insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,grant_id,attachment_version,tool,operation)
    values (owner_id,waiting_request,waiting_command,drive_browser,(drive_chat->>'client')::uuid,(drive_chat->>'session')::uuid,
      'life.browser',(drive_chat->>'browser_grant')::uuid,1,'browser_act','act');
  insert into lemma_life.browser_owner_waits(user_id,request_key,claim_until,owner_until,waiting)
    values (owner_id,waiting_request,clock_timestamp(),clock_timestamp()+interval '2 minutes',true);
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(phone,command_id,1) is null,'Drive approval also prevents claiming an earlier queued view');
  set local role service_role;
  perform life_test.ok(pg_temp.cobrowse_begin(owner_id,drive_chat,gen_random_uuid(),'act',drive_browser,view_args)->>'code' = 'waiting_for_owner'
    and pg_temp.cobrowse_release(owner_id,drive_chat,paused_view_request)->>'code' = 'waiting_for_owner',
    'no new view queues or releases while a Drive approval is waiting');

  reply := pg_temp.cobrowse_begin(owner_id,watch_chat,media_request,'media_info',live_browser,'{"tab_ref":"tab-fixture"}');
  command_id := (reply#>>'{command,command_id}')::uuid;
  perform life_test.ok(reply#>>'{command,kind}' = 'media_info' and reply#>>'{command,protocol_version}' = '2'
    and public.life_cobrowse_poll(owner_id,media_request)->>'state' = 'pending','media info uses the separate v2 wire projection');
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(phone,command_id,1) = reply->'command','the enrolled phone claims the media wire kind');
  set local role service_role;
  phone_result := '{"kind":"media_info","media":[]}';
  perform life_test.ok(public.life_phone_result_authority(owner_id,owner_session,command_id)#>'{command}' = reply->'command'
    and public.life_record_phone_result(owner_id,owner_session,command_id,phone_key,date_trunc('second',clock_timestamp()),
      'done',phone_result,2,valid_digest,test_signature), 'media info result matches the verified v2 command');
  perform life_test.ok(pg_temp.cobrowse_release(owner_id,watch_chat,media_request)#>'{value,payload}' = phone_result,
    'media info commits an audit before returning metadata');
  reset role;
  perform life_test.ok(exists (select 1 from lemma_life.mcp_call_details where (user_id,request_key,operation,outcome) =
    (owner_id,media_request,'media_info','done')),'the media call contributes to the browser audit');

  update public.life_grants g set revoked_at = clock_timestamp() where (g.user_id,g.id) = (owner_id,(watch_chat->>'browser_grant')::uuid);
  set local role service_role;
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'capture',capture_args,capture_request)->>'code' = 'denied',
    'revoking the owner grant invalidates the image recheck despite the previous immutable receipt');
  reset role;

  update public.life_owner_captures c set created_at = c.created_at - interval '25 hours',expires_at = c.expires_at - interval '25 hours',
    pinned = c.id = pinned_capture_id where c.id in (capture_id,pinned_capture_id,expired_text_id);
  select k.secret into strict worker_secret from lemma_life.cobrowse_cleanup_secret k;
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_cleanup(repeat('0',64)) is null,'cleanup requires the scheduled worker credential');
  reply := public.life_cobrowse_cleanup(worker_secret);
  perform life_test.ok(reply->'paths' @> to_jsonb(array[path,orphan_path]) and jsonb_array_length(reply->'paths') = 2,
    'cleanup queues the expired unpinned image and an aged failed-upload orphan only');
  reset role;
  perform life_test.ok(not exists (select 1 from public.life_owner_captures c where c.id = expired_text_id)
    and exists (select 1 from public.life_owner_captures c where c.id = capture_id),
    'expired text is purged immediately and image metadata stays until object removal');
  -- Stand-in for a successful Storage API response in the disposable database.
  delete from storage.objects o where o.bucket_id = 'owner-captures' and o.name in (path,orphan_path);
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_cleanup(worker_secret,true) = '{"paths":[]}'::jsonb,'cleanup confirms removed objects');
  reset role;
  perform life_test.ok(not exists (select 1 from public.life_owner_captures c where c.id = capture_id)
    and exists (select 1 from public.life_owner_captures c where c.id = pinned_capture_id and c.pinned)
    and exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('owner-captures',pinned_path))
    and exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('sources',path))
    and (select state from public.browser_handoff_turns where id = expired_turn_id) = 'expired',
    'expired rows disappear, pinned bytes and other buckets stay, and expired turns retain their audit state');
end
$$;

rollback;
