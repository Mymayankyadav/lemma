begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_catalog;
select plan(75);
select gen_random_uuid() owner_id,gen_random_uuid() main_client,gen_random_uuid() workspace_client,
 gen_random_uuid() reviewer_client \gset
insert into auth.users(id) values(:'owner_id');
insert into auth.oauth_clients(id) values(:'main_client'),(:'workspace_client'),(:'reviewer_client');
insert into public.life_policy(user_id,enabled) values(:'owner_id',true);
insert into public.settings(user_id,flags) values(:'owner_id','{"driveTasks":true}') on conflict(user_id) do update set flags=excluded.flags;
insert into public.life_clients(user_id,oauth_client_id,label,status) values
 (:'owner_id',:'main_client','Main','active'),(:'owner_id',:'workspace_client','Manager','active'),
 (:'owner_id',:'reviewer_client','Reviewer','active');
select public.drive_task_create(:'owner_id','Filing','File checks','Public',now()+interval '2 days') task_ref \gset
select id task_id from lemma_life.drive_tasks where ref=:'task_ref' \gset
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) values
 (:'task_id',:'main_client','main','Main','active',now()),(:'task_id',:'workspace_client','workspace','Manager','active',now()),
 (:'task_id',:'reviewer_client','reviewer','Reviewer','active',now());
update lemma_life.drive_task_participants set output_kind='derived',output_generation=0 where task_id=:'task_id' and role='main';
select public.drive_file_offer(:'owner_id',:'task_ref',:'main_client','notes',repeat('a',64),4,'text/plain','derived');
select v.ref version_ref,v.staging_path,v.object_path,f.ref file_ref from lemma_life.drive_task_file_versions v
 join lemma_life.drive_task_files f on f.id=v.file_id where v.task_id=:'task_id' \gset
select ref main_ref from lemma_life.drive_task_participants where task_id=:'task_id' and role='main' \gset
select ref manager_ref from lemma_life.drive_task_participants where task_id=:'task_id' and role='workspace' \gset
select is(public.drive_chat_perform(:'owner_id',:'main_client',:'task_ref',0,1,:'main_ref','main',
 'drive_file_upload_target',jsonb_build_object('p_version',:'version_ref'))->>'path',:'staging_path',
 'only the offering participant can release the current upload path');
select throws_ok(format($q$select public.drive_chat_perform(%L,%L,%L,0,1,%L,'workspace','drive_file_upload_target',
 jsonb_build_object('p_version',%L,'p_client',%L))$q$,:'owner_id',:'workspace_client',:'task_ref',:'manager_ref',:'version_ref',:'main_client'),
 '42501','Unavailable upload','a manager cannot release another participant’s upload');
select public.drive_task_create(:'owner_id','Other','Other task','Public',now()+interval '2 days') other_task \gset
insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined)
 select id,:'main_client','main','Main','active',now() from lemma_life.drive_tasks where ref=:'other_task' returning ref other_ref \gset
select throws_ok(format($q$select public.drive_chat_perform(%L,%L,%L,0,1,%L,'main','drive_file_upload_target',
 jsonb_build_object('p_version',%L,'p_task',%L))$q$,:'owner_id',:'main_client',:'other_task',:'other_ref',:'version_ref',:'task_ref'),
 '42501','Unavailable upload','the same client in another task cannot override its task inside arguments');
select is(public.drive_chat_perform(:'owner_id',:'workspace_client',:'task_ref',0,1,:'manager_ref','workspace',
 'drive_file_admission_candidate',jsonb_build_object('p_version',:'version_ref'))->>'sha256',repeat('a',64),
 'the manager rechecks the same admission candidate');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,null,null,null,null),null::jsonb,
 'unstaged offer stays hidden');
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'staging_path','{"size":4,"mimetype":"text/plain"}');
select is(public.drive_chat_perform(:'owner_id',:'workspace_client',:'task_ref',0,1,:'manager_ref','workspace',
 'drive_chat_file_check','{}')->>'ref',:'version_ref','successive checks bind the assigned workspace manager');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,null,null,null,null)->>'stage','admission',
 'verified Workspace Manager receives admission');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,:'version_ref',1,repeat('b',64),'accept'),null::jsonb,
 'digest binds exact offer');
