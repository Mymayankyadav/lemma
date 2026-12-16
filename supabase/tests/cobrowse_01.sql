-- Run on the disposable Life database via tests/mcp/sql/cobrowse.mjs.
begin;

do $$
declare
  relation regclass;
  client text;
begin
  foreach relation in array array['lemma_life.cobrowse_owner_questions'::regclass,'lemma_life.cobrowse_question_delivery'::regclass] loop
    perform life_test.ok((select relrowsecurity from pg_class where oid=relation)
      and not exists(select 1 from pg_policy where polrelid=relation),
      relation::text||' has default-deny row security');
    foreach client in array array['anon','authenticated'] loop
      perform life_test.ok(not has_table_privilege(client,relation,'select,insert,update,delete,truncate'),
        client||' cannot read or write '||relation::text);
    end loop;
  end loop;
end
$$;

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

create function pg_temp.cobrowse_attach(p_owner uuid,p_chat jsonb,p_owner_session uuid,p_phone uuid,
  p_device_key text,p_browser uuid,p_code text)
returns void language plpgsql as $$
declare
  request_key uuid := gen_random_uuid();
  deadline bigint := extract(epoch from clock_timestamp()+interval '5 minutes')::bigint;
  oauth uuid := (p_chat->>'oauth')::uuid;
  auth_session uuid := (p_chat->>'session')::uuid;
  command_id uuid;
  result jsonb := jsonb_build_object('kind','attached','session_id',p_browser);
