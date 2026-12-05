begin;
select life_test.search_grant(id) from life_test.owners;
insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,deadline_at)
  select user_id,id,'life.browser',300,0,statement_timestamp()+interval '5 minutes' from public.life_clients;
insert into public.life_sites(user_id,origin,label) select id,'https://shop.example','Shop' from life_test.owners;

set local role authenticated;
select life_test.claim('other');
select public.register_app_device(:'a5_public_key','Other phone','android')->>'id' as other_device_id \gset
select public.life_register_device_key(:'other_device_id','device',:'a5_public_key') as other_registration \gset
select public.life_register_device_key(:'other_device_id','rules',:'rules_public_key',repeat('a',64));
select life_test.claim('owner');
select public.register_app_device(:'a5_public_key','Phone','android')->>'id' as owner_device_id \gset
select public.life_register_device_key(:'owner_device_id','device',:'a5_public_key') as owner_registration \gset
select public.life_register_device_key(:'owner_device_id','rules',:'rules_public_key',repeat('a',64))->>'id' as owner_rules_key_id \gset
insert into public.life_site_groups(user_id,label) values (life_test.id('owner'),'Shopping');
select public.life_block_site_rule(g.id,s.id,'read') from public.life_site_groups g join public.life_sites s using(user_id);
select life_test.ok((select decision from public.life_site_rules) = 'blocked','first-party owner tightens a site rule');
select id as forgotten_site_id from public.life_sites where origin = 'https://shop.example' \gset
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','delete','id',:'forgotten_site_id'))->>'status' = 'applied','owner can forget a site with a browser rule');
set constraints all immediate;
select life_test.ok((select count(*) from public.life_sites) = 0
  and exists(select 1 from public.life_site_rules where origin = 'https://shop.example'
    and site_id is null and decision = 'blocked'),'forgetting a lookup connection preserves the browser restriction');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','patch','{"origin":"https://shop.example","label":"Shop again"}'::jsonb))->>'status' = 'applied',
  'owner can reconnect the site');
select life_test.ok((select count(*) from public.life_site_rules) = 1
  and exists(select 1 from public.life_sites s join public.life_site_rules r on (s.user_id,s.id) = (r.user_id,r.site_id)
    where s.id <> :'forgotten_site_id' and s.origin = r.origin and r.decision = 'blocked'),
  'reconnecting links the same restriction to the replacement lookup connection');
set constraints all deferred;
select life_test.denies('update public.life_site_rules set decision = ''allow''');
select life_test.denies('insert into public.life_site_groups(user_id,label) values (life_test.id(''other''),''Wrong owner'')');
select life_test.claim('other');
select life_test.ok((select count(*) from public.life_site_groups) = 0
  and (select count(*) from public.life_site_rules) = 0,'other owner cannot see rules or group');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_site_groups) = 0
  and (select count(*) from public.life_site_rules) = 0,'OAuth cannot see rules or group');
select life_test.denies('select public.life_block_site_rule(null,null,''read'')');
select life_test.denies('select public.life_stop_all()');

reset role;
select life_test.denies(format($sql$
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,
    made_on,signed_by_key_id,signed_statement,device_signature)
    select s.user_id,g.id,s.id,s.origin,%L,'allow','phone',d.id,'fixture policy edit',decode('3006020101020101','hex')
    from public.life_sites s join public.life_site_groups g using (user_id) join public.life_device_keys d using (user_id)
    where d.purpose = 'rules'
$sql$,fixed_class),'23514') from unnest(array['payment','send']) as fixed(fixed_class);

set local role service_role;
select life_test.denies('select * from public.life_site_rules');
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  select user_id,app_device_id,0,'drive','Review the shop',statement_timestamp()+interval '5 minutes'
    from public.life_device_keys where purpose = 'device';
insert into public.life_browser_events(user_id,session_id,kind)
  select user_id,id,'started' from public.life_browser_sessions;