select is(public.drive_chat_file_check(:'owner_id',:'workspace_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'accept')->>'decision',
 'accept','manager can request service admission');
select is((select admitted from lemma_life.drive_task_file_versions where ref=:'version_ref'),null::timestamptz,
 'the decision cannot write a version');
insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',:'object_path','{"size":4,"mimetype":"text/plain"}');
select ok(public.drive_file_admit(:'owner_id',:'task_ref',:'workspace_client',:'version_ref',repeat('a',64),4),'service admits verified bytes');
select is(public.drive_chat_perform(:'owner_id',:'workspace_client',:'task_ref',0,1,:'manager_ref','workspace',
 'drive_file_admit',jsonb_build_object('p_version',:'version_ref','p_hash',repeat('a',64),'p_size',4)),'true'::jsonb,
 'the final admission call rechecks the manager and remains idempotent');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,null,null,null,null),null::jsonb,
 'no item without a file read grant');
insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation)
 select task_id,id,'file',:'file_ref','read',now()+interval '1 minute',0 from lemma_life.drive_task_participants
 where task_id=:'task_id' and role='reviewer';
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,null,null,null,null)->>'stage','review',
 'reviewer receives only the granted admitted file');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'reject')->>'decision',
 'reject','independent reviewer check');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',0,1,:'version_ref',1,repeat('a',64),'accept'),null::jsonb,
 'a different second decision cannot overwrite a check');
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner_id',gen_random_uuid()::text,'Phone','android')
 returning id dev \gset
-- Under a version-specific read grant, neither the next check nor a
-- supplied digest may reveal a second version of the same file.
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 select :'owner_id',id,'Device','device',decode('0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex'),
 '4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a' from public.app_devices where id=:'dev' returning id dkey \gset
insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at)
 select :'owner_id',:'dev',:'dkey',0,'drive',id,'File review','active',now()+interval '10 min'
 from public.life_clients where oauth_client_id=:'main_client' returning id browser \gset
insert into auth.sessions(id,user_id) values(gen_random_uuid(),:'owner_id') returning id sid \gset
insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision) values
 (:'owner_id',:'dev','p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',1) returning id enrollment \gset
select public.drive_report_capabilities(:'owner_id',:'sid',:'dev',:'dkey',gen_random_uuid(),clock_timestamp(),
 array['drive_task_v1','tab_profiles_v1']);
select jsonb_build_object('task',:'task_ref','domain','lemma.drive-device.v1','device_id',:'dev',
 'key_id',public.drive_device_authority(:'owner_id',:'sid',:'dev',null)->>'keyId',
 'expires_at',clock_timestamp()+interval '2 minutes') device_statement \gset
select is(public.drive_phone_action(:'owner_id',:'sid',:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','session_start','args',jsonb_build_object('generation',0,
 'browser_session_ref',:'browser')))->>'generation','1','the phone starts the signed task seat');
insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation,file_version)
 select task_id,id,'file',:'file_ref','read',now()+interval '1 minute',1,1 from lemma_life.drive_task_participants
 where task_id=:'task_id' and role='reviewer';
insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,
 staging_path,object_path,staged,admitted,admitted_by,expires)
 select task_id,file_id,2,repeat('b',64),size,mime,purpose,offered_by,1,staging_path||'2',object_path||'2',
 clock_timestamp(),clock_timestamp(),admitted_by,expires from lemma_life.drive_task_file_versions where ref=:'version_ref'
 returning ref second_ref \gset
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',1,1,null,null,null,null)->>'ref',
 :'version_ref','only version one is offered to the reviewer');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',1,1,:'second_ref',2,repeat('b',64),'accept'),
 null::jsonb,'version one does not authorize a version two digest');
select public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',1,1,:'version_ref',1,repeat('a',64),'accept');
select is(public.drive_chat_file_check(:'owner_id',:'reviewer_client',:'task_ref',1,1,null,null,null,null),
 null::jsonb,'version two never surfaces after the first check');
-- A real Owner upload grant can stage a proposal from a fresh page
-- observation. Only the enrolled device sees it for exact classification.
select '{"profile":"private","site":"https://apply.example.org","tab_version":1,"frame":"top",
 "field":"page","recipient":"https://apply.example.org"}'::jsonb page \gset
select is(public.drive_phone_action(:'owner_id',:'sid',:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','tab','args',jsonb_build_object('generation',1,'tab_ref','t1','snapshot',:'page'::jsonb))),
 'true'::jsonb,'the signed page supplies metadata only');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript'),
 null::jsonb,'no proposal without an upload scope');