begin
  set local role service_role;
  perform life_test.ok(public.life_register_browser_attach(p_owner,p_phone,p_browser,p_code,'cobrowse-attach',false),
    'the phone registers a fresh code and attachment version');
  command_id := (public.life_browser_begin(p_owner,oauth,auth_session,deadline,request_key,'browser_read','attach',null,
    jsonb_build_object('attach_ref',p_code),20000)#>>'{command,command_id}')::uuid;
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(p_phone,command_id,1)->>'kind' = 'attach','the enrolled phone claims the attach command');
  set local role service_role;
  perform life_test.ok(public.life_record_phone_result(p_owner,p_owner_session,command_id,p_device_key,date_trunc('second',clock_timestamp()),
    'done',result,2,sha256('attach fixture'::bytea),decode('3006020101020102','hex')),'the signed phone result completes the code attach');
  perform life_test.ok(public.life_browser_release(p_owner,oauth,auth_session,deadline,request_key,
    (public.life_browser_poll(p_owner,request_key)#>>'{result,completed_at}')::timestamptz,true)#>>'{value,status}' = 'done',
    'the legacy attach transaction binds the exact calling session and writes its audit');
  reset role;
end
$$;

create function pg_temp.owner_message_next(p_owner uuid,p_chat jsonb,p_session uuid,p_key uuid default gen_random_uuid())
returns jsonb language sql as $$
  select public.life_browser_next(p_owner,(p_chat->>'oauth')::uuid,(p_chat->>'session')::uuid,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,p_key,p_session,25000)
$$;

savepoint owner_message_delivery;
do $$
declare
  owner_id uuid := life_test.id('owner');
  owner_session uuid := (select session_id from life_test.owners where id = owner_id);
  phone uuid := gen_random_uuid();
  phone_key text;
  browser uuid := gen_random_uuid();
  other_browser uuid := gen_random_uuid();
  chat jsonb := pg_temp.browser_chat(owner_id,'life.watch');
  sibling jsonb := chat || jsonb_build_object('session',gen_random_uuid());
  receipt uuid := gen_random_uuid();
  capture uuid := gen_random_uuid();
  expected jsonb;
  reply jsonb;
  say jsonb := '{"steps":[{"kind":"say","text":"I can see your note."}]}';
  cmd uuid;
  role_name text;
  session_state text;
begin
  insert into auth.sessions(id,user_id,oauth_client_id)
    values ((sibling->>'session')::uuid,owner_id,(chat->>'oauth')::uuid);
  insert into public.app_devices(id,user_id,device_key,label,platform)
    values (phone,owner_id,'owner-message-fixture','Test Android','android');
  set local role authenticated;
  perform life_test.claim('owner');
  phone_key := public.life_register_device_key(phone,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M')->>'key_id';
  reset role;
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at,state,client_id)
    values (owner_id,browser,phone,0,'watch','Owner messages',clock_timestamp()+interval '12 minutes','active',(chat->>'client')::uuid),
      (owner_id,other_browser,phone,0,'watch','Other session',clock_timestamp()+interval '12 minutes','active',(chat->>'client')::uuid);
  insert into lemma_life.browser_trusted_clients(user_id,device_key_id,client_id,scope)
    select owner_id,k.id,(chat->>'client')::uuid,'life.watch' from public.life_device_keys k
    where (k.user_id,k.app_device_id) = (owner_id,phone) and k.purpose = 'device';
  perform pg_temp.cobrowse_attach(owner_id,chat,owner_session,phone,phone_key,browser,'MSG-001');

  foreach role_name in array array['authenticated','anon'] loop
    perform life_test.ok(not has_table_privilege(role_name,'lemma_life.browser_owner_message_cursors','INSERT')
      and not has_table_privilege(role_name,'lemma_life.browser_owner_message_cursors','UPDATE')
      and not has_table_privilege(role_name,'lemma_life.browser_owner_message_cursors','DELETE')
      and not has_table_privilege(role_name,'lemma_life.browser_owner_message_cursors','TRUNCATE')
      and not has_table_privilege(role_name,'lemma_life.browser_owner_message_cursors','SELECT')
      and not has_function_privilege(role_name,'public.life_browser_next(uuid,uuid,uuid,bigint,uuid,uuid,integer)','execute'),
      'caller roles cannot reach the cursor or invoke the delivery RPC');
  end loop;

  set local role service_role;
  insert into public.life_browser_events(user_id,session_id,kind,payload) values
    (owner_id,browser,'owner_message',jsonb_build_object('text','First','capture_ids',jsonb_build_array(capture))),
    (owner_id,browser,'page','{"title":"Private page title"}'),
    (owner_id,browser,'owner_message','{"text":"Second","capture_ids":[]}'),
    (owner_id,other_browser,'owner_message','{"text":"Different session","capture_ids":[]}');
  perform life_test.ok(pg_temp.owner_message_next(owner_id,chat,other_browser)->>'code' = 'denied',
    'the chat cannot collect another browser session without its attachment');
  select jsonb_build_object('status','done','session',browser,'untrusted',true,'payload',jsonb_build_object(
    'kind','owner_messages','messages',jsonb_agg(jsonb_build_object('id',e.id,'seq',e.seq,'text',e.payload->'text',
    'capture_ids',e.payload->'capture_ids','created_at',e.created_at) order by e.seq))) into expected
    from public.life_browser_events e where (e.user_id,e.session_id,e.kind) = (owner_id,browser,'owner_message');
  perform life_test.ok(pg_temp.owner_message_next(life_test.id('other'),chat,browser)->>'code' = 'denied',
    'a different owner cannot collect the session messages');
  insert into public.life_browser_events(user_id,session_id,kind) values (owner_id,browser,'started');
  reply := pg_temp.owner_message_next(owner_id,sibling,browser);
  perform life_test.ok(reply#>>'{value,payload,kind}' is distinct from 'owner_messages',
    'a sibling OAuth session of the attached client cannot collect or advance the messages');
  insert into public.life_browser_events(user_id,session_id,kind) values (owner_id,browser,'started');
  perform life_test.ok(pg_temp.owner_message_next(owner_id,chat,browser,receipt)->'value' = expected,
    'next returns both owner messages in sequence before a queued step or started event');
  reset role;
  perform life_test.ok((select count(*) = 1 from lemma_life.mcp_call_details d where (d.user_id,d.request_key,d.session_id,
    d.tool,d.operation,d.outcome) = (owner_id,receipt,browser,'browser_read','next','done')) and not exists
    (select 1 from lemma_life.browser_calls c where (c.user_id,c.request_key) = (owner_id,receipt)),
    'the release commits a session-bound audit and queues no phone work');

  set local role service_role;
  insert into public.life_browser_events(user_id,session_id,kind,payload)
    values (owner_id,browser,'owner_message','{"text":"Third","capture_ids":[]}');
  begin
    perform pg_temp.owner_message_next(owner_id,chat,browser,receipt);
    raise exception 'expected a duplicate audit key';
  exception when unique_violation then null;
  end;
  reply := pg_temp.owner_message_next(owner_id,chat,browser);
  perform life_test.ok(jsonb_array_length(reply#>'{value,payload,messages}') = 1
    and reply#>>'{value,payload,messages,0,text}' = 'Third',
    'an audit collision leaves the new note pending and the two previous notes stay consumed');
  reply := pg_temp.owner_message_next(owner_id,chat,browser);
  perform life_test.ok(reply#>>'{value,events,0,kind}' = 'started' and reply#>>'{value,session,id}' = browser::text,
    'next falls back to the ordinary started event after the final owner message');

  reply := pg_temp.cobrowse_begin(owner_id,chat,gen_random_uuid(),'act',browser,say);
  cmd := (reply#>>'{command,command_id}')::uuid;
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(phone,cmd,1)#>'{args}' = say,
    'the enrolled phone claims a standalone browser_act say reply with its text intact');
  reset role;
  perform pg_temp.cobrowse_attach(owner_id,sibling,owner_session,phone,phone_key,browser,'MSG-002');
  set local role service_role;
  reply := pg_temp.owner_message_next(owner_id,chat,browser);
  perform life_test.ok(reply#>>'{value,payload,kind}' is distinct from 'owner_messages',
    'the former chat cannot collect the replacement attachment');
  reply := pg_temp.owner_message_next(owner_id,sibling,browser);
  perform life_test.ok(jsonb_array_length(reply#>'{value,payload,messages}') = 3
    and reply#>>'{value,payload,messages,0,text}' = 'First' and reply#>>'{value,payload,messages,2,text}' = 'Third',
    'a fresh attachment starts its own message cursor');
  foreach session_state in array array['paused','handed_over'] loop
    insert into public.life_browser_events(user_id,session_id,kind,payload)
      values (owner_id,browser,'owner_message',jsonb_build_object('text','Sent while active','capture_ids','[]'::jsonb));
    update public.life_browser_sessions set state = session_state where (user_id,id) = (owner_id,browser);
    perform life_test.ok(pg_temp.owner_message_next(owner_id,sibling,browser)#>>'{value,payload,messages,0,text}' = 'Sent while active',
      'a queued owner message can be released after a pause or handover');
    perform life_test.ok(pg_temp.owner_message_next(owner_id,sibling,browser)->>'code' = session_state,
      'an empty cursor preserves the original pause or handover state');
    update public.life_browser_sessions set state = 'active' where (user_id,id) = (owner_id,browser);
  end loop;

  insert into public.life_browser_events(user_id,session_id,kind,payload)
    select owner_id,browser,'owner_message',jsonb_build_object('text',n::text,'capture_ids','[]'::jsonb)
    from generate_series(1,21) n order by n;
  reply := pg_temp.owner_message_next(owner_id,sibling,browser);
  perform life_test.ok(jsonb_array_length(reply#>'{value,payload,messages}') = 20 and
    reply#>>'{value,payload,messages,0,text}' = '1' and reply#>>'{value,payload,messages,19,text}' = '20',
    'a bounded page preserves event sequence across a long queue');
  reply := pg_temp.owner_message_next(owner_id,sibling,browser);
  perform life_test.ok(jsonb_array_length(reply#>'{value,payload,messages}') = 1 and reply#>>'{value,payload,messages,0,text}' = '21',
    'the next page retains the first message beyond the batch boundary');
  insert into public.life_browser_events(user_id,session_id,kind,payload)
    values (owner_id,browser,'owner_message','{"text":"Pending","capture_ids":[]}');
  perform life_test.ok(public.life_browser_next(owner_id,(sibling->>'oauth')::uuid,(sibling->>'session')::uuid,
    1,gen_random_uuid(),browser,25000)->>'code' = 'denied','an expired OAuth token cannot collect a pending message');
  reset role;
  update public.life_grants set revoked_at = clock_timestamp() where (user_id,id) = (owner_id,(chat->>'browser_grant')::uuid);
  set local role service_role;
  perform life_test.ok(pg_temp.owner_message_next(owner_id,sibling,browser)->>'code' = 'denied',
    'revoking the binding grant before the read prevents release');
  reset role;
end
$$;
rollback to savepoint owner_message_delivery;

do $$
declare
  owner_id uuid := life_test.id('owner');
  other_id uuid := life_test.id('other');
  owner_session uuid := (select session_id from life_test.owners where id = owner_id);
  phone uuid := gen_random_uuid();
  local_browser uuid := gen_random_uuid();
  live_browser uuid := gen_random_uuid();
  other_watch_browser uuid := gen_random_uuid();
  drive_browser uuid := gen_random_uuid();
  lookup_browser uuid := gen_random_uuid();
  new_local_browser uuid := gen_random_uuid();
  capture_id uuid := gen_random_uuid();
  live_capture_id uuid := gen_random_uuid();
  message_id uuid := gen_random_uuid();
  message_wire jsonb;
  message_seq bigint;
  foreign_capture uuid := gen_random_uuid();
  chatless_browser uuid := gen_random_uuid();
  used_id uuid := gen_random_uuid();
  late_capture_id uuid := gen_random_uuid();
  pinned_capture_id uuid := gen_random_uuid();
  expired_text_id uuid := gen_random_uuid();
  turn_id uuid := gen_random_uuid();
  expired_turn_id uuid := gen_random_uuid();
  fresh_oauth_session uuid := gen_random_uuid();
  fresh_drive_oauth_session uuid := gen_random_uuid();
  code_attempt uuid := gen_random_uuid();
  capture_request uuid := gen_random_uuid();
  view_request uuid := gen_random_uuid();
  media_request uuid := gen_random_uuid();
  waiting_request uuid := gen_random_uuid();
  paused_view_request uuid := gen_random_uuid();
  interrupted_view_request uuid := gen_random_uuid();
  large_view_request uuid := gen_random_uuid();
  phone_key text;
  path text := owner_id::text || '/' || capture_id::text;
  late_path text := owner_id::text || '/' || late_capture_id::text;
  orphan_path text := owner_id::text || '/' || gen_random_uuid()::text;
  pinned_path text := owner_id::text || '/' || pinned_capture_id::text;
  valid_digest bytea := sha256(convert_to('device-signed fixture','UTF8'));
  test_signature bytea := decode('3006020101020102','hex');
  phone_result jsonb;
  capture_wire jsonb;
  late_capture_wire jsonb;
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
  watch_alt_chat jsonb;
  drive_alt_chat jsonb;
  drive_start_request uuid;
  drive_request_args jsonb := '{"op":"request","kind":"drive","task":"Phone-approved Live"}';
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
  watch_alt_chat := watch_chat || jsonb_build_object('session',fresh_oauth_session);
  drive_alt_chat := drive_chat || jsonb_build_object('session',fresh_drive_oauth_session);
  insert into auth.sessions(id,user_id,oauth_client_id) values (fresh_oauth_session,owner_id,(watch_chat->>'oauth')::uuid),
    (fresh_drive_oauth_session,owner_id,(drive_chat->>'oauth')::uuid);
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at,state,client_id)
    values (owner_id,live_browser,phone,0,'watch','Attached Watch',clock_timestamp()+interval '12 minutes','active',(watch_chat->>'client')::uuid),
      (owner_id,drive_browser,phone,0,'drive','Phone-approved Drive',clock_timestamp()+interval '12 minutes','waiting_for_chat',null),
      (owner_id,lookup_browser,phone,0,'lookup','Unattended Lookup',clock_timestamp()+interval '12 minutes','active',(watch_chat->>'client')::uuid);
  insert into lemma_life.browser_trusted_clients(user_id,device_key_id,client_id,scope)
    select owner_id,k.id,(watch_chat->>'client')::uuid,'life.watch' from public.life_device_keys k
    where (k.user_id,k.app_device_id) = (owner_id,phone) and k.purpose = 'device';
  perform pg_temp.cobrowse_attach(owner_id,watch_chat,owner_session,phone,phone_key,live_browser,'WAT-001');
  set local role service_role;
  drive_start_request := (public.life_cobrowse_request_access(owner_id,(drive_chat->>'oauth')::uuid,(drive_chat->>'session')::uuid,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),drive_request_args)#>>'{value,requestId}')::uuid;
  perform life_test.ok((public.life_cobrowse_request_access(owner_id,(drive_alt_chat->>'oauth')::uuid,fresh_drive_oauth_session,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),drive_request_args)#>>'{value,requestId}')::uuid
    = drive_start_request,'a same-client repeat dedupes the request without rebinding its OAuth provenance');
  perform life_test.ok(public.life_phone_decide_access(owner_id,phone,drive_start_request,true,drive_browser),
    'the existing phone approval activates the new OAuth-bound Live session');
  reset role;
  select drive_chat || jsonb_build_object('browser_grant',b.grant_id) into drive_chat
    from lemma_life.browser_bindings b where (b.user_id,b.session_id) = (owner_id,drive_browser);

  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_cobrowse_send_context(local_browser,phone) = '{"generation":0,"attachment_version":null}'::jsonb
    and public.life_cobrowse_send_context(live_browser,phone) = '{"generation":0,"attachment_version":1}'::jsonb,
    'the first-party Android send context exposes an exact optional attachment version');
  perform life_test.claim('other');
  perform life_test.ok(public.life_cobrowse_send_context(live_browser,phone) is null,'another first-party owner cannot read this phone send context');
  perform life_test.claim('owner',true);
  perform life_test.ok(public.life_cobrowse_send_context(live_browser,phone) is null,'OAuth cannot retrieve first-party send context');
  reset role;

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

  capture_wire := capture_wire || '{"tabs":[{"tab_ref":"tab:one","title":"One","origin":"https://example.test","active":true}]}'::jsonb;
  turn_wire := turn_wire || jsonb_build_object('tabs',capture_wire->'tabs');
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,local_browser,phone,0,null)->>'keyId' = phone_key,
    'a current Android key can attest an offline handoff');
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,(watch_chat->>'session')::uuid,local_browser,phone,0,null) is null
    and public.life_cobrowse_upload_authority(owner_id,owner_session,lookup_browser,phone,0,null) is null,
    'OAuth and unattached Lookup cannot issue phone upload authority');
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,local_browser,phone,0,1) is null
    and public.life_cobrowse_upload_authority(owner_id,owner_session,live_browser,phone,0,null) is null,
    'the phone must sign the exact current attached or standalone scope');
  perform life_test.ok(not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
      capture_wire || '{"private":true}'::jsonb,valid_digest)
    and not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,'wrong-key',capture_wire,valid_digest),
    'private or wrong-key uploads do not create captures');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,capture_wire,valid_digest),
    'the verified path stores owner capture metadata and its exact blob key');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,capture_wire,valid_digest)
    and not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,capture_wire,sha256('different'::bytea)),
    'exact signed capture retries are immutable');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
    jsonb_set(capture_wire || jsonb_build_object('capture_id',pinned_capture_id),'{image,blob}',to_jsonb(pinned_path)),valid_digest),
    'store a second image for the pinned expiry case');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
    (capture_wire - 'image') || jsonb_build_object('capture_id',expired_text_id,'kind','file','url',''),valid_digest),
    'the verified phone can attach a file without a page origin');
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_chat,'capture',capture_args)->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,drive_chat,'capture',capture_args)->>'code' = 'refused',
    'standing grants and other browser sessions do not release a local capture');

  reply := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,turn_wire,valid_digest);
  perform life_test.ok(reply->>'code' ~ '^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$' and reply->>'state' = 'open'
    and public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,turn_wire,valid_digest) = reply,
    'the phone gets a single code and exact retry returns the original turn');
  perform life_test.ok(reply->'tabs' = turn_wire->'tabs','handoff returns the signed tab list');
  perform life_test.ok(public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,
    turn_wire || jsonb_build_object('turn_id',gen_random_uuid(),'tabs','null'::jsonb),valid_digest) is null,
    'invalid handoff tabs are rejected');
  -- Boundary and omission on the signed upload RPCs, not just the owner-message path.
  declare
    max_tabs jsonb := (select jsonb_agg(jsonb_build_object('tab_ref','tab:'||n,'title','Tab '||n,
      'origin','https://example.test','active',n=1) order by n) from generate_series(1,20) n);
    too_many jsonb;
    bad_tabs jsonb;
    tab_capture uuid := gen_random_uuid();
    plain_capture uuid := gen_random_uuid();
    tab_turn uuid := gen_random_uuid();
    plain_turn uuid := gen_random_uuid();
    invalid_id uuid;
    wire jsonb;
    base_capture jsonb := capture_wire - array['image','tabs'];
    base_turn jsonb := (turn_wire - 'tabs') || '{"capture_ids":[]}';
  begin
    too_many := max_tabs || '[{"tab_ref":"tab:21","title":"Twenty-one","origin":"https://example.test","active":false}]';
    foreach bad_tabs in array array[too_many,'null'::jsonb,
      '[{"tab_ref":"a","title":"A","origin":"https://example.test/page","active":true}]'::jsonb,
      '[{"tab_ref":"a","title":"A","origin":"https://example.test","active":true},{"tab_ref":"a","title":"B","origin":"https://example.test","active":false}]'::jsonb,
      '[{"tab_ref":"a","title":"A","origin":"https://example.test","active":true},{"tab_ref":"b","title":"B","origin":"https://example.test","active":true}]'::jsonb] loop
      invalid_id := gen_random_uuid();
      perform life_test.ok(not public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
        base_capture || jsonb_build_object('capture_id',invalid_id,'tabs',bad_tabs),valid_digest),
        'capture rejects invalid or unbounded tabs');
      perform life_test.ok(public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,
        base_turn || jsonb_build_object('turn_id',invalid_id,'tabs',bad_tabs),valid_digest) is null,
        'handoff rejects invalid or unbounded tabs');
      reset role;
      perform life_test.ok(not exists(select 1 from public.life_owner_captures where id=invalid_id)
        and not exists(select 1 from public.browser_handoff_turns where id=invalid_id),
        'rejected tab uploads create neither a capture nor a turn');
      set local role service_role;
    end loop;
    perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
      base_capture || jsonb_build_object('capture_id',tab_capture,'tabs',max_tabs),valid_digest),
      'capture accepts exactly twenty tabs');
    perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,local_browser,phone,0,null,phone_key,
      base_capture || jsonb_build_object('capture_id',plain_capture),valid_digest),
      'capture accepts an upload without tabs');
    wire := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,
      base_turn || jsonb_build_object('turn_id',tab_turn,'tabs',max_tabs),valid_digest);
    perform life_test.ok(wire->'tabs' = max_tabs,'handoff accepts and returns exactly twenty ordered tabs');
    wire := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,
      base_turn || jsonb_build_object('turn_id',plain_turn),valid_digest);
    perform life_test.ok(wire->>'state' = 'open' and not wire ? 'tabs','handoff omits tabs when none was uploaded');
    reset role;
    perform life_test.ok((select c.tabs = max_tabs and lemma_life.cobrowse_capture_wire(c,false)->'tabs'=max_tabs
      from public.life_owner_captures c where c.id=tab_capture),'capture wire retains all twenty tabs in order');
    perform life_test.ok((select c.tabs is null and not lemma_life.cobrowse_capture_wire(c,false) ? 'tabs'
      from public.life_owner_captures c where c.id=plain_capture),'capture wire omits absent tabs');
    perform life_test.ok((select t.tabs is null from public.browser_handoff_turns t where t.id=plain_turn),
      'absent handoff tabs remain SQL null');
    -- Keep the enclosing handoff fixture's capture/turn counts unchanged.
    delete from public.browser_handoff_turns where id in (tab_turn,plain_turn);
    delete from public.life_owner_captures where id in (tab_capture,plain_capture);
    set local role service_role;
  end;
  expired_turn := public.life_cobrowse_create_turn(owner_id,owner_session,local_browser,phone,0,null,phone_key,
    turn_wire || jsonb_build_object('turn_id',expired_turn_id,'capture_ids','[]'::jsonb),valid_digest);
  perform life_test.ok(expired_turn->>'state' = 'open', 'a handoff can contain its question alone');
  perform life_test.ok(public.life_cobrowse_create_turn(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    turn_wire || jsonb_build_object('turn_id',gen_random_uuid()),valid_digest) is null,
    'a turn cannot pull another signed session’s captures');
  reset role;

  perform life_test.ok((select c.tabs from public.life_owner_captures c where c.id = capture_id) = capture_wire->'tabs'
    and (select t.tabs from public.browser_handoff_turns t where t.id = turn_id) = turn_wire->'tabs',
    'signed capture and handoff metadata retain the ordered list');
  perform life_test.ok(exists (select 1 from public.browser_handoff_turns t where t.id = turn_id
    and t.code_hash = sha256(convert_to(reply->>'code','UTF8')) and t.expires_at = t.created_at + interval '15 minutes'
    and not (to_jsonb(t)::text like '%"' || (reply->>'code') || '"%')),
    'turn rows retain a digest and the 15-minute deadline without plaintext codes');
  update public.browser_handoff_turns t set created_at = t.created_at - interval '16 minutes',expires_at = t.expires_at - interval '16 minutes'
    where t.id = expired_turn_id;

  foreach role_name in array array['anon','authenticated'] loop
    execute format('set local role %I',role_name);
    if role_name = 'authenticated' then perform life_test.claim('owner'); end if;
    foreach table_name in array array['life_owner_captures','browser_handoff_turns','life_media_save_rules'] loop
      perform life_test.denies(format('insert into public.%I default values',table_name));
      perform life_test.denies(format('update public.%I set owner_id = null where false',table_name));
      perform life_test.denies(format('delete from public.%I where false',table_name));
      perform life_test.denies(format('truncate table public.%I',table_name));
    end loop;
    perform life_test.denies('select public.life_cobrowse_upload_authority(null,null,null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_record_owner_message(null,null,null,null,null,null,null,null,null,null)');
    perform life_test.denies('insert into public.life_browser_events default values');
    perform life_test.denies('insert into lemma_life.cobrowse_owner_message_receipts default values');
    perform life_test.denies('update lemma_life.cobrowse_owner_message_receipts set user_id = null where false');
    perform life_test.denies('delete from lemma_life.cobrowse_owner_message_receipts where false');
    perform life_test.denies('truncate table lemma_life.cobrowse_owner_message_receipts');
    perform life_test.denies('select public.life_cobrowse_create_turn(null,null,null,null,null,null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_record_capture(null,null,null,null,null,null,null,null,null)');
    perform life_test.denies('select public.life_cobrowse_request_access(null,null,null,null,null,null)');
    if role_name = 'anon' then perform life_test.denies('select public.life_cobrowse_send_context(null,null)'); end if;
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

  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    (capture_wire - 'image') || jsonb_build_object('capture_id',live_capture_id,'session_id',live_browser),valid_digest),
    'a capture can be explicitly sent to an active attachment');

  -- An active session can have a designated client without a completed chat attachment.
  reset role;
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at,state,client_id)
    values (owner_id,chatless_browser,phone,0,'watch','No attachment',clock_timestamp()+interval '12 minutes','active',(watch_chat->>'client')::uuid);
  insert into public.life_browser_events(user_id,session_id,id,kind) values (owner_id,live_browser,used_id,'page');
  -- Give the other owner a committed capture under the very same session UUID.
  insert into lemma_life.cobrowse_upload_sessions(owner_id,session_id,device_id,device_key_id,generation)
    values (other_id,live_browser,gen_random_uuid(),gen_random_uuid(),0);
  insert into public.life_owner_captures(id,owner_id,session_id,kind,url,title,meta,created_at,expires_at,upload_sha256)
    select foreign_capture,other_id,session_id,kind,url,title,meta,created_at,expires_at,upload_sha256
    from public.life_owner_captures where id = live_capture_id;

  set local role service_role;
  message_wire := jsonb_build_object('text',repeat('📐',2000),'capture_ids',array[live_capture_id]);
  perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    message_id,message_wire,valid_digest),'the attached phone writes an owner message with a committed capture');
  select s.last_event_seq into message_seq from public.life_browser_sessions s where (s.user_id,s.id) = (owner_id,live_browser);
  perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    message_id,message_wire,valid_digest) and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,
    phone,0,1,phone_key,message_id,message_wire,sha256('other signed bytes'::bytea)),'exact signed retry succeeds, ID collision refuses');
  perform life_test.ok((select count(*) = 1 from public.life_browser_events e where
    (e.user_id,e.session_id,e.id,e.seq,e.kind,e.payload) = (owner_id,live_browser,message_id,message_seq,'owner_message',message_wire))
    and (select s.last_event_seq from public.life_browser_sessions s where (s.user_id,s.id) = (owner_id,live_browser)) = message_seq,
    'replay preserves exactly one event, its closed payload and the session sequence');

  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_set(message_wire,'{capture_ids}',to_jsonb(array[foreign_capture])),valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_set(message_wire,'{capture_ids}',to_jsonb(array[capture_id])),valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_set(message_wire,'{capture_ids}',to_jsonb(array[gen_random_uuid()])),valid_digest),
    'foreign-owner, other-session and uncommitted capture references cannot be used');
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    used_id,message_wire,valid_digest) and not public.life_cobrowse_record_owner_message(owner_id,owner_session,chatless_browser,
    phone,0,1,phone_key,gen_random_uuid(),message_wire,valid_digest),'a non-message ID collision and an active but unbound session both refuse');
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,local_browser,phone,0,null,phone_key,
    gen_random_uuid(),'{"text":"offline","capture_ids":[]}',valid_digest)
    and not public.life_cobrowse_record_owner_message(other_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),message_wire,valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,gen_random_uuid(),0,1,phone_key,
    gen_random_uuid(),message_wire,valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,1,1,phone_key,
    gen_random_uuid(),message_wire,valid_digest),
    'an unattached session, another owner or phone, and a different generation cannot send');
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_build_object('text',repeat('📐',2001),'capture_ids','[]'::jsonb),valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_build_object('text',repeat(chr(1),1600),'capture_ids','[]'::jsonb),valid_digest)
    and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),jsonb_build_object('text','many','capture_ids',array_fill(live_capture_id,array[5])),valid_digest),
    'the database enforces code-point, serialized payload byte and reference count limits');

  -- Exercise the normal event retention boundary without advancing the whole database clock.
  reset role;
  update public.life_browser_events e set created_at = clock_timestamp() - interval '25 hours'
    where (e.user_id,e.session_id,e.id) = (owner_id,live_browser,message_id);
  perform lemma_life.purge_browser_history();
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    message_id,message_wire,valid_digest) and not exists (select 1 from public.life_browser_events e
    where (e.user_id,e.session_id,e.id) = (owner_id,live_browser,message_id)) and
    (select s.last_event_seq from public.life_browser_sessions s where (s.user_id,s.id) = (owner_id,live_browser)) = message_seq,
    'an exact retry after event retention succeeds without recreating the pruned message');

  -- OS-F11 Part M: Claude's one question, the owner's answer_to and the thread's tabs, additively.
  declare
    q1 uuid := gen_random_uuid();
    q2 uuid := gen_random_uuid();
    q3 uuid := gen_random_uuid();
    q4 uuid := gen_random_uuid();
    question_request uuid := gen_random_uuid();
    question_step jsonb;
    answer_receipt uuid := gen_random_uuid();
    answer_payload jsonb;
    opened jsonb;
    answered uuid := gen_random_uuid();
    tab_list jsonb := '[{"tab_ref":"tab:lecture","title":"Lecture seven","origin":"https://courses.example.test","active":true},{"tab_ref":"tab:notes","title":"Notes","origin":"https://notes.example.test:8443","active":false}]';
    delivered jsonb;
    role_name text;
  begin
    perform life_test.ok(not has_function_privilege('authenticated','public.life_cobrowse_open_question(uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,jsonb,boolean,integer,text)','execute')
      and not has_function_privilege('anon','public.life_cobrowse_open_question(uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,jsonb,boolean,integer,text)','execute'),
      'only the connector gateway can open a question');
    foreach role_name in array array['authenticated','anon','service_role'] loop
      perform life_test.ok(not has_table_privilege(role_name,'lemma_life.cobrowse_owner_questions','SELECT')
        and not has_table_privilege(role_name,'lemma_life.cobrowse_owner_questions','INSERT')
        and not has_table_privilege(role_name,'lemma_life.cobrowse_owner_questions','UPDATE')
        and not has_table_privilege(role_name,'lemma_life.cobrowse_owner_questions','DELETE'),
        'no caller role reaches the question registry directly');
    end loop;
    opened := public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,(watch_chat->>'session')::uuid,
      extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,q1,'Which example should we use?',
      '[{"id":"first","label":"First example"},{"id":"proof","label":"The proof"}]',true,600,'tab:lecture');
    perform life_test.ok(opened#>>'{value,state}' = 'pending' and opened#>>'{value,question_id}' = q1::text,
      'the attached chat opens one question with its identity, attachment and deadline');
    perform life_test.ok(public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,(watch_chat->>'session')::uuid,
      extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,q2,'A second question?',
      '[]',true,60)->>'code' = 'refused','a second question waits while one is pending');
    perform life_test.ok(public.life_cobrowse_open_question(owner_id,(other_chat->>'oauth')::uuid,(other_chat->>'session')::uuid,
      extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,gen_random_uuid(),'Can I?',
      '[]',true,60)->>'code' = 'denied' and public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,
      (watch_chat->>'session')::uuid,extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),
      chatless_browser,gen_random_uuid(),'Can I?','[]',true,60)->>'code' = 'denied',
      'a chat without the attachment, and an unattached session, cannot ask');
    begin
      perform public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,(watch_chat->>'session')::uuid,
        extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,gen_random_uuid(),'Too many?',
        '[{"id":"a","label":"A"},{"id":"b","label":"B"},{"id":"c","label":"C"},{"id":"d","label":"D"}]',false,60);
      raise exception 'four choices were accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,(watch_chat->>'session')::uuid,
        extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,gen_random_uuid(),'Too long?',
        '[]',true,1801);
      raise exception 'a 31 minute question was accepted';
    exception when sqlstate '22023' then null;
    end;

    -- The owner's reply: a choice label or, because it allows, text; only for this attachment's pending question.
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','First example','capture_ids','[]'::jsonb,'answer_to',gen_random_uuid()),valid_digest),
      'an answer to an unknown question is refused');
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','First example','capture_ids','[]'::jsonb,'answer_to',upper(q1::text)),valid_digest)
      and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','First example','capture_ids','[]'::jsonb,'answer_to',1),valid_digest),
      'answer_to must be a canonical lowercase UUID string');
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','x','capture_ids','[]'::jsonb,'tabs',jsonb_build_array(
        '{"tab_ref":"a","title":"A","origin":"https://a.example.test","active":true}'::jsonb,
        '{"tab_ref":"b","title":"B","origin":"https://b.example.test","active":true}'::jsonb)),valid_digest)
      and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','x','capture_ids','[]'::jsonb,'tabs',jsonb_build_array(
        '{"tab_ref":"a","title":"A","origin":"http://a.example.test","active":false}'::jsonb)),valid_digest)
      and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','x','capture_ids','[]'::jsonb,'tabs',jsonb_build_array(
        '{"tab_ref":"a","title":"A","origin":"https://a.example.test/page?private=1","active":false}'::jsonb)),valid_digest)
      and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','x','capture_ids','[]'::jsonb,'tabs',
        (select jsonb_agg(jsonb_build_object('tab_ref','t'||n,'title','T','origin','https://a.example.test','active',false))
          from generate_series(1,21) n)),valid_digest)
      and not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','x','capture_ids','[]'::jsonb,'tabs',jsonb_build_array(
        '{"tab_ref":"a","title":"A","origin":"https://a.example.test","active":false,"private":true}'::jsonb)),valid_digest),
      'tabs must be unique, at most 20, one active, HTTPS origins only, with no page URL or private flag');
    perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      answered,jsonb_build_object('text','I need a tab list','capture_ids','[]'::jsonb,'tabs',tab_list),valid_digest),
      'an ordinary owner message can carry the thread tab list');
    perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','The proof','capture_ids','[]'::jsonb,'answer_to',q1,'tabs',tab_list),valid_digest),
      'a choice label answers the pending question');
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','The proof','capture_ids','[]'::jsonb,'answer_to',q1),valid_digest),
      'a second answer to the same question is refused');
    reset role;
    perform life_test.ok((select q.state = 'answered' and q.answer_event_id is not null from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.id) = (owner_id,live_browser,q1)),'the answer is recorded against the question');
    set local role service_role;
    delivered := pg_temp.owner_message_next(owner_id,watch_chat,live_browser);
    perform life_test.ok(exists (select 1 from jsonb_array_elements(delivered#>'{value,payload,messages}') m
        where m->>'answer_to' = q1::text and m->>'text' = 'The proof' and m->'tabs' = tab_list)
      and exists (select 1 from jsonb_array_elements(delivered#>'{value,payload,messages}') m
        where m->>'text' = 'I need a tab list' and not m ? 'answer_to' and m->'tabs' = tab_list),
      'the next read delivers answer_to and the ordered tab list to the attached chat');

    -- A question only offers its choices unless it allows text.
    perform life_test.ok(public.life_cobrowse_open_question(owner_id,(watch_chat->>'oauth')::uuid,(watch_chat->>'session')::uuid,
      extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),live_browser,q2,'Keep going?',
      '[{"id":"yes","label":"Yes"},{"id":"no","label":"No"}]',false,60)#>>'{value,state}' = 'pending','a new question can follow an answered one');
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','Maybe','capture_ids','[]'::jsonb,'answer_to',q2),valid_digest),
      'free text is refused when the question has choices only');

    -- An ignored or expired question comes back once as "no answer" and cannot be answered late.
    reset role;
    update lemma_life.cobrowse_owner_questions q set created_at = clock_timestamp() - interval '2 minutes',
      expires_at = clock_timestamp() - interval '1 second' where (q.user_id,q.session_id,q.id) = (owner_id,live_browser,q2);
    set local role service_role;
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_build_object('text','Yes','capture_ids','[]'::jsonb,'answer_to',q2),valid_digest),
      'a late answer to an expired question is refused');
    question_step := jsonb_build_object('steps',jsonb_build_array(jsonb_build_object('kind','ask_owner','id',q3,'question','Again?',
        'choices','[{"id":"ok","label":"OK"}]'::jsonb,'allow_text',false,'expires_in',30)));
    perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',live_browser,
      question_step)->>'code'='refused','the next question waits for the audited no-answer delivery');
    reset role;
    perform life_test.ok(not exists(select 1 from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.id)=(owner_id,live_browser,q3)),
      'a deferred question has no delivery or duplicate receipt');
    set local role service_role;
    delivered := pg_temp.owner_message_next(owner_id,watch_chat,live_browser);
    perform life_test.ok(delivered#>>'{value,payload,kind}' = 'owner_question' and delivered#>>'{value,payload,answer_to}' = q2::text
      and delivered#>>'{value,payload,answer}' = 'no answer' and delivered#>>'{value,status}' = 'done',
      'an expired question is reported to the audited next call as no answer');
    reset role;
    perform life_test.ok((select q.state = 'no_answer' from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.id) = (owner_id,live_browser,q2))
      and (select count(*) from public.life_browser_events e where (e.user_id,e.session_id) = (owner_id,live_browser)
        and e.kind = 'owner_message' and e.payload->>'answer_to' = q2::text) = 0,
      'no answer is a receipt, never a fabricated owner message');
    set local role service_role;
    perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,question_request,'act',live_browser,
      question_step)#>>'{value,state}' = 'pending',
      'the chat can deliver a question after no answer without changing step CHECKs');
    perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',live_browser,
      question_step)->>'code' = 'refused','a repeated question step cannot deliver twice');
    reset role;
    perform life_test.ok(exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.kind) =
      (owner_id,live_browser,'waiting_for_owner') and e.payload->>'id' = q3::text and e.payload->>'kind' = 'ask_owner')
      and exists (select 1 from lemma_life.cobrowse_question_delivery d where (d.user_id,d.session_id,d.step_ref) =
      (owner_id,live_browser,q3) and d.answered_at is null),'the phone event and sidecar carry the exact question');
    set local role authenticated;
    perform life_test.claim('owner');
    perform life_test.ok((select count(*) from public.life_browser_events e where (e.user_id,e.session_id,e.kind)=
      (owner_id,live_browser,'waiting_for_owner') and e.payload->>'id'=q3::text)=1,
      'the enrolled owner phone feed contains exactly one delivery of the question');
    set local role service_role;
    answer_payload := jsonb_build_object('text','OK','capture_ids','[]'::jsonb,'answer_to',q3);
    perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      answer_receipt,answer_payload,valid_digest),'signed answer settles the delivered question');
    perform life_test.ok(public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      answer_receipt,answer_payload,valid_digest),'exact signed answer replay is idempotent');
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),answer_payload,valid_digest),'a second answer to the delivered question is refused');
    reset role;
    perform life_test.ok(exists (select 1 from lemma_life.cobrowse_question_delivery d where (d.user_id,d.session_id,d.step_ref) =
      (owner_id,live_browser,q3) and d.answered_at is not null),'delivery tracks the signed answer');
    perform life_test.ok((select count(*) from public.life_browser_events e where (e.user_id,e.session_id,e.kind)=
      (owner_id,live_browser,'owner_message') and e.payload->>'answer_to'=q3::text)=1,
      'one and only one answer event is recorded with answer_to');
    set local role service_role;
    delivered := pg_temp.owner_message_next(owner_id,watch_chat,live_browser);
    perform life_test.ok((select count(*) from jsonb_array_elements(delivered#>'{value,payload,messages}') m
      where m->>'answer_to'=q3::text and m->>'text'='OK')=1,'the attached chat receives the answer once');
    perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'act',live_browser,
      jsonb_set(question_step,'{steps,0,id}',to_jsonb(q4)))#>>'{value,state}'='pending',
      'a fresh delivered question can follow the first answer');
    reset role;
    update lemma_life.cobrowse_owner_questions q set created_at=clock_timestamp()-interval '2 minutes',
      expires_at=clock_timestamp()-interval '1 second' where (q.user_id,q.session_id,q.id)=(owner_id,live_browser,q4);
    set local role service_role;
    perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      gen_random_uuid(),jsonb_set(answer_payload,'{answer_to}',to_jsonb(q4)),valid_digest),
      'the signed path refuses a late answer to a delivered question');
    delivered := pg_temp.owner_message_next(owner_id,watch_chat,live_browser);
    perform life_test.ok(delivered#>>'{value,payload,answer_to}'=q4::text
      and delivered#>>'{value,payload,answer}'='no answer','expired delivered question returns no answer');
    reset role;
    perform life_test.ok(not exists(select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.kind)=
      (owner_id,live_browser,'owner_message') and e.payload->>'answer_to'=q4::text)
      and exists(select 1 from lemma_life.cobrowse_question_delivery d where (d.user_id,d.session_id,d.step_ref)=
      (owner_id,live_browser,q4) and d.answered_at is null),'late answer leaves delivery unanswered and records no owner message');
    set local role service_role;
  end;
  for i in 1..50 loop
    perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      (capture_wire - 'image') || jsonb_build_object('capture_id',gen_random_uuid(),'session_id',live_browser),valid_digest),
      'many captures can share one signed browser session');
  end loop;
  perform life_test.ok(pg_temp.cobrowse_read(owner_id,watch_alt_chat,'capture',jsonb_build_object('capture_id',live_capture_id))->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,watch_alt_chat,'captures','{}')->>'code' = 'denied'
    and pg_temp.cobrowse_begin(owner_id,watch_alt_chat,gen_random_uuid(),'act',live_browser,view_args)->>'code' = 'denied'
    and pg_temp.cobrowse_begin(owner_id,drive_alt_chat,gen_random_uuid(),'act',drive_browser,view_args)->>'code' = 'denied',
    'another OAuth session of the same client cannot read or act through a code attach or phone-approved Live start');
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

  set local role service_role;
  reply := pg_temp.cobrowse_begin(owner_id,watch_chat,interrupted_view_request,'act',live_browser,view_args);
  command_id := (reply#>>'{command,command_id}')::uuid;
  set local role authenticated;
  perform life_test.claim('owner');
  perform life_test.ok(public.life_phone_command(phone,command_id,1) = reply->'command','Watch claims the view before owner interruption');
  reset role;
  update public.life_browser_sessions s set state = 'paused',pause_reason = 'owner_touch' where (s.user_id,s.id) = (owner_id,live_browser);
  set local role service_role;
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    gen_random_uuid(),message_wire,valid_digest),'a paused browser cannot accept a message even with the correct version');
  phone_result := '{"kind":"steps","results":[{"step_index":0,"outcome":"applied"},{"step_index":1,"outcome":"paused"}]}';
  perform life_test.ok(public.life_record_phone_result(owner_id,owner_session,command_id,phone_key,date_trunc('second',clock_timestamp()),
    'paused',phone_result,2,valid_digest,test_signature),'a claimed phone can commit the applied prefix after the owner pauses');
  perform life_test.ok(public.life_cobrowse_poll(owner_id,interrupted_view_request)#>'{result,payload}' = phone_result,
    'poll retains the verified view result during the pause');
  reply := pg_temp.cobrowse_release(owner_id,watch_chat,interrupted_view_request);
  perform life_test.ok(reply->>'code' = 'paused' and reply#>'{details,payload}' = phone_result,
    'release preserves the actual paused result with its applied prefix');
  reset role;
  perform life_test.ok((select array_agg(r.outcome order by r.position) from lemma_life.cobrowse_view_receipts r
    where (r.user_id,r.request_key) = (owner_id,interrupted_view_request)) = array['applied','paused'],
    'the audit records the applied prefix and the paused step');
  update public.life_browser_sessions s set state = 'active',pause_reason = null where (s.user_id,s.id) = (owner_id,live_browser);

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

  perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_alt_chat,gen_random_uuid(),'media_info',null,'{}')->>'code' = 'denied'
    and pg_temp.cobrowse_begin(owner_id,watch_alt_chat,gen_random_uuid(),'media_info',live_browser,'{}')->>'code' = 'denied',
    'neither omitted nor explicit media session leaks a different OAuth attachment');
  reply := pg_temp.cobrowse_begin(owner_id,watch_chat,media_request,'media_info',null,'{"tab_ref":"tab-fixture"}');
  command_id := (reply#>>'{command,command_id}')::uuid;
  perform life_test.ok(reply#>>'{command,kind}' = 'media_info' and reply#>>'{command,protocol_version}' = '2'
    and (reply#>>'{command,session_id}')::uuid = live_browser and public.life_cobrowse_poll(owner_id,media_request)->>'state' = 'pending',
    'media info without a session resolves the caller’s one unambiguous eligible attachment');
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

  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at,state,client_id)
    values (owner_id,other_watch_browser,phone,0,'watch','Second attached Watch',clock_timestamp()+interval '12 minutes',
      'active',(watch_chat->>'client')::uuid);
  perform pg_temp.cobrowse_attach(owner_id,watch_chat,owner_session,phone,phone_key,other_watch_browser,'WAT-002');
  set local role service_role;
  perform life_test.ok(pg_temp.cobrowse_begin(owner_id,watch_chat,gen_random_uuid(),'media_info',null,'{}')->>'code' = 'refused',
    'media info without a session refuses two eligible attachments');
  late_capture_wire := jsonb_set(capture_wire || jsonb_build_object('capture_id',late_capture_id,'session_id',live_browser),
    '{image,blob}',to_jsonb(late_path));
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,live_browser,phone,0,1)->>'keyId' = phone_key,
    'the original Send scope was valid before its private image transfer');
  reset role;
  insert into storage.objects(bucket_id,name,created_at,metadata)
    values ('owner-captures',late_path,clock_timestamp(),'{"size":125,"mimetype":"image/jpeg"}');
  perform pg_temp.cobrowse_attach(owner_id,watch_alt_chat,owner_session,phone,phone_key,live_browser,'WAT-003');
  perform pg_temp.cobrowse_attach(owner_id,drive_alt_chat,owner_session,phone,phone_key,drive_browser,'DRV-001');
  set local role service_role;
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,1,phone_key,
    message_id,message_wire,valid_digest),'a replay after replacement cannot inherit a different attachment');
  perform life_test.ok(not public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,0,1,phone_key,late_capture_wire,valid_digest)
    and public.life_cobrowse_create_turn(owner_id,owner_session,live_browser,phone,0,1,phone_key,
      turn_wire || jsonb_build_object('turn_id',gen_random_uuid(),'capture_ids','[]'::jsonb),valid_digest) is null,
    'reattachment during transfer rejects the originally signed capture and turn');
  perform life_test.ok(pg_temp.cobrowse_begin(owner_id,drive_chat,gen_random_uuid(),'act',drive_browser,view_args)->>'code' = 'denied',
    'an OAuth session which obtained a phone-approved Live start loses that attachment after a different session redeems its new code');
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,live_browser,phone,0,2,phone_key,
    late_capture_wire,sha256('new attachment send'::bytea))
    and pg_temp.cobrowse_read(owner_id,watch_alt_chat,'capture',jsonb_build_object('capture_id',late_capture_id))#>>'{value,capture,image,blob}' = late_path
    and pg_temp.cobrowse_read(owner_id,watch_chat,'capture',jsonb_build_object('capture_id',late_capture_id))->>'code' = 'refused',
    'a fresh signed Send uses the replacement attachment and that exact OAuth session only');
  reset role;
  perform life_test.ok((select c.attachment_version from public.life_owner_captures c where c.id = late_capture_id) = 2,
    'the capture row stores the attachment version that the phone signed');

  update public.life_grants g set revoked_at = clock_timestamp() where (g.user_id,g.id) = (owner_id,(watch_chat->>'browser_grant')::uuid);
  set local role service_role;
  perform life_test.ok(not public.life_cobrowse_record_owner_message(owner_id,owner_session,live_browser,phone,0,2,phone_key,
    gen_random_uuid(),message_wire,valid_digest),'a revoked chat grant cannot receive a new owner message through an old binding');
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

  insert into storage.objects(bucket_id,name,created_at,metadata)
    select 'owner-captures',owner_id::text || '/' || gen_random_uuid()::text,clock_timestamp()-interval '2 hours','{}'
    from generate_series(1,101);
  set local role service_role;
  reply := public.life_cobrowse_cleanup(worker_secret);
  perform life_test.ok(jsonb_array_length(reply->'paths') = 100,'the cleanup worker can take a bounded first batch');
  reset role;
  delete from storage.objects o where o.bucket_id = 'owner-captures' and o.name in (select jsonb_array_elements_text(reply->'paths'));
  set local role service_role;
  reply := public.life_cobrowse_cleanup(worker_secret);
  perform life_test.ok(jsonb_array_length(reply->'paths') = 1,'the same hourly invocation can drain beyond the first batch');
  reset role;
  delete from storage.objects o where o.bucket_id = 'owner-captures' and o.name in (select jsonb_array_elements_text(reply->'paths'));
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_cleanup(worker_secret) = '{"paths":[]}'::jsonb,'draining terminates when every eligible object is gone');

  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,new_local_browser,phone,0,null)->>'keyId' = phone_key,
    'a local session can prepare its first Send before Stop');
  set local role authenticated;
  perform life_test.claim('owner');
  perform public.life_stop_all();
  reset role;
  update public.life_policy p set enabled = true where p.user_id = owner_id;
  late_capture_wire := (capture_wire - 'image') || jsonb_build_object('capture_id',gen_random_uuid(),'session_id',new_local_browser);
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,new_local_browser,phone,0,null) is null
    and not public.life_cobrowse_record_capture(owner_id,owner_session,new_local_browser,phone,0,null,phone_key,late_capture_wire,valid_digest)
    and public.life_cobrowse_create_turn(owner_id,owner_session,new_local_browser,phone,0,null,phone_key,
      turn_wire || jsonb_build_object('turn_id',gen_random_uuid(),'capture_ids','[]'::jsonb),valid_digest) is null,
    'Stop and re-enable invalidates even the first previously signed local capture or turn');
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,new_local_browser,phone,1,null)->>'keyId' = phone_key
    and public.life_cobrowse_record_capture(owner_id,owner_session,new_local_browser,phone,1,null,phone_key,
      late_capture_wire,sha256('new generation send'::bytea)), 'a freshly signed local Send can use the new Stop generation');
  reset role;