-- Isolate the storage cases from the Stop and retention scenarios below.
savepoint browser_storage;
reset role;
set constraints all immediate;
select id as owner_client_id from public.life_clients where user_id = life_test.id('owner') \gset
select id as other_client_id from public.life_clients where user_id = life_test.id('other') \gset
select life_test.search_grant(life_test.id('owner'))->>'client' as replacement_client_id \gset
select id as owner_scope_session_id from public.life_browser_sessions where user_id = life_test.id('owner') \gset
select id as other_scope_session_id from public.life_browser_sessions where user_id = life_test.id('other') \gset
select g.id as owner_group_id,s.id as owner_site_id from public.life_site_groups g join public.life_sites s using (user_id)
  where g.user_id = life_test.id('owner') \gset

set local role service_role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,client_id,attach_code_hash,attach_expires_at,
  preset,overrides,allow_history,tabs_max,step_budget,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,'drive','Compare two listings',:'owner_client_id',
    decode(repeat('11',32),'hex'),statement_timestamp()+interval '5 minutes','shopping','{"fixture":true}',true,3,6,
    statement_timestamp()+interval '10 minutes')
  returning id as attached_scope_session_id \gset
select life_test.ok(exists(select 1 from public.life_browser_sessions where id = :'attached_scope_session_id'
  and (user_id,client_id) = (life_test.id('owner'),:'owner_client_id'::uuid)
  and state = 'waiting_for_chat' and attach_code_hash = decode(repeat('11',32),'hex')
  and attach_expires_at = started_at + interval '5 minutes' and task = 'Compare two listings'
  and preset = 'shopping' and overrides = '{"fixture":true}'::jsonb and allow_history
  and tabs_max = 3 and step_budget = 6 and steps_used = 0),
  'waiting browser session keeps its client binding, attach deadline and options');
select life_test.denies(format($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,client_id,expires_at)
    values (life_test.id('owner'),%L,0,'drive','Wrong client',%L,statement_timestamp()+interval '10 minutes')
$sql$,:'owner_device_id',:'other_client_id'),'23503');
select life_test.denies(format($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,client_id,attach_code_hash,
    attach_expires_at,expires_at)
    values (life_test.id('owner'),%L,0,'drive','Invalid attach state',%L,decode(repeat('11',%s),'hex'),
      statement_timestamp()+%L::interval,statement_timestamp()+interval '10 minutes')
$sql$,:'owner_device_id',client_id,hash_bytes,deadline),'23514')
from (values (:'owner_client_id',32,'6 minutes'),(:'owner_client_id',32,null),
  (:'owner_client_id',31,'5 minutes'),(null,32,'5 minutes')) as invalid(client_id,hash_bytes,deadline);
select life_test.denies(format('update public.life_browser_sessions set client_id = %L where id = %L',
  :'replacement_client_id',:'attached_scope_session_id'));
update public.life_browser_sessions set state = 'active' where id = :'attached_scope_session_id';
select life_test.ok(exists(select 1 from public.life_browser_sessions where id = :'attached_scope_session_id'
  and state = 'active' and client_id = :'owner_client_id' and attach_code_hash is null and attach_expires_at is null),
  'activating the browser session clears the attach reference and keeps the client');
select life_test.denies(format('update public.life_browser_sessions set state = %L where id = %L',
  'waiting_for_chat',:'attached_scope_session_id'));

insert into public.life_browser_events(user_id,session_id,kind,payload,created_at)
  values (life_test.id('owner'),:'attached_scope_session_id','page','{"page":"listing"}',
    statement_timestamp()-interval '25 hours');
insert into public.life_browser_events(user_id,session_id,seq,kind,payload,created_at)
  values (life_test.id('owner'),:'attached_scope_session_id',2,'owner_message','{"message":"Continue?"}',
    statement_timestamp()-interval '26 hours');
select life_test.denies(format($sql$
  insert into public.life_browser_events(user_id,session_id,seq,kind)
    values (life_test.id('owner'),%L,2,'approval')
$sql$,:'attached_scope_session_id'),'22023');
select life_test.denies(format($sql$
  insert into public.life_browser_events(user_id,session_id,kind,payload)
    values (life_test.id('owner'),%L,'page',jsonb_build_object('oversized',repeat('x',8192)))
$sql$,:'attached_scope_session_id'),'23514');
select life_test.ok((select jsonb_agg(jsonb_build_array(seq,kind,payload) order by seq)
  from public.life_browser_events where session_id = :'attached_scope_session_id') =
  '[[1,"page",{"page":"listing"}],[2,"owner_message",{"message":"Continue?"}]]'::jsonb,
  'browser events retain payloads and drain by sequence even when timestamps are reversed');
