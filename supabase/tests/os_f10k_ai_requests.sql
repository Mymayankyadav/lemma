-- Runs only in the N303 disposable full-schema PostgreSQL fixture (PGlite), after os_f10k_ai_intake.sql.
-- OS-F11 Part K: the AI request sidecar, propose(), auto-approval and every write-time exclusion,
-- decide(), undo, leases bound to one OAuth connection, row-level security and the revoke.
begin;
create table if not exists auth.sessions(id uuid primary key,user_id uuid references auth.users(id),
  oauth_client_id uuid,not_after timestamptz);
do $test$
declare
  u uuid:=gen_random_uuid();
  v uuid:=gen_random_uuid();
  sess uuid:=gen_random_uuid();
  oauth_a uuid:=gen_random_uuid();
  oauth_b uuid:=gen_random_uuid();
  source uuid:=gen_random_uuid();
  mail uuid:=gen_random_uuid();
  cap uuid:=gen_random_uuid();
  acct uuid:=gen_random_uuid();
  run1 uuid;
  run2 uuid;
  run_b uuid;
  r jsonb;
  r2 jsonb;
  rid text;
  pol uuid;
  n integer;
  claims jsonb;
  ev jsonb:='{"kind":"receipt","fields":["amount","date","merchant"]}';
  cmd jsonb;
