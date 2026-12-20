-- Runs only in the N303 disposable full-schema PostgreSQL fixture (PGlite), after os_f10k_ai_intake.sql.
-- OS-F11 Part K: the AI request sidecar, propose(), auto-approval and every write-time exclusion,
-- decide(), undo, leases bound to one OAuth connection, row-level security and the revoke.
begin;
create table if not exists auth.sessions(id uuid primary key,user_id uuid references auth.users(id),
  oauth_client_id uuid,not_after timestamptz);
-- Inject a stale snapshot at the seam between proposal creation and approval.
-- Only this fixture's reason matches; the real Money command must refuse it.
create function pg_temp.os_f11_stale_category_snapshot()
returns trigger language plpgsql as $$
begin
  if new.kind='categorise' and new.reason='Fixture stale category snapshot' then
    new.snapshot_hash:='fixture-stale-snapshot';
  end if;
  return new;
end
$$;
create trigger os_f11_stale_category_snapshot before insert on public.money_proposals
  for each row execute function pg_temp.os_f11_stale_category_snapshot();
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
  missing_account_request text;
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

  -- Another owner's list must never disable automation for this account.
  insert into public.ai_processing_settings(user_id,excluded_merchants) values(v,array['campus cafe']);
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
  missing_account_request:=r->>'request_id';
  r:=public.ai_propose(u,run1,'spending',jsonb_build_object('amount_minor',1000,'value_on','2026-12-02','merchant','Kiosk 4','account_id',acct,
      'evidence',ev),'mail:'||mail,'x',0.8,'spend-5',oauth_a);
  if r->>'status'<>'pending' then raise exception 'Spending below 0.9 was applied'; end if;
  reset role;
  if (select count(*) from public.money_entries where user_id=u and merchant_text like 'Kiosk%')<>0 then
    raise exception 'A spending which should wait was recorded';
  end if;

  -- Exclusions are owner-only, apply to policy and AI-on-request decisions,
  -- and may change after a request is already waiting.
  declare
    waiting text:=r->>'request_id';
    draft jsonb:=jsonb_build_object('amount_minor',1200,'value_on','2026-12-02',
      'merchant','Corner Shop','account_id',acct,'evidence',ev);
    blocked text;
    excluded_by text;
  begin
    claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
      'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
    perform set_config('request.jwt.claims',claims::text,true);
    perform set_config('test.uid',u::text,true);
    if has_function_privilege('service_role','public.ai_set_money_exclusions(text[],uuid[])','EXECUTE')
      or has_function_privilege('anon','public.ai_set_money_exclusions(text[],uuid[])','EXECUTE') then
      raise exception 'Only the owner may configure Money exclusions';
    end if;
    set local role authenticated;
    begin
      perform public.ai_set_money_exclusions(array['Corner Shop'],array[gen_random_uuid()]);
      raise exception 'Saved an unowned account as an exclusion';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.ai_set_money_exclusions(array['   '],'{}');
      raise exception 'Empty merchant exclusion was accepted';
    exception when sqlstate '22023' then null;
    end;
    reset role;
    foreach excluded_by in array array['merchant','account'] loop
      set local role authenticated;
      if excluded_by='merchant' then
        perform public.ai_set_money_exclusions(array['  CORNER   shop ','Corner Shop'],'{}');
        if (select excluded_merchants from public.ai_processing_settings where user_id=u)
          is distinct from array['corner shop'] then raise exception 'Merchant list not normalized'; end if;
      else
        perform public.ai_set_money_exclusions('{}',array[acct]);
      end if;
      reset role;
      set local role service_role;
      r:=public.ai_propose(u,run1,'spending',draft,'mail:'||mail,'Receipt',0.99,'excluded-'||excluded_by,oauth_a);
      blocked:=r->>'request_id';
      if r->>'status' is distinct from 'pending' then raise exception 'Excluded spending applied: %',r; end if;
      begin
        perform public.ai_decide_on_request(u,run1,blocked,oauth_a);
        raise exception 'Chat bypassed the % exclusion',excluded_by;
      exception when insufficient_privilege then null;
      end;
      reset role;
      if exists(select 1 from public.money_entries where user_id=u and merchant_text='Corner Shop')
        or not exists(select 1 from public.ai_requests where user_id=u and 'ai:'||id=blocked and status='pending' and decided_by is null)
        or exists(select 1 from public.ai_request_effects where user_id=u and request_id=blocked)
        then raise exception 'Exclusion changed the ledger, receipt or pending decision'; end if;
    end loop;
    set local role service_role;
    begin
      perform public.ai_decide_on_request(u,run1,waiting,oauth_a);
      raise exception 'Did not recheck account exclusions at decision time';
    exception when insufficient_privilege then null;
    end;
    reset role;
    set local role authenticated;
    r:=public.approval_decide(blocked,'approve');
    if r->>'decided_by' is distinct from 'owner' then raise exception 'Manual approval refused'; end if;
    perform public.ai_set_money_exclusions('{}','{}');
    reset role;
    if (select count(*) from public.money_entries where user_id=u and merchant_text='Corner Shop')<>1
      or (select excluded_merchants from public.ai_processing_settings where user_id=v) is distinct from array['campus cafe']
      then raise exception 'Manual approval or owner isolation failed'; end if;
  end;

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


  -- OS-F11: category policy is bookkeeping only. Keep the exact classification
  -- (including version and split metadata) for every path that must not apply.
  declare
    entry_no bigint;
    class_id uuid;
    original jsonb;
    previous jsonb;
    applied jsonb;
    category_id uuid;
    category_key text;
    category_policy uuid;
    grant_id uuid;
    args jsonb;
    result jsonb;
    approved_id text;
    expired_id text;
    pending_id text;
    proposals_before bigint;
    history_before bigint;
    split_patch jsonb;
  begin
    select e.entry_no,c.id,to_jsonb(c) into strict entry_no,class_id,original
      from public.money_entries e join public.money_classifications c on (c.user_id,c.entry_id)=(e.user_id,e.id)
      where e.user_id=u and e.kind='purchase' and e.merchant_text='Campus Cafe';
    select k.id,k.key into strict category_id,category_key from public.money_categories k
      where k.user_id=u and k.kind='expense' and not k.archived
        and k.id::text is distinct from original#>>'{splits,0,categoryId}'
      order by k.key limit 1;
    select id into strict category_policy from public.approval_policies
      where user_id=u and family='money' and kind='categorise' and origin='*';
    args:=jsonb_build_object('run_id',run1,'kind','categorise','reason','Receipt classification',
      'confidence',0.99,'payload',jsonb_build_object('items',jsonb_build_array(jsonb_build_object(
        'entryNo',entry_no,'categoryKey',category_key))));
    select count(*) into proposals_before from public.money_proposals where user_id=u;
    select count(*) into history_before from public.money_action_history where user_id=u;
    begin
      perform lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-no-grant"}');
      raise exception 'Category proposal without a Money grant accepted';
    exception when insufficient_privilege then null;
    end;
    if (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from original
      or (select count(*) from public.money_proposals where user_id=u)<>proposals_before
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Grant refusal wrote category data';
    end if;

    insert into public.money_grants(user_id,label,oauth_client_id,scopes,purposes,expires_at)
      values(u,'Category review',oauth_a::text,array['money.propose'],array['review'],now()+interval '1 day')
      returning id into grant_id;
    for n in 1..2 loop
      set local role authenticated;
      if n=1 then perform public.ai_set_money_exclusions(array['Campus Cafe'],'{}');
      else perform public.ai_set_money_exclusions('{}',array[acct]); end if;
      reset role;
      result:=lemma_life.ai_propose_category(u,oauth_a,args||jsonb_build_object('idempotency_key','excluded-category-'||n));
      if result->>'status' is distinct from 'pending'
        or not exists(select 1 from public.money_proposals p where 'money:'||p.id=result->>'request_id'
          and p.user_id=u and p.status='pending' and p.decided_by is null and p.ai_category_undo_until is null)
        or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from original
        or (select count(*) from public.money_action_history where user_id=u)<>history_before then
        raise exception 'An excluded category proposal changed the ledger: %',result;
      end if;
    end loop;
    set local role authenticated;
    perform public.ai_set_money_exclusions('{}','{}');
    reset role;
    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-low","confidence":0.89}');
    pending_id:=result->>'request_id';
    if result->>'status' is distinct from 'pending'
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=pending_id
        and p.user_id=u and p.status='pending' and p.decided_by is null and p.ai_category_undo_until is null)
      or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from original
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Low confidence wrote classification or did not wait: %',result;
    end if;

    -- Snapshot is already stale when the actual approval command starts.
    result:=lemma_life.ai_propose_category(u,oauth_a,args||
      '{"idempotency_key":"category-stale-snapshot","reason":"Fixture stale category snapshot"}');
    if result->>'status' is distinct from 'pending'
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=result->>'request_id'
        and p.status='pending' and p.decided_by is null and p.ai_category_undo_until is null)
      or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from original
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Stale category snapshot did not wait: %',result;
    end if;
    set local role authenticated;
    begin
      perform public.approval_decide(result->>'request_id','approve');
      raise exception 'Owner approval reported success for a stale Money snapshot';
    exception when sqlstate '22023' then
      if sqlerrm<>'Money decision was not applied' then raise; end if;
    end;
    reset role;
    if not exists(select 1 from public.money_proposals p where 'money:'||p.id=result->>'request_id'
        and p.user_id=u and p.status='pending' and p.decided_by is null and p.decided_at is null)
      or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from original
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Refused owner decision changed Money data or provenance';
    end if;

    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-undo"}');
    approved_id:=result->>'request_id';
    if result->>'status' is distinct from 'approved' or result->>'decided_by' is distinct from 'policy:'||category_policy
      or (result->>'undo_until')::timestamptz not between clock_timestamp()+interval '6 days 23 hours'
        and clock_timestamp()+interval '7 days' then
      raise exception 'Category did not auto-approve with a seven-day deadline: %',result;
    end if;
    select to_jsonb(c) into strict applied from public.money_classifications c where c.id=class_id;
    if applied->'splits' is distinct from jsonb_set(original->'splits','{0,categoryId}',to_jsonb(category_id))
      or (applied->>'version')::int<>(original->>'version')::int+1 then
      raise exception 'Category approval did not preserve the other split fields';
    end if;
    select count(*) into history_before from public.money_action_history where user_id=u;
    update public.approval_policies set daily_cap=1 where user_id=u and id=category_policy;
    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-cap"}');
    if result->>'status' is distinct from 'pending'
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=result->>'request_id'
        and p.status='pending' and p.decided_by is null)
      or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from applied
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Category cap did not hold: %',result;
    end if;
    update public.approval_policies set daily_cap=null where user_id=u and id=category_policy;

    claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
      'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
    perform set_config('request.jwt.claims',claims::text,true);
    perform set_config('test.uid',u::text,true);
    set local role authenticated;
    result:=public.approval_undo(approved_id);
    if result->'undone' is distinct from 'true'::jsonb
      or not exists(select 1 from public.approval_inbox where request_id=approved_id
        and status='rejected' and undo_until is null) then
      raise exception 'Undone category is still shown as applied: %',result;
    end if;
    begin
      perform public.approval_undo(approved_id);
      raise exception 'Category undone twice';
    exception when sqlstate '22023' then null;
    end;
    reset role;
    select to_jsonb(c) into strict previous from public.money_classifications c where c.id=class_id;
    if previous->'splits' is distinct from original->'splits'
      or (previous->>'version')::int<>(applied->>'version')::int+1
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=approved_id and p.ai_category_undone_at is not null) then
      raise exception 'Undo did not restore the original category';
    end if;

    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-expired"}');
    expired_id:=result->>'request_id';
    if result->>'status' is distinct from 'approved' then raise exception 'Expiry fixture not applied: %',result; end if;
    -- The Inbox view compares with statement_timestamp(). Expire this fixture
    -- one second before that same statement, even during a long DO block.
    update public.money_proposals set ai_category_undo_until=statement_timestamp()-interval '1 second'
      where user_id=u and 'money:'||id=expired_id;
    select to_jsonb(c) into strict applied from public.money_classifications c where c.id=class_id;
    select count(*) into history_before from public.money_action_history where user_id=u;
    set local role authenticated;
    begin
      perform public.approval_undo(expired_id);
      raise exception 'Category undone after seven days';
    exception when sqlstate '22023' then null;
    end;
    if not exists(select 1 from public.approval_inbox where request_id=expired_id
      and status='approved' and undo_until is null) then raise exception 'Expired undo changed the Inbox item'; end if;
    reset role;
    if (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from applied
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Expired undo wrote category data';
    end if;

    -- Distinguish stale version from expired undo: apply afresh, then edit the classification
    -- using its current version before asking for undo inside the seven-day window.
    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-stale-undo"}');
    approved_id:=result->>'request_id';
    if result->>'status' is distinct from 'approved' then raise exception 'Stale undo fixture not applied: %',result; end if;
    select to_jsonb(c) into strict applied from public.money_classifications c where c.id=class_id;
    result:=lemma_money.command(u,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_classifications','operation','classify','target',jsonb_build_object('id',class_id),
      'expectedVersion',(applied->>'version')::int,'patch',jsonb_build_object('splits',original->'splits')),'app',null);
    if result->>'status' is distinct from 'applied' then raise exception 'Intervening owner edit failed: %',result; end if;
    select to_jsonb(c) into strict previous from public.money_classifications c where c.id=class_id;
    select count(*) into history_before from public.money_action_history where user_id=u;
    set local role authenticated;
    begin
      perform public.approval_undo(approved_id);
      raise exception 'Stale undo overwrote a later edit';
    exception when sqlstate '22023' then null;
    end;
    reset role;
    if (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from previous
      or (select count(*) from public.money_action_history where user_id=u)<>history_before
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=approved_id
        and p.ai_category_undone_at is null and p.ai_category_undo_until>clock_timestamp()) then
      raise exception 'Stale undo modified the category or proposal';
    end if;
    applied:=previous;

    -- A real split entry must remain waiting even for a category-only request.
    split_patch:=jsonb_build_array(
      jsonb_set(jsonb_set(applied#>'{splits,0}','{amountBaseMinor}','20000'),'{categoryId}',to_jsonb(category_id)),
      jsonb_set(jsonb_set(applied#>'{splits,0}','{amountBaseMinor}','25000'),
        '{categoryId}',original#>'{splits,0,categoryId}'));
    result:=lemma_money.command(u,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_classifications','operation','classify','target',jsonb_build_object('id',class_id),
      'expectedVersion',(applied->>'version')::int,'patch',jsonb_build_object('splits',split_patch)),'app',null);
    if result->>'status' is distinct from 'applied' then raise exception 'Split fixture failed: %',result; end if;
    select to_jsonb(c) into strict previous from public.money_classifications c where c.id=class_id;
    if jsonb_array_length(previous->'splits')<>2 then raise exception 'Expected a split transaction'; end if;
    select count(*) into history_before from public.money_action_history where user_id=u;
    result:=lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-split"}');
    if result->>'status' is distinct from 'pending'
      or not exists(select 1 from public.money_proposals p where 'money:'||p.id=result->>'request_id'
        and p.status='pending' and p.decided_by is null)
      or (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from previous
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Split category request did not wait: %',result;
    end if;
    -- Even after a split edit, expired undo must still be refused.
    set local role authenticated;
    begin
      perform public.approval_undo(expired_id);
      raise exception 'An expired undo overwrote the split';
    exception when sqlstate '22023' then null;
    end;
    reset role;
    select count(*) into proposals_before from public.money_proposals where user_id=u;
    update public.ai_processing_settings set paused=true where user_id=u;
    begin
      perform lemma_life.ai_propose_category(u,oauth_a,args||'{"idempotency_key":"category-paused"}');
      raise exception 'Category proposal accepted while paused';
    exception when sqlstate '22023' then null;
    end;
    update public.ai_processing_settings set paused=false where user_id=u;
    if (select to_jsonb(c) from public.money_classifications c where c.id=class_id) is distinct from previous
      or (select count(*) from public.money_proposals where user_id=u)<>proposals_before
      or (select count(*) from public.money_action_history where user_id=u)<>history_before then
      raise exception 'Paused category proposal wrote data';
    end if;
  end;

  -- Categorisation previews resolve every entry and category through the owner
  -- ledger. Proposed split amounts are separate from the actual account posting.
  declare
    preview_id uuid:=gen_random_uuid();
    second_id uuid:=gen_random_uuid();
    counterparty uuid:=gen_random_uuid();
    foreign_account uuid:=gen_random_uuid();
    foreign_id uuid:=gen_random_uuid();
    foreign_category uuid:=gen_random_uuid();
    foreign_session uuid:=gen_random_uuid();
    first_no bigint;
    second_no bigint;
    foreign_no bigint;
    category_a public.money_categories;
    category_b public.money_categories;
    projection jsonb;
    before_category jsonb;
    pending jsonb;
  begin
    select entry_no into strict first_no from public.money_entries
      where user_id=u and kind='purchase' and merchant_text='Campus Cafe';
    select * into strict category_a from public.money_categories
      where user_id=u and kind='expense' order by key limit 1;
    select * into strict category_b from public.money_categories
      where user_id=u and kind='expense' and id<>category_a.id order by key limit 1;
    insert into public.money_counterparties(user_id,id,name_text) values(u,counterparty,'Transit kiosk');
    perform lemma_money.create_entry(u,second_id,jsonb_build_object('accountId',acct,'valueOn','2026-12-02',
      'amountMinor',-2200,'currency','INR','counterpartyId',counterparty),'app',null,'reported');
    select entry_no into strict second_no from public.money_entries where user_id=u and id=second_id;
    -- A categoryKey for this single posting is eligible except for the
    -- merchant the owner sees in the preview. Both AI paths must respect it.
    select to_jsonb(c) into strict before_category from public.money_classifications c
      where (c.user_id,c.entry_id)=(u,second_id);
    set local role authenticated;
    perform public.ai_set_money_exclusions(array[' Transit KIOSK '],'{}');
    reset role;
    pending:=lemma_life.ai_propose_category(u,oauth_a,jsonb_build_object('run_id',run1,'kind','categorise',
      'reason','Counterparty exclusion','confidence',0.99,'idempotency_key','counterparty-category',
      'payload',jsonb_build_object('items',jsonb_build_array(jsonb_build_object(
        'entryNo',second_no,'categoryKey',case when category_a.id::text=before_category#>>'{splits,0,categoryId}'
          then category_b.key else category_a.key end)))));
    if pending->>'status' is distinct from 'pending' then
      raise exception 'Policy ignored the preview merchant: %',pending;
    end if;
    set local role service_role;
    begin
      perform public.ai_decide_on_request(u,run1,pending->>'request_id',oauth_a);
      raise exception 'On-request approval ignored the preview merchant';
    exception when insufficient_privilege then
      if sqlerrm<>'Category needs owner review' then raise; end if;
    end;
    reset role;
    if not exists(select 1 from public.money_proposals p where p.user_id=u and 'money:'||p.id=pending->>'request_id'
          and p.status='pending' and p.decided_by is null and p.ai_category_undo_until is null)
      or (select to_jsonb(c) from public.money_classifications c where (c.user_id,c.entry_id)=(u,second_id))
          is distinct from before_category then
      raise exception 'A held counterparty proposal changed classification or decision state';
    end if;
    set local role authenticated;
    perform public.ai_set_money_exclusions('{}','{}');
    reset role;
    insert into public.money_proposals(user_id,id,kind,title,patch,reason,snapshot_hash,expires_at)
      values(u,preview_id,'categorise','Two purchase categories',jsonb_build_object('items',jsonb_build_array(
        jsonb_build_object('entryNo',first_no,'categoryKey',category_a.key),
        jsonb_build_object('entryNo',second_no,'splits',jsonb_build_array(
          jsonb_build_object('categoryId',category_a.id,'amountBaseMinor',1200),
          jsonb_build_object('categoryId',category_b.id,'amountBaseMinor',1000))))),
        'Preview regression','preview-regression',now()+interval '1 day');
    set local role authenticated;
    select preview->'transactions' into projection from public.approval_inbox where request_id='money:'||preview_id;
    if jsonb_array_length(projection) is distinct from 2
      or projection#>>'{0,entry_no}' is distinct from first_no::text
      or projection#>>'{0,merchant}' is distinct from 'Campus Cafe'
      or projection#>>'{0,amount_minor}' is distinct from '-45000'
      or projection#>>'{0,currency}' is distinct from 'INR'
      or projection#>>'{0,value_on}' is distinct from '2026-12-01'
      or projection#>>'{0,categories,0,label}' is distinct from category_a.label_text
      or projection#>>'{1,entry_no}' is distinct from second_no::text
      or projection#>>'{1,merchant}' is distinct from 'Transit kiosk'
      or projection#>>'{1,amount_minor}' is distinct from '-2200'
      or projection#>>'{1,value_on}' is distinct from '2026-12-02'
      or jsonb_array_length(projection#>'{1,categories}') is distinct from 2
      or projection#>>'{1,categories,0,label}' is distinct from category_a.label_text
      or projection#>>'{1,categories,0,amount_minor}' is distinct from '1200'
      or projection#>>'{1,categories,1,label}' is distinct from category_b.label_text
      or projection#>>'{1,categories,1,amount_minor}' is distinct from '1000' then
      raise exception 'Inbox categorise preview misses owner transaction details: %',projection;
    end if;
    reset role;

    perform lemma_money.command(v,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_accounts','operation','create','target',jsonb_build_object('id',foreign_account),
      'expectedVersion',0,'patch',jsonb_build_object('kind','cash','label','Other wallet',
        'openingBalanceMinor',100000,'openingOn','2026-01-01')),'app',null);
    perform lemma_money.create_entry(v,foreign_id,jsonb_build_object('accountId',foreign_account,'valueOn','2026-12-03',
      'amountMinor',-3300,'currency','INR','merchantText','Other owner merchant'),'app',null,'reported');
    select entry_no into strict foreign_no from public.money_entries where user_id=v and id=foreign_id;
    insert into public.money_categories(user_id,id,kind,key,label_text)
      values(v,foreign_category,'expense','preview-private','Other owner category');
    update public.money_proposals set patch=jsonb_build_object('items',jsonb_build_array(
      null,'malformed',jsonb_build_object('entryNo','999999999999999999999999999999'),
      jsonb_build_object('entryNo',foreign_no,'categoryKey',category_a.key),
      jsonb_build_object('entryNo',first_no,'splits',jsonb_build_array(jsonb_build_object(
        'categoryId',foreign_category,'amountBaseMinor',45000))),
      jsonb_build_object('entryNo',first_no,'splits',null,'categoryKey',category_a.key))) where id=preview_id;
    set local role authenticated;
    select preview->'transactions' into projection from public.approval_inbox where request_id='money:'||preview_id;
    if jsonb_array_length(projection) is distinct from 6
      or projection#>>'{3,entry_no}' is not null or projection#>>'{3,amount_minor}' is not null
      or projection#>>'{4,categories,0,label}' is not null
      or projection#>'{5,categories}' is distinct from '[]'::jsonb
      or projection::text like '%Other owner merchant%' or projection::text like '%Other owner category%' then
      raise exception 'Unresolved category preview lost item identity or exposed another owner: %',projection;
    end if;
    reset role;
    update public.money_proposals set patch='{"items":"malformed"}' where id=preview_id;
    set local role authenticated;
    if (select preview->'transactions' from public.approval_inbox where request_id='money:'||preview_id)
      is distinct from '[]'::jsonb then raise exception 'Malformed category items broke the Inbox'; end if;
    reset role;
    insert into auth.sessions(id,user_id) values(foreign_session,v);
    perform set_config('request.jwt.claims',jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
      'role','authenticated','aud','authenticated','is_anonymous',false,'sub',v,'session_id',foreign_session)::text,true);
    set local role authenticated;
    if exists(select 1 from public.approval_inbox where request_id='money:'||preview_id) then
      raise exception 'Another owner read the category preview';
    end if;
    reset role;
    perform set_config('request.jwt.claims',claims::text,true);
  end;

  -- 8. The view: all sources, the new kinds, the rule and the undo window.
  declare
    keep uuid:=gen_random_uuid();
    dismiss uuid:=gen_random_uuid();
    discard uuid:=gen_random_uuid();
    invalid uuid:=gen_random_uuid();
  begin
    insert into public.life_proposals(user_id,id,kind,title,payload) values
      (u,keep,'collection','Reading list','{"rows":[{"title":"First reference","url":"https://example.invalid/ref"}]}'),
      (u,dismiss,'collection','Dismiss list','{"rows":[{"title":"Another reference"}]}'),
      (u,invalid,'collection','Malformed list','{"rows":[]}'),
      (u,discard,'capture','Inbox note','{"type":"text","text":"Draft"}');
    set local role authenticated;
    if not exists(select 1 from public.approval_inbox where request_id='life:'||keep and kind='collection'
      and status='pending' and preview#>>'{payload,rows,0,title}'='First reference') then
      raise exception 'Pending collection not projected to the Inbox';
    end if;
    r:=public.approval_decide('life:'||keep,'approve');
    if r->>'status' is distinct from 'approved' or r->>'decided_by' is distinct from 'owner' then
      raise exception 'Collection approval did not report owner decision';
    end if;
    begin
      perform public.approval_decide('life:'||invalid,'approve');
      raise exception 'Invalid collection skipped the existing save checks';
    exception when sqlstate '22023' then null; end;
    perform public.approval_decide('life:'||dismiss,'reject');
    begin
      perform public.approval_decide('life:'||discard,'approve');
      raise exception 'Captures cannot be approved';
    exception when sqlstate '22023' then null; end;
    perform public.approval_decide('life:'||discard,'reject');
    reset role;
    if not exists(select 1 from public.life_collections c join public.life_collection_rows d
          on (d.user_id,d.collection_id)=(c.user_id,c.id)
          where c.user_id=u and c.proposal_id=keep and d.title='First reference')
      or not exists(select 1 from public.life_proposals where user_id=u and id=keep and status='approved' and decided_by='owner')
      or not exists(select 1 from public.life_proposals where user_id=u and id=dismiss and status='rejected' and decided_by='owner')
      or not exists(select 1 from public.life_proposals where user_id=u and id=invalid and status='pending' and decided_by is null)
      or exists(select 1 from public.life_proposals where user_id=u and id=discard)
      or exists(select 1 from public.life_collections where user_id=u and proposal_id in (dismiss,invalid)) then
      raise exception 'Life collection and capture decisions did not reach their underlying stores';
    end if;
  end;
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
  -- Check each use in isolation, rolling back just the fixture before the
  -- original unused-tag case. A refused Undo must preserve the entire receipt.
  declare
    tag uuid;
    receipt jsonb;
    dependency text;
  begin
    select id into strict tag from public.ai_tags where user_id=u and name='Seminars';
    select to_jsonb(f) into strict receipt from public.ai_request_effects f
      where (f.user_id,f.request_id)=(u,rid);
    foreach dependency in array array['watch','assignment','tombstone','policy','edit'] loop
      begin
        if dependency='watch' then
          set local role authenticated;
          perform public.ai_upsert_watch(null,'Seminar feed','Watch talks',array[tag],true);
          reset role;
        elsif dependency in ('assignment','tombstone') then
          insert into public.ai_item_tags(user_id,item_ref,tag_id,source,removed)
            values(u,'mail:'||mail,tag,'owner',dependency='tombstone');
        elsif dependency='policy' then
          insert into public.approval_policies(user_id,family,kind,origin,tag_id,mode,created_from)
            values(u,'life','task','mail',tag,'ask','settings');
        else
          set local role authenticated;
          perform public.ai_upsert_tag(tag,'Owner seminars',null,null,null,null);
          reset role;
        end if;
        set local role authenticated;
        begin
          perform public.approval_undo(rid);
          raise exception 'Undo discarded the later %',dependency;
        exception when sqlstate '22023' then
          if sqlerrm<>'The tag has changed or is in use' then raise; end if;
        end;
        reset role;
        if (select to_jsonb(f) from public.ai_request_effects f where (f.user_id,f.request_id)=(u,rid))
            is distinct from receipt or not exists(select 1 from public.ai_tags where user_id=u and id=tag)
          or (dependency='watch' and not exists(select 1 from public.ai_watches where user_id=u and tag=any(tag_ids)))
          or (dependency in ('assignment','tombstone') and not exists(select 1 from public.ai_item_tags
            where user_id=u and tag_id=tag and ai_item_tags.source='owner' and removed=(dependency='tombstone')))
          or (dependency='policy' and not exists(select 1 from public.approval_policies where user_id=u and tag_id=tag))
          or (dependency='edit' and not exists(select 1 from public.ai_tags where user_id=u and id=tag and name='Owner seminars')) then
          raise exception 'Undo changed the receipt or the later %',dependency;
        end if;
        raise exception using errcode='ZX001',message='Roll back this fixture';
      exception when sqlstate 'ZX001' then null;
      end;
    end loop;
  end;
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

  -- The original spend-4 request is completed through the same owner decision RPC used by the Inbox.
  declare
    foreign_account uuid:=gen_random_uuid();
  begin
    perform lemma_money.command(v,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_accounts','operation','create','target',jsonb_build_object('id',foreign_account),'expectedVersion',0,
      'patch',jsonb_build_object('kind','cash','label','Another owner wallet','openingBalanceMinor',0,'openingOn','2026-01-01')),'app',null);
    set local role authenticated;
    begin
      perform public.approval_decide(missing_account_request,'approve');
      raise exception 'The missing-account request approved without an owner selection';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.approval_decide(missing_account_request,'approve',jsonb_build_object('account_id',foreign_account));
      raise exception 'The owner selected another owner account';
    exception when sqlstate '22023' then null;
    end;
    if not exists(select 1 from public.ai_requests where user_id=u and id::text=substr(missing_account_request,4)
      and status='pending') then raise exception 'A refused account selection consumed the request'; end if;
    r:=public.approval_decide(missing_account_request,'approve',jsonb_build_object('account_id',acct));
    if r->>'status' is distinct from 'approved' or r->>'decided_by' is distinct from 'owner' then
      raise exception 'The owner could not complete the missing-account receipt: %',r;
    end if;
    begin
      perform public.approval_decide(missing_account_request,'approve',jsonb_build_object('account_id',acct));
      raise exception 'The completed receipt created a second entry';
    exception when sqlstate '22023' then null;
    end;
    reset role;
    if (select count(*) from public.money_entries where user_id=u and merchant_text='Kiosk 3' and status='posted')<>1
      or not exists(select 1 from public.money_entries e join public.money_postings p on p.entry_id=e.id and p.user_id=e.user_id
        where e.user_id=u and e.merchant_text='Kiosk 3' and e.value_on='2026-12-02' and e.status='posted'
          and p.account_id=acct and p.amount_minor=-1000 and p.currency='INR')
      or exists(select 1 from public.money_entries where user_id=v and merchant_text='Kiosk 3') then
      raise exception 'Owner account selection did not produce exactly one correctly scoped receipt entry';
    end if;
  end;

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