end
$$;

do $$
<<device_removal>>
declare
  owner_id uuid := life_test.id('other');
  owner_session uuid := (select session_id from life_test.owners where id = owner_id);
  phone uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  pinned_id uuid := gen_random_uuid();
  recent_id uuid := gen_random_uuid();
  open_turn_id uuid := gen_random_uuid();
  claimed_turn_id uuid := gen_random_uuid();
  image_path text := owner_id::text || '/' || pinned_id::text;
  chat jsonb := pg_temp.browser_chat(owner_id,'life.watch');
  digest bytea := sha256('device retention fixture'::bytea);
  phone_key text;
  capture jsonb;
  turn jsonb;
  open_code text;
  claimed_code text;
begin
  insert into public.app_devices(id,user_id,device_key,label,platform) values (phone,owner_id,'retention-test-phone','Test Android','android');
  set local role authenticated;
  perform life_test.claim('other');
  phone_key := public.life_register_device_key(phone,'device','p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M')->>'key_id';
  reset role;
  insert into storage.objects(bucket_id,name,created_at,metadata)
    values ('owner-captures',image_path,clock_timestamp(),'{"size":125,"mimetype":"image/jpeg"}');
  capture := jsonb_build_object('capture_id',pinned_id,'session_id',browser,'kind','area','tab_ref','retention-tab',
    'url','https://example.test','title','Retention check','private',false,'created_at',lemma_life.cobrowse_wire_time(clock_timestamp()),
    'expires_at',lemma_life.cobrowse_wire_time(clock_timestamp()+interval '24 hours'),
    'image',jsonb_build_object('blob',image_path,'mime','image/jpeg','width',100,'height',100,'bytes',125,'redactions','[]'::jsonb));
  turn := jsonb_build_object('turn_id',claimed_turn_id,'question','Keep this for audit','capture_ids',array[pinned_id,recent_id],
    'url','','title','','sent_at',lemma_life.cobrowse_wire_time(clock_timestamp()));

  set local role service_role;
  perform life_test.ok(public.life_cobrowse_record_capture(owner_id,owner_session,browser,phone,0,null,phone_key,capture,digest)
    and public.life_cobrowse_record_capture(owner_id,owner_session,browser,phone,0,null,phone_key,
      (capture - 'image') || jsonb_build_object('capture_id',recent_id),digest),'the enrolled phone initially records both captures');
  claimed_code := public.life_cobrowse_create_turn(owner_id,owner_session,browser,phone,0,null,phone_key,turn,digest)->>'code';
  open_code := public.life_cobrowse_create_turn(owner_id,owner_session,browser,phone,0,null,phone_key,
    turn || jsonb_build_object('turn_id',open_turn_id),digest)->>'code';
  perform life_test.ok(open_code is not null
    and pg_temp.cobrowse_read(owner_id,chat,'turn',jsonb_build_object('code',claimed_code))#>>'{value,turn,state}' = 'claimed'
    and pg_temp.cobrowse_read(owner_id,chat,'capture',jsonb_build_object('capture_id',recent_id))#>>'{value,capture,capture_id}' = recent_id::text,
    'an active key authorizes the hand-off claim and its capture read');
  reset role;
  update public.life_owner_captures c set pinned = true,created_at = c.created_at - interval '25 hours',
    expires_at = c.expires_at - interval '25 hours' where c.id = pinned_id;
  update storage.objects o set created_at = clock_timestamp()-interval '25 hours'
    where (o.bucket_id,o.name) = ('owner-captures',image_path);

  set local role authenticated;
  perform life_test.claim('other');
  perform public.life_revoke_device_keys(phone);
  reset role;
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,browser,phone,0,null) is null
    and pg_temp.cobrowse_read(owner_id,chat,'capture',jsonb_build_object('capture_id',recent_id))->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,chat,'turn',jsonb_build_object('code',open_code))->>'code' = 'refused',
    'a revoked key stops uploads, capture reads and new hand-off claims');
  reset role;
  delete from public.app_devices d where (d.user_id,d.id) = (owner_id,phone);
  perform life_test.ok(not exists (select 1 from public.life_device_keys k where (k.user_id,k.app_device_id) = (owner_id,phone))
    and exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('owner-captures',image_path)),
    'device removal retires its keys and leaves existing captured bytes in Storage');

  set local role authenticated;
  perform life_test.claim('other');
  perform life_test.ok((select count(*) from public.life_owner_captures c where c.id in (pinned_id,recent_id)) = 2
    and exists (select 1 from public.browser_handoff_turns t where (t.id,t.state) = (open_turn_id,'open'))
    and exists (select 1 from public.browser_handoff_turns t where (t.id,t.state) = (claimed_turn_id,'claimed')),
    'the owner retains pinned and unexpired captures and both turn records after removing the phone');
  reset role;
  set local role service_role;
  perform life_test.ok(public.life_cobrowse_upload_authority(owner_id,owner_session,browser,phone,0,null) is null
    and pg_temp.cobrowse_read(owner_id,chat,'capture',jsonb_build_object('capture_id',recent_id))->>'code' = 'refused'
    and pg_temp.cobrowse_read(owner_id,chat,'turn',jsonb_build_object('code',open_code))->>'code' = 'refused',
    'removing a device does not turn its retained capture and turn records into a connector grant');
  reset role;
  perform lemma_life.purge_cobrowse_rows(clock_timestamp()+interval '25 hours');
  perform life_test.ok(exists (select 1 from public.life_owner_captures c where c.id = pinned_id)
    and not exists (select 1 from public.life_owner_captures c where c.id = recent_id)
    and (select t.state from public.browser_handoff_turns t where t.id = open_turn_id) = 'expired',
    'normal capture and hand-off retention continues after device removal');

  -- The disposable auth.sessions fixture does not cascade when a user is deleted.
  delete from auth.sessions s where s.user_id = owner_id;
  delete from auth.users u where u.id = owner_id;
  perform life_test.ok(not exists (select 1 from public.life_owner_captures c where c.owner_id = device_removal.owner_id)
    and not exists (select 1 from public.browser_handoff_turns t where t.owner_id = device_removal.owner_id)
    and not exists (select 1 from lemma_life.cobrowse_upload_sessions s where s.owner_id = device_removal.owner_id),
    'deleting the owning account still cascades the historical upload session and retained rows');
end
$$;

rollback;