begin
  insert into auth.users(id) values(u),(v);
  insert into auth.sessions(id,user_id) values(sess,u);
  insert into public.life_sources(user_id,id,kind,label,enabled) values(u,source,'gmail','Fixture Gmail',true);
  insert into public.life_activity_items(user_id,dedupe_key,source_id,kind,title,occurred_at,expires_at)
    values(u,'gmail:req-mail',source,'order','Fixture order',now()-interval '1 hour',now()+interval '1 day');
  insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,source_id,subject,snippet,received_at,expires_at)
    values(u,mail,'gmail:req-mail','gmail:req-mail',source,'Fixture order','Redacted',now()-interval '1 hour',now()+interval '1 day');
  insert into public.quick_captures(id,user_id,body) values(cap,u,'Receipt photo');
  -- A money account for the spending tests (the ledger's own command creates its ledger accounts).
  cmd:=jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,'resource','money_accounts','operation','create',
    'target',jsonb_build_object('id',acct),'expectedVersion',0,
    'patch',jsonb_build_object('kind','cash','label','Wallet cash','openingBalanceMinor',500000,'openingOn','2026-01-01'));
  perform lemma_money.command(u,cmd,'app',null);
  set local role service_role;
  run1:=(public.ai_runs_start(u,'claude','schedule',oauth_a)->>'run_id')::uuid;
  run2:=(public.ai_runs_start(u,'chatgpt','manual',oauth_a)->>'run_id')::uuid;
  run_b:=(public.ai_runs_start(u,'other','manual',oauth_b)->>'run_id')::uuid;
  reset role;

  -- 1. Run ownership is bound to the OAuth connection which started it.
  set local role service_role;
  begin
    perform public.ai_intake_next(u,run1,1,array['mail'],oauth_b);
    raise exception 'Another connection leased from this run';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ai_runs_finish(u,run1,null,'{"seen":0,"tagged":0,"proposed":0,"auto_applied":0}','completed',null,oauth_b);
    raise exception 'Another connection finished this run';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ai_propose(u,run1,'tag','{"name":"Hijack"}',null,'x',0.95,'k-hijack',oauth_b);
    raise exception 'Another connection proposed on this run';
  exception when insufficient_privilege then null;
  end;

  -- 2. A new tag is a request of kind tag; the default policy applies it at 0.9 and records the rule.
  r:=public.ai_tags_suggest(u,run1,'Seminars','Talks and lectures','blue','Seen in four mails',0.95,'tag-1',oauth_a);
  if r->>'status'<>'approved' or r->>'decided_by' not like 'policy:%' or r->>'request_id' not like 'ai:%' then
    raise exception 'Default policy did not apply a confident tag: %',r;
  end if;
  reset role;
  if not exists(select 1 from public.ai_tags where user_id=u and name='Seminars' and created_by='ai_suggested_and_approved') then
    raise exception 'Approved tag was not created';
  end if;
  if (r->>'undo_until')::timestamptz not between clock_timestamp()+interval '6 days 23 hours' and clock_timestamp()+interval '7 days' then
    raise exception 'Undo window is not seven days: %',r;
  end if;
  set local role service_role;
  -- Below 0.9 it waits for the owner, whatever the policy says.
  r2:=public.ai_tags_suggest(u,run1,'Maybe','','grey','Unsure',0.89,'tag-2',oauth_a);
  if r2->>'status'<>'pending' then raise exception 'A 0.89 request was applied: %',r2; end if;
  r2:=public.ai_tags_suggest(u,run1,'NoConfidence','','grey','No score',null,'tag-3',oauth_a);
  if r2->>'status'<>'pending' then raise exception 'A request without confidence was applied'; end if;
  reset role;
  if (select count(*) from public.ai_tags where user_id=u and name in ('Maybe','NoConfidence'))<>0 then
    raise exception 'Unapproved tags exist';
  end if;

  -- 3. Idempotency: the same key and input return the same request; other input is refused.
  set local role service_role;
  r2:=public.ai_tags_suggest(u,run1,'Seminars','Talks and lectures','blue','Seen in four mails',0.95,'tag-1',oauth_a);
  if r2->>'request_id'<>r->>'request_id' or r2->'replayed'<>'true' or r2->>'status'<>'approved' then
    raise exception 'Replay changed the request: %',r2;
  end if;
  begin
    perform public.ai_tags_suggest(u,run1,'Seminars changed','x','blue','x',0.95,'tag-1',oauth_a);
    raise exception 'A reused key with other input was accepted';
  exception when sqlstate '22023' then null;
  end;
  reset role;
  if (select count(*) from public.ai_requests where user_id=u and kind='tag')<>3 then raise exception 'Replay duplicated a request'; end if;

  -- 4. Write-time exclusions hold whatever a policy says.
  set local role service_role;
  begin
    perform public.ai_propose(u,run1,'send_message','{"to":"a"}',null,'x',0.99,'x-send',oauth_a);
    raise exception 'The AI requested sending a message';
  exception when insufficient_privilege then null;
  end;
  begin perform public.ai_propose(u,run1,'pay_bill','{}',null,'x',0.99,'x-pay',oauth_a);
    raise exception 'The AI requested a payment'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'transfer_money','{}',null,'x',0.99,'x-move',oauth_a);
    raise exception 'The AI requested moving money'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'delete_mail','{}',null,'x',0.99,'x-del',oauth_a);
    raise exception 'The AI requested a deletion'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'share_page','{}',null,'x',0.99,'x-share',oauth_a);
    raise exception 'The AI requested sharing'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'access_request','{}',null,'x',0.99,'x-access',oauth_a);
    raise exception 'The AI requested access'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'browser_step','{}',null,'x',0.99,'x-browser',oauth_a);
    raise exception 'The AI requested a browser step'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'reply_mail','{}',null,'x',0.99,'x-reply',oauth_a);
    raise exception 'The AI requested a reply'; exception when insufficient_privilege then null; end;
  begin perform public.ai_propose(u,run1,'card','{}',null,'x',0.99,'x-card',oauth_a);
    raise exception 'An unsupported kind was accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.ai_propose(u,run1,'tag','{"name":"X","extra":1}',null,'x',0.99,'x-extra',oauth_a);
    raise exception 'An unknown payload field was accepted'; exception when sqlstate '22023' then null; end;
  reset role;
  -- A policy row cannot turn an excluded kind on, in any writer.
  begin
    insert into public.approval_policies(user_id,family,kind,origin,mode,created_from) values(u,'life','send_message','*','auto','settings');
    raise exception 'An auto policy for sending was stored';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.approval_policies(user_id,family,kind,origin,mode,created_from) values(u,'money','pay_bill','*','auto_and_tell','settings');
    raise exception 'An auto policy for paying was stored';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.approval_policies(user_id,family,kind,origin,mode,created_from) values(u,'access','site','*','auto','settings');
    raise exception 'An auto access policy was stored';
  exception when insufficient_privilege or check_violation then null;
  end;
  begin
    update public.approval_policies set kind='transfer_money',mode='auto' where user_id=u and kind='spending';
    raise exception 'A policy was edited into an automatic transfer';
  exception when insufficient_privilege then null;
  end;

  -- 5. Spending: recording is bookkeeping. Auto-apply needs 0.9 and one receipt or bank message.
  set local role service_role;
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',45000,'value_on','2026-12-01','merchant','Campus Cafe',
      'account_id',acct,'evidence',ev),'mail:'||mail,'Receipt in the mail',0.95,'spend-1',oauth_a);
  if r->>'status'<>'approved' or r->>'decided_by' not like 'policy:%' then raise exception 'Receipt-backed spending not applied: %',r; end if;
  reset role;
  if not exists(select 1 from public.money_entries e join public.money_postings p on p.entry_id=e.id
    where e.user_id=u and e.merchant_text='Campus Cafe' and p.amount_minor=-45000 and e.status='posted') then
    raise exception 'The spending was not recorded in the ledger';
  end if;
  set local role service_role;
  -- Evidence which lacks the merchant, a missing origin, or a missing account all wait for the owner.
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',1000,'value_on','2026-12-02','merchant','Kiosk','account_id',acct,
      'evidence','{"kind":"receipt","fields":["amount","date"]}'::jsonb),'mail:'||mail,'x',0.99,'spend-2',oauth_a);
  if r->>'status'<>'pending' then raise exception 'Spending without a merchant in the evidence was applied'; end if;
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',1000,'value_on','2026-12-02','merchant','Kiosk 2','account_id',acct,
      'evidence',ev),null,'x',0.99,'spend-3',oauth_a);
  if r->>'status'<>'pending' then raise exception 'Spending without an origin item was applied'; end if;
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',1000,'value_on','2026-12-02','merchant','Kiosk 3','evidence',ev),
      'mail:'||mail,'x',0.99,'spend-4',oauth_a);
  if r->>'status'<>'pending' then raise exception 'Spending without an account was applied'; end if;
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',1000,'value_on','2026-12-02','merchant','Kiosk 4','account_id',acct,
      'evidence',ev),'mail:'||mail,'x',0.8,'spend-5',oauth_a);
  if r->>'status'<>'pending' then raise exception 'Spending below 0.9 was applied'; end if;
  reset role;
  if (select count(*) from public.money_entries where user_id=u and merchant_text like 'Kiosk%')<>0 then
    raise exception 'A spending which should wait was recorded';
  end if;

  -- 6. A task from mail is a life request; from a capture the default policy (mail only) leaves it pending.
  set local role service_role;
  r:=public.ai_propose(u,run1,'task','{"title":"Book the seminar room","due_date":"2026-12-20"}','mail:'||mail,'Deadline in mail',0.95,'task-1',oauth_a);
  if r->>'status'<>'approved' or r->>'request_id' not like 'life:%' then raise exception 'Mail task not applied: %',r; end if;
  r2:=public.ai_propose(u,run1,'task','{"title":"Photo task"}','capture:'||cap,'From a photo',0.99,'task-2',oauth_a);
  if r2->>'status'<>'pending' then raise exception 'Capture task applied by a mail-only policy'; end if;
  reset role;
  if not exists(select 1 from public.tasks where user_id=u and title='Book the seminar room' and due_date='2026-12-20') then
    raise exception 'The task was not created';
  end if;
  if not exists(select 1 from public.life_proposals where user_id=u and id::text=substr(r->>'request_id',6) and status='approved'
    and decided_by like 'policy:%' and origin_item_ref='mail:'||mail and confidence=0.95 and run_id=run1) then
    raise exception 'Task request metadata incorrect';
  end if;
  -- The capture records what was made from it.
  if not exists(select 1 from public.quick_captures c where c.id=cap and cardinality(c.proposal_ids)=1
    and c.proposal_ids[1]::text=substr(r2->>'request_id',6)) then
    raise exception 'The capture does not link to its request';
  end if;

  -- 7. Daily cap.
  select id into pol from public.approval_policies where user_id=u and kind='tag';
  update public.approval_policies set daily_cap=1 where id=pol;
  set local role service_role;
  r:=public.ai_tags_suggest(u,run1,'Capped','','grey','x',0.95,'cap-1',oauth_a);
  if r->>'status'<>'pending' then raise exception 'The daily cap did not hold: %',r; end if;
  reset role;
  update public.approval_policies set daily_cap=null where id=pol;

  -- 8. The view: all sources, the new kinds, the rule and the undo window.
  claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
    'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
  perform set_config('request.jwt.claims',claims::text,true);
  perform set_config('test.uid',u::text,true);
  set local role authenticated;
  select count(*) into n from public.approval_inbox where family='life' and kind='tag' and status='approved'
    and decided_by like 'policy:%' and undo_until>now()+interval '6 days' and origin_label='Life';
  if n<>1 then raise exception 'Inbox does not show the applied tag with its undo window'; end if;
  if not exists(select 1 from public.approval_inbox where family='money' and kind='spending' and status='pending')
    or not exists(select 1 from public.approval_inbox where kind='task' and status='approved' and origin_label='Mail') then
    raise exception 'Inbox misses a spending or a task request';
  end if;
  begin
    insert into public.ai_requests(user_id,family,kind,title,payload) values(u,'life','tag','x','{}');
    raise exception 'The browser wrote a request directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ai_requests set status='approved',decided_at=now() where user_id=u;
    raise exception 'The browser approved a request directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.ai_propose_receipts;
    raise exception 'The browser read idempotency receipts';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ai_propose(u,run1,'tag','{"name":"Direct"}',null,'x',0.99,'direct',oauth_a);
    raise exception 'The browser called the AI propose function';
  exception when insufficient_privilege then null;
  end;

  -- 9. decide(): the owner approves with edits, rejects, answers a question; not twice; never access.
  reset role;
  set local role service_role;
  r:=public.ai_tags_suggest(u,run1,'Pending tag','','grey','x',0.5,'dec-1',oauth_a);
  rid:=r->>'request_id';
  r2:=public.ai_propose(u,run1,'clarify','{"question":"Which account?","options":[{"id":"a","label":"Cash"},{"id":"b","label":"Card"}],"allow_text":false}',
    'mail:'||mail,'Two accounts fit',0.4,'clr-1',oauth_a);
  reset role;
  set local role authenticated;
  perform set_config('lemma.source','claude',true);
  r:=public.approval_decide(rid,'approve','{"name":"Edited tag","color":"red"}');
  if r->>'status'<>'approved' or r->>'decided_by'<>'owner' or r->'undo_until' is not null and r->>'undo_until' is not null then
    raise exception 'Owner approval wrong: %',r;
  end if;
  if current_setting('lemma.source',true)<>'app' then raise exception 'Provenance from the caller was kept'; end if;
  begin
    perform public.approval_decide(rid,'approve');
    raise exception 'Decided twice';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.approval_decide(r2->>'request_id','approve','{"choice_id":"zzz"}');
    raise exception 'Unknown choice accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.approval_decide(r2->>'request_id','approve','{"text":"free text"}');
    raise exception 'Text accepted where the question takes choices';
  exception when sqlstate '22023' then null;
  end;
  r:=public.approval_decide(r2->>'request_id','approve','{"choice_id":"b"}');
  if r->'answer'->>'label'<>'Card' then raise exception 'Answer not recorded: %',r; end if;
  begin
    perform public.approval_decide('access:'||gen_random_uuid(),'approve');
    raise exception 'Access decided through decide';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.approval_decide('browser:'||gen_random_uuid(),'reject');
    raise exception 'A browser request was decided through decide';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.approval_decide('ai:'||gen_random_uuid(),'approve');
    raise exception 'A missing request was decided';
  exception when sqlstate 'P0002' then null;
  end;
  reset role;
  if not exists(select 1 from public.ai_tags where user_id=u and name='Edited tag' and color='red') then
    raise exception 'Edited approval did not create the edited tag';
  end if;

  -- Another owner cannot see or decide these requests.
  claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
    'aud','authenticated','is_anonymous',false,'sub',v,'session_id',gen_random_uuid());
  perform set_config('request.jwt.claims',claims::text,true);
  set local role authenticated;
  if (select count(*) from public.ai_requests)<>0 or (select count(*) from public.ai_request_effects)<>0 then
    raise exception 'Another owner reads requests';
  end if;
  reset role;

  -- 10. "Just do it": the AI approves its own request, recorded as ai_on_request, within the exclusions.
  set local role service_role;
  r:=public.ai_propose(u,run1,'watch','{"title":"Visa updates","criteria":"Mail about the visa"}','mail:'||mail,'x',0.5,'watch-1',oauth_a);
  rid:=r->>'request_id';
  if r->>'status'<>'pending' then raise exception 'Low-confidence watch applied'; end if;
  r2:=public.ai_propose(u,run2,'clarify','{"question":"Keep?","options":[{"id":"y","label":"Yes"},{"id":"n","label":"No"}]}',null,'x',0.5,'clr-2',oauth_a);
  begin
    perform public.ai_decide_on_request(u,run2,rid,oauth_a);
    raise exception 'A run approved another run request';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ai_decide_on_request(u,run2,r2->>'request_id',oauth_a);
    raise exception 'The AI answered the owner question';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ai_decide_on_request(u,run1,rid,oauth_b);
    raise exception 'Another connection approved';
  exception when insufficient_privilege then null;
  end;
  r:=public.ai_decide_on_request(u,run1,rid,oauth_a);
  if r->>'decided_by'<>'ai_on_request' or r->>'status'<>'approved' then raise exception 'On-request decision wrong: %',r; end if;
  reset role;
  if not exists(select 1 from public.ai_watches where user_id=u and title='Visa updates')
    or not exists(select 1 from public.ai_requests where user_id=u and id::text=substr(rid,4) and decided_by='ai_on_request') then
    raise exception 'The on-request watch was not recorded';
  end if;

  -- 11. Undo within seven days; the effect is reversed once.
  claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
    'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
  perform set_config('request.jwt.claims',claims::text,true);
  select request_id into rid from public.ai_request_effects where user_id=u and effect->>'created'='money_entry';
  set local role authenticated;
  perform public.approval_undo(rid);
  begin perform public.approval_undo(rid); raise exception 'Undone twice'; exception when sqlstate '22023' then null; end;
  reset role;
  if (select status from public.money_entries where user_id=u and merchant_text='Campus Cafe' and kind='purchase')<>'reversed' then
    raise exception 'The spending was not reversed';
  end if;
  select request_id into rid from public.ai_request_effects where user_id=u and effect->>'created'='task';
  set local role authenticated;
  perform public.approval_undo(rid);
  reset role;
  if (select status from public.tasks where user_id=u and title='Book the seminar room')<>'cancelled' then raise exception 'Task not cancelled'; end if;
  select request_id into rid from public.ai_request_effects where user_id=u and effect->>'created'='tag' and undone_at is null
    and undo_until is not null;
  set local role authenticated;
  perform public.approval_undo(rid);
  begin perform public.approval_undo('ai:'||gen_random_uuid()); raise exception 'Undid nothing'; exception when sqlstate 'P0002' then null; end;
  reset role;
  if exists(select 1 from public.ai_tags where user_id=u and name='Seminars') then raise exception 'The tag was not removed by undo'; end if;
  update public.ai_request_effects set undo_until=now()-interval '1 second' where user_id=u and undone_at is null and undo_until is not null;
  select request_id into rid from public.ai_request_effects where user_id=u and effect->>'created'='watch';
  set local role authenticated;
  begin perform public.approval_undo(rid); raise exception 'Undo after seven days'; exception when sqlstate '22023' then null; end;
  reset role;

  -- 12. Pause stops new requests. Replays of finished work stay readable.
  claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
    'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
  perform set_config('request.jwt.claims',claims::text,true);
  set local role authenticated;
  perform public.ai_set_paused(true);
  reset role;
  set local role service_role;
  begin
    perform public.ai_propose(u,run1,'tag','{"name":"WhilePaused"}',null,'x',0.99,'paused-1',oauth_a);
    raise exception 'A request was accepted while paused';
  exception when sqlstate '22023' then null;
  end;
  reset role;
end
$test$;
rollback;
