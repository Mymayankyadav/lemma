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
select public.life_register_device_key(:'owner_device_id','rules',:'rules_public_key',repeat('a',64));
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
  insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,signed_by_key_id)
    select s.user_id,g.id,s.id,s.origin,%L,'allow',d.id
    from public.life_sites s join public.life_site_groups g using (user_id) join public.life_device_keys d using (user_id)
    where d.purpose = 'rules'
$sql$,fixed_class),'23514') from unnest(array['payment','send']) as fixed(fixed_class);

set local role service_role;
select life_test.denies('select * from public.life_site_rules');
insert into public.life_browser_sessions(user_id,device_id,generation,mode,expires_at)
  select user_id,app_device_id,0,'drive',statement_timestamp()+interval '5 minutes'
    from public.life_device_keys where purpose = 'device';
insert into public.life_browser_events(user_id,session_id,kind)
  select user_id,id,'started' from public.life_browser_sessions;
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
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,expires_at)
    select user_id,app_device_id,0,'drive',statement_timestamp()+interval '5 minutes'
      from public.life_device_keys where user_id = life_test.id('owner') and purpose = 'device'
$sql$);
select life_test.denies($sql$
  update public.life_browser_sessions set ended_at = null,end_reason = null where user_id = life_test.id('owner')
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
insert into public.life_browser_sessions(user_id,id,device_id,device_key_id,generation,mode,started_at,expires_at,ended_at,end_reason)
  select d.user_id,r.id,d.app_device_id,d.id,0,'drive',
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

set local role service_role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,expires_at)
  values (life_test.id('other'),:'other_device_id',0,'drive',statement_timestamp()+interval '5 minutes')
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