reset role;
select lemma_life.purge_browser_history();
select life_test.ok(not exists(select 1 from public.life_browser_events where session_id = :'attached_scope_session_id'),
  'the queue can be fully purged while its session remains');
set local role service_role;
insert into public.life_browser_events(user_id,session_id,kind,payload)
  values (life_test.id('owner'),:'attached_scope_session_id','approval','{"approved":false}');
select life_test.ok((select seq from public.life_browser_events where session_id = :'attached_scope_session_id') = 3,
  'purging old events does not reset their session sequence');

reset role;
select life_test.denies(format($sql$
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,scope,session_id)
    values (life_test.id('owner'),%L,%L,'https://shop.example','read','session',%L)
$sql$,:'owner_group_id',:'owner_site_id',:'other_scope_session_id'),'23503');
select life_test.denies(format($sql$
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,scope,session_id,
    made_on,signed_by_key_id,device_signature)
    values (life_test.id('owner'),%L,%L,'https://shop.example','read','ask-every-time','session',%L,
      'phone',%L,decode('3006020101020101','hex'))
$sql$,:'owner_group_id',:'owner_site_id',:'attached_scope_session_id',:'owner_rules_key_id'),'23514');
select life_test.denies(format($sql$
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,scope,session_id,
    made_on,signed_by_key_id,signed_statement,device_signature)
    values (life_test.id('owner'),%L,%L,'https://shop.example','read','ask-every-time','session',%L,
      'phone',%L,'fixture policy edit',decode('3006020101020101','hex'))
$sql$,:'owner_group_id',:'owner_site_id',:'attached_scope_session_id',(:'owner_registration'::jsonb->>'id')));
insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,scope,session_id,
  made_on,signed_by_key_id,signed_statement,device_signature)
  values (life_test.id('owner'),:'owner_group_id',:'owner_site_id','https://shop.example','read','ask-every-time',
    'session',:'attached_scope_session_id','phone',:'owner_rules_key_id','fixture policy edit',decode('3006020101020101','hex'))
  returning id as signed_scope_rule_id \gset

set local role authenticated;
select life_test.claim('owner');
select public.life_block_site_rule(:'owner_group_id',:'owner_site_id','read',:'owner_scope_session_id');
select life_test.ok((select count(*) from public.life_site_rules where action_class = 'read') = 3
  and exists(select 1 from public.life_site_rules where scope = 'all' and session_id is null and decision = 'blocked')
  and exists(select 1 from public.life_site_rules where scope = 'session' and session_id = :'owner_scope_session_id'
    and decision = 'blocked')
  and exists(select 1 from public.life_site_rules where id = :'signed_scope_rule_id' and scope = 'session'
    and session_id = :'attached_scope_session_id' and decision = 'ask-every-time' and made_on = 'phone'
    and signed_by_key_id = :'owner_rules_key_id' and signed_statement = 'fixture policy edit'
    and device_signature = decode('3006020101020101','hex') and version = 1),
  'persistent and distinct session rules coexist and keep the phone signature evidence');
select public.life_block_site_rule(:'owner_group_id',:'owner_site_id','read',:'attached_scope_session_id');
select life_test.ok(exists(select 1 from public.life_site_rules where id = :'signed_scope_rule_id'
  and decision = 'blocked' and made_on = 'web' and signed_by_key_id is null
  and signed_statement is null and device_signature is null and version = 2)
  and (select count(*) from public.life_site_rules where version = 1) = 2,
  'tightening replaces only the selected session decision and clears its signature evidence');
select public.life_block_site_rule(:'owner_group_id',null,'read',:'owner_scope_session_id');
select life_test.ok(exists(select 1 from public.life_site_rules where scope = 'session'
  and session_id = :'owner_scope_session_id' and site_id is null and origin is null and decision = 'blocked'),
  'a group-wide restriction has its own target within a session');