select jsonb_build_object('domain','drive-participant-v1','action','grant_scope','statement_id',gen_random_uuid(),
 'expires_at',clock_timestamp()+interval '2 minutes','task',t.ref,'generation',t.generation,'device_id',:'dev',
 'key_id',public.drive_device_authority(:'owner_id',:'sid',:'dev',:'enrollment')->>'keyId',
 'enrollment_id',:'enrollment','ref',p.ref,'revision',p.epoch,'digest',lemma_life.drive_participant_digest(t,p),
 'scope',jsonb_build_object('resource','file','resource_ref',:'file_ref','file_version',2,'access','upload'))
 as approval from lemma_life.drive_tasks t join lemma_life.drive_task_participants p on t.id=p.task_id
 where t.id=:'task_id' and p.role='main' \gset
select is(public.drive_owner_apply(:'owner_id',:'sid',:'approval')->>'accepted','true',
 'a signed owner grant names file version two');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript'),
 null::jsonb,'an upload grant cannot substitute for the exact live site grant');
select :'approval'::jsonb||jsonb_build_object('statement_id',gen_random_uuid(),
 'scope',jsonb_build_object('resource','site','resource_ref',:'browser',
 'site','https://apply.example.org','access','read_page')) site_scope \gset
select is(public.drive_owner_apply(:'owner_id',:'sid',:'site_scope')->>'accepted','true',
 'the owner independently authorizes the active top-level site');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'version_ref','t1','transcript'),
 null::jsonb,'a newer grant never covers an older version');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1',''),
 null::jsonb,'the proposed input must be named');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript')->>'frame',
 'top','a proposed file input defaults to the top frame');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript',
 'http://child.example.org'),null::jsonb,'non-HTTPS frames never reach the proposal');
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript',
 'https://child.example.org/path'),null::jsonb,'paths are not origins');
select public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript',
 'https://child.example.org') binding \gset
select is(public.drive_chat_perform(:'owner_id',:'main_client',:'task_ref',1,1,:'main_ref','main',
 'drive_chat_use_binding',jsonb_build_object('p_version',:'second_ref','p_tab','t1','p_field','transcript',
 'p_frame','https://child.example.org')),:'binding'::jsonb,'the locked actor receives the exact inert use candidate');
select is(:'binding'::jsonb,:'page'::jsonb||jsonb_build_object('frame','https://child.example.org','field','transcript','recipient','pending','tab_ref','t1','generation',1,
 'file_ref',:'file_ref','file_version',2),'the current signed page anchors the proposed file input');
select clock_timestamp()+interval '2 minutes' proposal_expiry \gset
-- A second capable device must not authorize work for this active seat.
insert into public.app_devices(user_id,device_key,label,platform) values(:'owner_id',gen_random_uuid()::text,'Sibling','android')
 returning id sibling \gset
insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
 select :'owner_id',:'sibling','Sibling','device',point,lemma_life.compressed_p256_key_id(point)
 from (select decode('0372018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c','hex') point) k
 returning id skey \gset
select ok(public.drive_report_capabilities(:'owner_id',:'sid',:'sibling',:'skey',gen_random_uuid(),clock_timestamp(),
 array['drive_task_v1']),'another owner phone supports Drive');
create temp table live_phone as select :'owner_id'::uuid owner_id,:'sid'::uuid sid,:'dev'::uuid dev,:'dkey'::uuid dkey;
create function pg_temp.withdraw() returns boolean language sql as $$
 select public.drive_report_capabilities(owner_id,sid,dev,dkey,gen_random_uuid(),clock_timestamp(),array['tab_profiles_v1'])
 from live_phone
$$;
select is(public.drive_chat_context(:'owner_id',:'main_client',:'task_ref',1,1,null)->>'phone','true',
 'the chat sees the originally supported linked device');
savepoint before_use;
select ok(pg_temp.withdraw(),'the linked device withdraws before a proposal');
select throws_ok(format($q$select public.drive_chat_perform(%L,%L,%L,1,1,%L,'main','drive_task_request',
 jsonb_build_object('p_binding',%L::jsonb,'p_expires',%L))$q$,:'owner_id',:'main_client',:'task_ref',:'main_ref',:'binding',:'proposal_expiry'),
 'LD065','Phone update required','a compatible sibling cannot receive the proposal for this seat');
select ok(not exists(select from lemma_life.drive_requests_all where task_id=:'task_id'),
 'no pending classification or approval was created');
rollback to before_use;
select public.drive_task_request(:'owner_id',:'task_ref',:'main_client',:'binding','send','screen_lock',
 :'proposal_expiry') proposal \gset
select is(:'proposal'::jsonb-array['ref','revision','digest'],'{}'::jsonb,'only a receipt is exposed to the connector');
select public.drive_phone_action(:'owner_id',:'sid',:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','status','args','{}'::jsonb)) phone_status \gset
select is(:'phone_status'::jsonb->'requests','[]'::jsonb,'the unclassified proposal cannot be approved');
select is(:'phone_status'::jsonb#>'{pending_classifications,0}',:'proposal'::jsonb||jsonb_build_object(
 'effect','send','binding',:'binding'::jsonb||jsonb_build_object('recipient',:'proposal'::jsonb->>'ref'),
 'expires_at',:'proposal_expiry'::timestamptz,'file','notes','mime','text/plain','size',4,'sha256',repeat('b',64)),'the phone classifies this exact proposal and file');
select ok(not (public.drive_chat_context(:'owner_id',:'main_client',:'task_ref',1,1,null)?'pending_classifications'),
 'signed classification work never appears in the chat context');
select ok(not lemma_life.drive_request_live(t,r),'the placeholder cannot authorize execution')
 from lemma_life.drive_tasks t join lemma_life.drive_requests_all r on t.id=r.task_id
 where t.id=:'task_id' and r.ref=:'proposal'::jsonb->>'ref';
select :'page'::jsonb||jsonb_build_object('frame','https://child.example.org','field','transcript',
 'recipient',:'proposal'::jsonb->>'ref','policy_facts','[]'::jsonb,'policy_request',:'proposal'::jsonb) classified \gset
select throws_ok(format('select public.drive_task_tab(%L,%L,1,%L,%L)',:'owner_id',:'task_ref','t1',
 :'classified'::jsonb||'{"frame":"top"}'::jsonb),'42501',null,'a top frame cannot classify a child frame proposal');
select is(public.drive_phone_action(:'owner_id',:'sid',:'device_statement'::jsonb||jsonb_build_object(
 'statement_id',gen_random_uuid(),'action','tab','args',jsonb_build_object('generation',1,'tab_ref','t1',
 'snapshot',:'classified'::jsonb))),'true'::jsonb,'classification binds the frame, field, request revision and digest');
select ok(lemma_life.drive_request_live(t,r) and r.state='waiting','classified does not mean approved')
 from lemma_life.drive_tasks t join lemma_life.drive_requests_all r on t.id=r.task_id
 where t.id=:'task_id' and r.ref=:'proposal'::jsonb->>'ref';
-- Classify, appoint an independent assessor and lose the terminal reply.
-- Only a fresh, authenticated assessment retry can recover that receipt.
savepoint assessment;
select gen_random_uuid() assessor,gen_random_uuid() chat_session,gen_random_uuid() lookup_key,
 extract(epoch from now())::bigint+300 expiry \gset
insert into auth.oauth_clients(id) values(:'assessor');
insert into auth.sessions(id,user_id,oauth_client_id) values(:'chat_session',:'owner_id',:'assessor');
insert into public.life_clients(user_id,oauth_client_id,label,status) values(:'owner_id',:'assessor','Security','active');
savepoint before_nomination;
select ok(pg_temp.withdraw(),'the linked device withdraws before Security nomination');
select throws_ok(format($q$select public.drive_chat_perform(%L,%L,%L,1,1,%L,'main','drive_security_nominate',
 jsonb_build_object('p_request',%L::jsonb))$q$,:'owner_id',:'main_client',:'task_ref',:'main_ref',
 :'proposal'::jsonb||'{"kind":"request_security","trigger":"owner_request"}'),
 'LD065','Phone update required','Security nomination requires current phone support');
select ok(not exists(select from lemma_life.drive_security_nominations where task_id=:'task_id'),
 'withdrawal created no Security invitation');
rollback to before_nomination;
select public.drive_security_nominate(:'owner_id',:'task_ref',:'main_client',
 :'proposal'::jsonb||'{"kind":"request_security","trigger":"owner_request"}') nomination \gset