select life_test.claim('other');
select life_test.ok(not exists(select 1 from public.life_site_rules where scope = 'session')
  and not exists(select 1 from public.life_browser_events where session_id = :'attached_scope_session_id'),
  'another owner cannot read scoped rules or browser queue payloads');
select life_test.claim('owner',true);
select life_test.ok(not exists(select 1 from public.life_site_rules where scope = 'session')
  and not exists(select 1 from public.life_browser_events where session_id = :'attached_scope_session_id'),
  'OAuth cannot read scoped rules or browser queue payloads');
rollback to savepoint browser_storage;
release savepoint browser_storage;

set local role service_role;
insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,
  protocol_version,kind,args,expires_at)
  select user_id,device_id,generation,id,'trace-fixture',1,'act',jsonb_build_object(
    'snapshot_ref',repeat('s',64), 'steps',(select jsonb_agg(jsonb_build_object(
      'kind','fill_text','target_ref',repeat('t',64),'rule_ref',repeat('r',64),'text',repeat(chr(128218),300)))
      from generate_series(1,5))),statement_timestamp()+interval '1 minute'
    from public.life_browser_sessions;
insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,
  protocol_version,kind,args,expires_at)
  select user_id,device_id,generation,id,'fixture-correlation',2,'tab',
    '{"snapshot_ref":"fixture-visible-document","operation":{"kind":"open_tab"}}',statement_timestamp()+interval '1 minute'
    from public.life_browser_sessions;

-- A snapshot can contain 20 fields of 20 choices each, with UTF-8 labels at their wire limit.
with snapshot_command as (
  insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,
    protocol_version,kind,args,expires_at)
    select user_id,device_id,generation,id,'snapshot-fixture',1,'snapshot','{}',statement_timestamp()+interval '1 minute'
    from public.life_browser_sessions where user_id = life_test.id('other')
    returning user_id,id,session_id
), targets as (
  select jsonb_agg(jsonb_build_object('target_ref',repeat('t',62) || lpad(field::text,2,'0'),
    'kind','field','label',repeat(chr(128218),160),'choices',(
      select jsonb_agg(jsonb_build_object('option_ref',repeat('o',62) || lpad(option::text,2,'0'),
        'label',repeat(chr(128218),160))) from generate_series(1,20) option))) as items
  from generate_series(1,20) field
)
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select c.user_id,c.id,'done',jsonb_build_object('kind','snapshot','document',jsonb_build_object(
    'session_id',c.session_id,'snapshot_ref',repeat('s',64),'summary',repeat(chr(128218),160),'targets',t.items))
  from snapshot_command c cross join targets t;
select life_test.ok((select octet_length(payload::text) > 260000 from public.life_device_results),
  'store the largest UTF-8 snapshot accepted by the v1 projection contract');

select life_test.denies(format($sql$
  insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision)
    select user_id,session_id,id,1,%L,%L from public.life_device_commands
$sql$,fixed_class,execution_decision),'23514')
from (values ('order','allowed'),('payment','allowed'),('order','approved'),('payment','approved'))
  as forbidden(fixed_class,execution_decision);
insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision)
  select user_id,session_id,id,1,'order','handed_over' from public.life_device_commands where kind = 'act';
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_browser_sessions) = 1
  and exists(select 1 from public.life_browser_sessions where device_id = :'owner_device_id'
    and device_key_id = (:'owner_registration'::jsonb->>'id')::uuid)
  and (select count(*) from public.life_browser_events) = 1
  and (select count(*) from public.life_browser_steps) = 1,'browser audit owner isolation');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_browser_sessions) = 0
  and (select count(*) from public.life_browser_events) = 0
  and (select count(*) from public.life_browser_steps) = 0,'OAuth cannot read browser audit');
select life_test.claim('owner');