select public.drive_security_join(:'owner_id',:'task_ref',:'assessor',:'nomination'::jsonb->>'invitation');
select public.drive_security_status(:'owner_id',:'task_ref',:'dev') reservation \gset
select public.drive_security_apply(:'owner_id',:'sid',(:'approval'::jsonb-'scope')||jsonb_build_object(
 'domain','security-appointment-v1','action','confirm','statement_id',gen_random_uuid(),
 'ref',:'reservation'::jsonb->>'ref','revision',:'reservation'::jsonb->'revision','digest',:'reservation'::jsonb->>'digest')) assignment \gset
select public.drive_security_apply(:'owner_id',:'sid',(:'approval'::jsonb-'scope')||jsonb_build_object(
 'domain','security-case-release-v1','action','release','statement_id',gen_random_uuid(),
 'ref',:'assignment'::jsonb#>>'{case,ref}','revision',1,'digest',:'assignment'::jsonb#>>'{case,digest}'));
select jsonb_build_object('kind','assess','ref',:'assignment'::jsonb#>>'{case,ref}',
 'revision',1,'assessment','need_fact','fact','scope') clarification \gset
savepoint before_fact;
select ok(pg_temp.withdraw(),'the linked phone withdraws before a clarification');
select throws_ok(format($q$select public.drive_chat_perform(%L,%L,%L,1,1,%L,'security','drive_security_review',
 jsonb_build_object('p_answer',%L::jsonb))$q$,:'owner_id',:'assessor',:'task_ref',:'reservation'::jsonb->>'candidate',:'clarification'),
 'LD065','Phone update required','a new clarification cannot target an unsupported phone');
select ok(not exists(select from lemma_life.drive_security_claims where task_id=:'task_id')
 and not exists(select from lemma_life.drive_security_cases where task_id=:'task_id' and state='clarification'),
 'no assessment consumed and no new question after withdrawal');
rollback to before_fact;
select public.drive_chat_perform(:'owner_id',:'assessor',:'task_ref',1,1,:'reservation'::jsonb->>'candidate',
 'security','drive_security_review',jsonb_build_object('p_answer',:'clarification'::jsonb)) prior_fact \gset
select ok(:'prior_fact'::jsonb?'receipt_ref','current support permits a new clarification');
select ok(pg_temp.withdraw(),'a later report withdraws after the clarification');
select is(public.drive_chat_perform(:'owner_id',:'assessor',:'task_ref',1,1,:'reservation'::jsonb->>'candidate',
 'security','drive_security_review',jsonb_build_object('p_answer',:'clarification'::jsonb)),:'prior_fact'::jsonb,
 'recovery of the identical existing receipt creates no new request');
rollback to before_fact;
select jsonb_build_object('kind','assess','ref',:'assignment'::jsonb#>>'{case,ref}',
 'revision',1,'assessment','no_objection') answer \gset
select public.drive_chat_perform(:'owner_id',:'assessor',:'task_ref',1,1,:'reservation'::jsonb->>'candidate',
 'security','drive_security_review',jsonb_build_object('p_answer',:'answer'::jsonb)) original \gset
select ok(public.drive_task_member(:'owner_id',:'task_ref',:'assessor') is null,'the assessment closed this participant');
select ok(not has_function_privilege('authenticated',
 'public.drive_chat_assessment_receipt(uuid,uuid,uuid,bigint,uuid,text,integer,jsonb)','EXECUTE'),
 'receipt lookup is restricted to the service');
create temp table lookup as select :'owner_id'::uuid owner_id,:'assessor'::uuid assessor,:'chat_session'::uuid chat_session,
 :'expiry'::bigint expiry,:'lookup_key'::uuid lookup_key,:'task_ref' task_ref,1 generation,:'answer'::jsonb answer;
create function pg_temp.lookup_receipt() returns jsonb language sql as $$
 select public.drive_chat_assessment_receipt(owner_id,assessor,chat_session,expiry,lookup_key,task_ref,generation,answer) from lookup
$$;
select is(pg_temp.lookup_receipt(),null::jsonb,'an unadmitted request cannot recover an assessment');
select is(public.drive_chat_admit(:'owner_id',:'assessor',:'chat_session',:'expiry',:'lookup_key','drive_review','assess',true),
 'allowed','a fresh verified assessment call is admitted');
select is(pg_temp.lookup_receipt(),:'original'::jsonb,'same answer returns the exact original receipt');
select is(:'original'::jsonb-'receipt_ref','{}'::jsonb,'the receipt contains no case or authority');
savepoint recheck;
update lookup set answer=answer||'{"assessment":"concern"}';
select is(pg_temp.lookup_receipt(),'{"conflict":true}'::jsonb,'a changed answer is a conflict');
rollback to recheck;
update lookup set generation=0;
select is(pg_temp.lookup_receipt(),null::jsonb,'a stale caller generation cannot recover a receipt');
rollback to recheck;
update lookup set chat_session=gen_random_uuid();
select is(pg_temp.lookup_receipt(),null::jsonb,'a different unverified chat session cannot recover a receipt');
rollback to recheck;
update public.settings set flags='{"driveTasks":false}' where user_id=:'owner_id';
select is(pg_temp.lookup_receipt(),null::jsonb,'the feature switch still applies');
rollback to recheck;
update public.life_clients set status='disabled' where oauth_client_id=:'assessor';
select is(pg_temp.lookup_receipt(),null::jsonb,'the client must remain verified after admission');
rollback to recheck;
update lemma_life.drive_task_participants set state='revoked' where ref=:'reservation'::jsonb->>'candidate';
select is(pg_temp.lookup_receipt(),null::jsonb,'a revoked participant cannot recover a receipt');
rollback to recheck;
select public.drive_task_stop(:'owner_id',:'task_ref','Stop');
select throws_ok('select pg_temp.lookup_receipt()','42501',null,'Stop after admission blocks receipt recovery');
rollback to recheck;
select ok(public.drive_task_member(:'owner_id',:'task_ref',:'assessor') is null
 and (select count(*) from lemma_life.drive_security_claims where task_id=:'task_id')=1
 and not exists(select 1 from lemma_life.drive_task_transient where task_id=:'task_id' and category='case'),
 'recovery never reopens the case, revives a role or adds a claim');
select public.drive_chat_finish(:'owner_id',:'assessor',:'lookup_key','done');
select is(pg_temp.lookup_receipt(),null::jsonb,'another lookup needs a new admitted call');
rollback to assessment;
-- Proposing another input on the same document must neither navigate
-- nor transfer the first target's signed classification to the second.
select public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','certificate',
 'https://docs.example.org') next_binding \gset
select is(:'next_binding'::jsonb,:'binding'::jsonb||'{"frame":"https://docs.example.org","field":"certificate"}',
 'a second child frame and named field can be proposed on the same live tab');
select public.drive_task_request(:'owner_id',:'task_ref',:'main_client',:'next_binding','send','screen_lock',
 :'proposal_expiry') next_proposal \gset
select ok(:'next_proposal'::jsonb->>'ref'<>:'proposal'::jsonb->>'ref' and
 :'next_proposal'::jsonb->>'digest'<>:'proposal'::jsonb->>'digest','the second operation receives its own identity');
select ok(r.state='classifying' and not lemma_life.drive_request_live(t,r)
 and r.binding->>'recipient'=r.ref,'the previous field classification gives the next proposal no authority')
 from lemma_life.drive_tasks t join lemma_life.drive_requests_all r on t.id=r.task_id
 where t.id=:'task_id' and r.ref=:'next_proposal'::jsonb->>'ref';
select public.drive_chat_perform(:'owner_id',:'main_client',:'task_ref',1,1,:'main_ref','main',
 'drive_task_request',jsonb_build_object('p_binding',:'binding'::jsonb,'p_expires',:'proposal_expiry')) chat_receipt \gset
select ok(exists(select 1 from lemma_life.drive_requests_all r
 where r.ref=:'chat_receipt'::jsonb->>'ref' and r.digest=:'chat_receipt'::jsonb->>'digest' and r.task_id=:'task_id'
 and r.actor=:'main_ref' and r.binding->>'generation'='1' and r.state='classifying'),
 'the chat request receipt stays bound to the actor and exact generation without reusing classification');
update lemma_life.drive_task_grants set revoked=clock_timestamp()
 where task_id=:'task_id' and resource='site' and generation=1;
select ok(not lemma_life.drive_request_live(t,r),'site withdrawal blocks the previously classified file use')
 from lemma_life.drive_tasks t join lemma_life.drive_requests_all r on t.id=r.task_id
 where t.id=:'task_id' and r.ref=:'proposal'::jsonb->>'ref';
select is(public.drive_chat_use_binding(:'owner_id',:'main_client',:'task_ref',1,1,:'second_ref','t1','transcript',
 'https://child.example.org'),null::jsonb,'a withdrawn site cannot anchor another file proposal');
select * from finish();
rollback;