do $$
declare receipt jsonb;
begin
  receipt := public.life_stop_all();
  perform life_test.ok(receipt->>'generation' = '1'
    and (select ended_at from public.life_browser_sessions) = (receipt->>'stopped_at')::timestamptz
    and (select end_reason from public.life_browser_sessions) = 'stopped'
    and (select state from public.life_browser_sessions) = 'ended'
    and (select revoked_at from public.life_grants) = (receipt->>'stopped_at')::timestamptz
    and exists(select 1 from public.life_access_requests where scope = 'life.browser' and decision = 'cancelled'
      and decided_at = (receipt->>'stopped_at')::timestamptz)
    and exists(select 1 from public.life_browser_events where kind = 'stopped')
    and (select count(*) from public.life_device_commands where cancelled_at = (receipt->>'stopped_at')::timestamptz) = 2,
    'Stop ends sessions, records audit and cancels pending device work in one transaction');
  perform life_test.ok(public.life_stop_all() = receipt
    and (select count(*) from public.life_browser_events where kind = 'stopped') = 1,'Stop replay is idempotent');
end
$$;
select life_test.claim('other');
select life_test.ok((select ended_at is null from public.life_browser_sessions)
  and (select revoked_at is null from public.life_grants)
  and exists(select 1 from public.life_access_requests where scope = 'life.browser' and decision = 'pending'),
  'Stop leaves the other session, grant and pending request in place');
set local role service_role;
select life_test.denies($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
    select user_id,app_device_id,0,'drive','Try after Stop',statement_timestamp()+interval '5 minutes'
      from public.life_device_keys where user_id = life_test.id('owner') and purpose = 'device'
$sql$);
select life_test.denies($sql$
  update public.life_browser_sessions set ended_at = null,end_reason = null where user_id = life_test.id('owner')
$sql$);
select life_test.denies($sql$
  update public.life_browser_sessions set state = 'active' where user_id = life_test.id('owner')
$sql$);

reset role;
update public.life_browser_sessions set started_at = statement_timestamp()-interval '1 hour',
    expires_at = statement_timestamp()-interval '55 minutes' where user_id = life_test.id('other');

create temp table retention_sessions (
  id uuid not null default gen_random_uuid(), name text primary key, session_age interval not null, audit_age interval not null
);
insert into retention_sessions(name,session_age,audit_age) values
  ('day-old','25 hours','25 hours'),('month-old','40 days','40 days'),
  ('expired-audit','181 days','181 days'),('late-audit','181 days','179 days');
insert into public.life_browser_sessions(user_id,id,device_id,device_key_id,generation,mode,task,started_at,expires_at,ended_at,end_reason)
  select d.user_id,r.id,d.app_device_id,d.id,0,'drive','Past browser session',
    now()-r.session_age-interval '5 minutes',now()-r.session_age,now()-r.session_age,'done'
  from retention_sessions r cross join public.life_device_keys d where d.user_id = life_test.id('other') and d.purpose = 'device';
insert into public.life_browser_events(user_id,session_id,kind,created_at)
  select life_test.id('other'),id,'ended',now()-session_age from retention_sessions;
insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision,created_at)
  select life_test.id('other'),id,gen_random_uuid(),1,'read','allowed',now()-audit_age from retention_sessions;

select lemma_life.purge_browser_history();
select life_test.ok((select count(*) from public.life_browser_sessions where end_reason = 'expired') = 1,
  'purge closes expired sessions');
select life_test.ok((select count(*) from public.life_browser_events) = 3
  and not exists (select 1 from public.life_browser_events e join retention_sessions r on r.id = e.session_id),
  'events expire after one day even when the session and its audit remain');
select life_test.ok((select array_agg(r.name order by r.name) from public.life_browser_steps a
  join retention_sessions r on r.id = a.session_id) = array['day-old','late-audit','month-old'],
  'step audit survives past 30 days and expires after 180 days');
select life_test.ok((select array_agg(r.name order by r.name) from public.life_browser_sessions s
  join retention_sessions r on r.id = s.id) = array['day-old','late-audit','month-old'],
  'old session rows preserve retained audit, including late audit');

-- An expired session can be cleaned only after the command janitor releases its last result.
savepoint browser_result_retention;
set local role service_role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  values (life_test.id('other'),:'other_device_id',0,'drive','Keep completed work',statement_timestamp()+interval '5 minutes')
  returning id as result_session_id \gset
insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,protocol_version,kind,args,expires_at)
  values (life_test.id('other'),:'other_device_id',0,:'result_session_id','retained-result',1,'snapshot','{}',
    statement_timestamp()+interval '1 minute') returning id as retained_command_id \gset
insert into public.life_device_results(user_id,command_id,outcome,payload)
  values (life_test.id('other'),:'retained_command_id','done','{}');
reset role;
update public.life_device_commands set issued_at = now()-interval '40 days 1 minute', expires_at = now()-interval '40 days'
  where id = :'retained_command_id';
update public.life_browser_sessions set started_at = now()-interval '40 days 5 minutes', expires_at = now()-interval '40 days',
  ended_at = now()-interval '40 days', end_reason = 'done' where id = :'result_session_id';
select lemma_life.purge_device_commands();
select lemma_life.purge_browser_history();
select life_test.ok(exists(select 1 from public.life_browser_sessions where id = :'result_session_id')
  and exists(select 1 from public.life_device_results where command_id = :'retained_command_id'),
  'the browser janitor preserves a younger result and its command and session parents');
update public.life_device_results set completed_at = now()-interval '2 days' where command_id = :'retained_command_id';
select lemma_life.purge_device_commands();
select lemma_life.purge_browser_history();
select life_test.ok(not exists(select 1 from public.life_browser_sessions where id = :'result_session_id')
  and not exists(select 1 from public.life_device_commands where id = :'retained_command_id'),
  'the command and session parents expire after their last result is purged');
rollback to savepoint browser_result_retention;
release savepoint browser_result_retention;

set local role service_role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  values (life_test.id('other'),:'other_device_id',0,'drive','Open while keys are valid',statement_timestamp()+interval '5 minutes')
  returning id as revoke_session_id \gset
insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,protocol_version,kind,args,expires_at)
  values (life_test.id('other'),:'other_device_id',0,:'revoke_session_id','revoke-fixture',1,'snapshot','{}',
    statement_timestamp()+interval '1 minute');

set local role authenticated;
select life_test.claim('owner');
select life_test.denies(format('select public.life_revoke_device_keys(%L)',:'other_device_id'));
select life_test.claim('other',true);
select life_test.denies(format('select public.life_revoke_device_keys(%L)',:'other_device_id'));
select life_test.claim('other');
select public.life_revoke_device_keys(:'other_device_id');
select life_test.ok((select count(*) from public.life_device_keys where app_device_id = :'other_device_id' and revoked_at is not null) = 2
  and exists(select 1 from public.life_browser_sessions where id = :'revoke_session_id' and ended_at is not null)
  and exists(select 1 from public.life_device_commands where correlation_id = 'revoke-fixture' and cancelled_at is not null),
  'the owner revokes both phone key purposes, ends its browser session and cancels its queued command');
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_device_keys where app_device_id = :'owner_device_id' and revoked_at is null) = 2,
  'device revocation leaves the other owner''s keys active');

set local role service_role;
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    values (life_test.id('other'),%L,0,'before-enrollment',1,'attach','{}',statement_timestamp()+interval '1 minute')
$sql$,:'other_device_id'));
set local role authenticated;
select life_test.claim('other');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'other_device_id','device',:'a5_public_key'),'23505');
select public.life_register_device_key(:'other_device_id','device',:'replacement_public_key') as replacement_registration \gset
select life_test.ok(:'replacement_registration'::jsonb @> jsonb_build_object(
    'device_id',:'other_device_id','key_id','2783af55f8c4e7c8a50a8b1bc42755a9457bf83a7c773c4b953f7f79e3470a7b')
  and :'replacement_registration'::jsonb->>'id' <> :'other_registration'::jsonb->>'id',
  'the same phone can enroll a distinct device key after owner revocation');
set local role service_role;
insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
  values (life_test.id('other'),:'other_device_id',0,'new-key-fixture',1,'attach','{}',statement_timestamp()+interval '1 minute')
  returning device_key_id as new_command_key_id \gset
select life_test.ok(:'new_command_key_id' = (:'replacement_registration'::jsonb->>'id'),
  'new commands keep the A5 phone identifier and bind to the replacement signing key');
rollback;
\echo OS-L17 browser RLS, prohibited steps, Stop, retention and device revocation passed
