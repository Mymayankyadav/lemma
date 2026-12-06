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

savepoint site_group_membership;
insert into public.life_site_groups(user_id,label,sites)
  values (life_test.id('owner'),'Catalogs',array['https://initial.example']) returning id as catalog_group_id \gset
update public.life_site_groups set sites = array['https://catalog.example'] where id = :'catalog_group_id';
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sites',
  'operation','save','patch','{"origin":"https://catalog.example","label":"Catalog"}'::jsonb))->>'status' = 'applied',
  'the owner can save a site that is already in a group');
select public.life_block_site_rule(:'catalog_group_id',null,'read');
select life_test.ok(exists(select 1 from public.life_site_groups g
    join public.life_sites s on s.user_id = g.user_id and s.origin = any(g.sites)
    join public.life_site_rules r on (r.user_id,r.group_id) = (g.user_id,g.id)
    where g.id = :'catalog_group_id' and s.origin = 'https://catalog.example'
      and r.origin is null and r.action_class = 'read' and r.decision = 'blocked')
  and not exists(select 1 from public.life_site_rules where origin = 'https://catalog.example'),
  'a site with no site override inherits its group restriction by origin');
update public.life_site_groups set sites = sites || 'https://second.example'::text where id = :'catalog_group_id';
select life_test.denies(format('update public.life_site_groups set sites = %L where id = %L',
  '{https://second.example}',:'catalog_group_id'));
select life_test.denies(format('update public.life_site_groups set sites = %L where id = %L',
  '{https://catalog.example,https://second.example/path}',:'catalog_group_id'),'23514');
select life_test.denies(format('update public.life_site_groups set sites = %L where id = %L',
  '{https://catalog.example,https://catalog.example}',:'catalog_group_id'),'23514');
insert into public.life_site_groups(user_id,label,sites)
  values (life_test.id('owner'),'Read-only candidates',array['https://first.example','https://second.example'])
  returning id as allow_group_id \gset

reset role;
insert into public.life_site_rules(user_id,group_id,action_class,decision,made_on,signed_by_key_id,
  signed_statement,device_signature)
  select life_test.id('owner'),group_id,'navigate','allow','phone',:'owner_rules_key_id',
    'fixture group policy edit',decode('3006020101020101','hex')
  from unnest(array[:'catalog_group_id'::uuid,:'allow_group_id'::uuid]) as groups(group_id);
set local role authenticated;
select life_test.claim('owner');
select life_test.denies(format('update public.life_site_groups set sites = %L where id = %L',
  '{https://catalog.example,https://second.example,https://third.example}',:'catalog_group_id'));
update public.life_site_groups set sites = array['https://second.example'] where id = :'allow_group_id';
select life_test.ok((select sites = array['https://second.example'] from public.life_site_groups where id = :'allow_group_id'),
  'a web membership edit can remove a site from a group that only grants allowances');
select life_test.claim('other');
with changed as (
  update public.life_site_groups set sites = '{}' where id = :'catalog_group_id' returning id
)
select life_test.ok(not exists (select 1 from changed)
  and not exists (select 1 from public.life_site_groups where id = :'catalog_group_id'),
  'another owner cannot read or edit a site group membership');
select life_test.claim('owner',true);
with changed as (
  update public.life_site_groups set sites = '{}' where id = :'catalog_group_id' returning id
)
select life_test.ok(not exists (select 1 from changed)
  and not exists (select 1 from public.life_site_groups where id = :'catalog_group_id'),
  'OAuth cannot read or edit a site group membership');
rollback to savepoint site_group_membership;
release savepoint site_group_membership;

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
with requests as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,
    created_at,deadline_at,decision,decided_at)
  select life_test.id('owner'),client_id::uuid,scope,600,0,statement_timestamp(),
    statement_timestamp()+interval '5 minutes','approved',statement_timestamp()
  from (values (:'owner_client_id','life.browser'),(:'replacement_client_id','life.browser'),
    (:'owner_client_id','life.watch')) grants(client_id,scope)
  returning user_id,client_id,id,scope,generation
)
insert into public.life_grants(user_id,client_id,request_id,scope,generation,issued_at,expires_at)
  select user_id,client_id,id,scope,generation,statement_timestamp(),statement_timestamp()+interval '10 minutes'
  from requests;
select id as matching_grant_id from public.life_grants where client_id = :'owner_client_id' and scope = 'life.browser' \gset
select id as mismatched_grant_id from public.life_grants where client_id = :'replacement_client_id' and scope = 'life.browser' \gset
select id as watch_grant_id from public.life_grants where client_id = :'owner_client_id' and scope = 'life.watch' \gset

set local role service_role;
savepoint session_lifetimes;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  select life_test.id('owner'),:'owner_device_id',0,mode,'Duration fixture',
    statement_timestamp()+make_interval(mins => minutes)
  from (values ('drive',30),('drive',60),('lookup',60),('watch',90)) durations(mode,minutes);
select life_test.denies(format($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  values (life_test.id('owner'),%L,0,'drive','Over the limit',statement_timestamp()+interval '61 minutes')
$sql$,:'owner_device_id'),'23514');
rollback to savepoint session_lifetimes;
release savepoint session_lifetimes;

insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,preset,overrides,
  allow_history,tabs_max,step_budget,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,'drive','Compare two listings','shopping','{"fixture":true}',true,3,6,
    statement_timestamp()+interval '10 minutes')
  returning id as attached_scope_session_id \gset
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),%L,0,%L,%L,'unbound-session-grant',1,'snapshot','{}',statement_timestamp()+interval '1 minute')
$sql$,:'owner_device_id',:'attached_scope_session_id',:'matching_grant_id'));
insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
  protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,:'attached_scope_session_id',null,
    'owner-local-session',1,'snapshot','{}',statement_timestamp()+interval '1 minute'),
    (life_test.id('owner'),:'owner_device_id',0,null,:'matching_grant_id',
    'sessionless-attach',1,'attach','{}',statement_timestamp()+interval '1 minute');
update public.life_browser_sessions set client_id = :'owner_client_id', attach_code_hash = decode(repeat('11',32),'hex'),
  attach_expires_at = started_at + interval '5 minutes' where id = :'attached_scope_session_id';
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
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),%L,0,%L,%L,'wrong-client-grant',1,'snapshot','{}',statement_timestamp()+interval '1 minute')
$sql$,:'owner_device_id',:'attached_scope_session_id',:'mismatched_grant_id'));
insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
  protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,:'attached_scope_session_id',:'matching_grant_id',
    'session-client-grant',1,'snapshot','{}',statement_timestamp()+interval '1 minute');
select life_test.ok(exists(select 1 from public.life_device_commands where session_id = :'attached_scope_session_id'
  and grant_id = :'matching_grant_id'),'a browser command can bind to the attached session client''s grant');
insert into public.life_browser_sessions(user_id,device_id,generation,mode,client_id,task,state,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,'watch',:'owner_client_id','Watch the shop','active',
    statement_timestamp()+interval '10 minutes') returning id as watch_session_id \gset
insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
  protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,:'watch_session_id',:'watch_grant_id',
    'watch-client-grant',1,'snapshot','{}',statement_timestamp()+interval '1 minute');
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),%L,0,%L,%L,'watch-grant-on-drive',1,'snapshot','{}',statement_timestamp()+interval '1 minute')
$sql$,:'owner_device_id',:'attached_scope_session_id',:'watch_grant_id'));

savepoint lookup_command_contract;
reset role;
with requests as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,
    created_at,deadline_at,decision,decided_at)
  select life_test.id('owner'),client_id,'life.lookup',600,0,statement_timestamp(),
    statement_timestamp()+interval '5 minutes','approved',statement_timestamp()
  from unnest(array[:'owner_client_id'::uuid,:'replacement_client_id'::uuid]) clients(client_id)
  returning user_id,client_id,id,scope,generation
)
insert into public.life_grants(user_id,client_id,request_id,scope,generation,issued_at,expires_at)
  select user_id,client_id,id,scope,generation,statement_timestamp(),statement_timestamp()+interval '10 minutes'
  from requests;
select id as lookup_grant_id from public.life_grants where client_id = :'owner_client_id' and scope = 'life.lookup' \gset
select id as wrong_lookup_grant_id from public.life_grants
  where client_id = :'replacement_client_id' and scope = 'life.lookup' \gset

set local role service_role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,client_id,task,state,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,'lookup',:'owner_client_id','Read a connected source','active',
    statement_timestamp()+interval '90 seconds')
  returning id as lookup_session_id,started_at as lookup_started_at,expires_at as lookup_expires_at \gset
insert into public.life_device_commands(user_id,id,device_id,generation,session_id,grant_id,correlation_id,
  protocol_version,kind,args,issued_at,expires_at)
  values (life_test.id('owner'),:'lookup_session_id',:'owner_device_id',0,:'lookup_session_id',:'lookup_grant_id',
    :'lookup_session_id',2,'lookup',jsonb_build_object('recipe_id','fixture-recipe','inputs','[]'::jsonb,
      'task_ref',:'lookup_session_id'::uuid),:'lookup_started_at',:'lookup_expires_at');
select life_test.ok(exists(select 1 from public.life_device_commands where user_id = life_test.id('owner')
  and id = :'lookup_session_id' and session_id = :'lookup_session_id' and grant_id = :'lookup_grant_id'
  and protocol_version = 2 and kind = 'lookup' and status = 'queued'),
  'a version 2 lookup command is queued for an active client-bound lookup session');
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),%L,0,%L,%L,'invalid-lookup-command',%s,%L,'{}',%L)
$sql$,:'owner_device_id',session_id,grant_id,protocol_version,kind,:'lookup_expires_at'),expected)
from (values
  (:'lookup_session_id',:'lookup_grant_id',1,'lookup','23514'),
  (:'attached_scope_session_id',:'matching_grant_id',2,'snapshot','23514'),
  (:'lookup_session_id',:'lookup_grant_id',3,'lookup','23514'),
  (:'lookup_session_id',:'wrong_lookup_grant_id',2,'lookup','42501'),
  (:'lookup_session_id',null,2,'lookup','42501'),
  (:'lookup_session_id',:'matching_grant_id',2,'lookup','42501'),
  (:'attached_scope_session_id',:'lookup_grant_id',2,'lookup','42501'),
  (:'attached_scope_session_id',:'lookup_grant_id',1,'snapshot','42501'),
  (:'lookup_session_id',:'matching_grant_id',1,'snapshot','42501')
) as invalid(session_id,grant_id,protocol_version,kind,expected);
update public.life_browser_sessions set state = 'paused' where id = :'lookup_session_id';
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,session_id,grant_id,correlation_id,
    protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),%L,0,%L,%L,'paused-lookup-command',2,'lookup','{}',%L)
$sql$,:'owner_device_id',:'lookup_session_id',:'lookup_grant_id',:'lookup_expires_at'));
select life_test.denies(format('update public.life_device_commands set status = ''claimed'' where id = %L',
  :'lookup_session_id'));
update public.life_browser_sessions set state = 'active' where id = :'lookup_session_id';
update public.life_device_commands set status = 'claimed' where id = :'lookup_session_id';
select life_test.ok(exists(select 1 from public.life_device_commands where id = :'lookup_session_id'
  and status = 'claimed' and version = 2),'an active lookup session can claim its command');
rollback to savepoint lookup_command_contract;
release savepoint lookup_command_contract;

savepoint ended_session_claim;
update public.life_browser_sessions set ended_at = clock_timestamp(),end_reason = 'owner'
  where id = :'attached_scope_session_id';
select life_test.denies(format($sql$
  update public.life_device_commands set status = 'claimed'
  where session_id = %L and correlation_id = 'session-client-grant'
$sql$,:'attached_scope_session_id'));
rollback to savepoint ended_session_claim;
release savepoint ended_session_claim;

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

savepoint redacted_step_journal;
insert into public.life_device_commands(user_id,device_id,generation,session_id,correlation_id,
  protocol_version,kind,args,expires_at)
  select user_id,device_id,generation,id,'journal-command',1,'act',
    '{"snapshot_ref":"fixture-screen","steps":[{"kind":"scroll","direction":"down","viewport_steps":2},
      {"kind":"fill_text","target_ref":"fixture-field","text":"transient fill fixture"}]}',
    statement_timestamp()+interval '1 minute'
  from public.life_browser_sessions where user_id = life_test.id('owner')
  returning id as journal_command_id,session_id as journal_session_id \gset
insert into public.life_browser_steps(user_id,session_id,command_id,position,step_kind,step,
  action_class,decision,rule_source,requests_held,requests_blocked)
  values (life_test.id('owner'),:'journal_session_id',:'journal_command_id',1,'scroll',
    '{"kind":"scroll","direction":"down","viewport_steps":2}',null,'applied','group',3,1),
    (life_test.id('owner'),:'journal_session_id',:'journal_command_id',2,'fill_text',
    '{"kind":"fill_text"}',null,'refused','fixed',0,2);
select life_test.denies(format($sql$
  insert into public.life_browser_steps(user_id,session_id,command_id,position,step_kind,step,decision,rule_source)
    values (life_test.id('owner'),%L,%L,3,%L,%L,'blocked','fixed')
$sql$,:'journal_session_id',:'journal_command_id',step_kind,description),'23514')
from (values ('fill_text','{"kind":"fill_text","text":"transient fill fixture"}'),
  ('scroll','{"kind":"scroll","direction":"down","page_text":"private fixture"}'),
  ('scroll','{"kind":"scroll","direction":"unknown"}'),
  ('click','{"kind":"select"}')) as unredacted(step_kind,description);
insert into public.life_device_results(user_id,command_id,outcome,payload)
  values (life_test.id('owner'),:'journal_command_id','done','{}');
reset role;
update public.life_device_commands set issued_at = now()-interval '2 minutes', expires_at = now()-interval '1 minute'
  where id = :'journal_command_id';
select lemma_life.purge_device_commands();
select life_test.ok((select args = '{}'::jsonb from public.life_device_commands where id = :'journal_command_id'),
  'the command janitor clears retained arguments before the journal is read');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_browser_steps where command_id = :'journal_command_id') = 2
  and exists(select 1 from public.life_browser_steps where command_id = :'journal_command_id' and position = 1
    and action_class is null and step_kind = 'scroll' and step = '{"kind":"scroll","direction":"down","viewport_steps":2}'
    and decision = 'applied' and rule_source = 'group' and requests_held = 3 and requests_blocked = 1)
  and exists(select 1 from public.life_browser_steps where command_id = :'journal_command_id' and position = 2
    and action_class is null and step_kind = 'fill_text' and step = '{"kind":"fill_text"}'
    and decision = 'refused' and rule_source = 'fixed' and requests_held = 0 and requests_blocked = 2),
  'the redacted step, outcome and network provenance survive command argument cleanup');
rollback to savepoint redacted_step_journal;
release savepoint redacted_step_journal;

select life_test.denies(format($sql$
  insert into public.life_browser_steps(user_id,session_id,command_id,position,step_kind,step,action_class,decision,rule_source)
    select user_id,session_id,id,1,'fill_text','{"kind":"fill_text"}',%L,%L,'fixed' from public.life_device_commands
$sql$,fixed_class,execution_decision),'23514')
from (values ('order','allowed'),('payment','allowed'),('order','approved'),('payment','approved'),
  ('order','applied'),('payment','applied'))
  as forbidden(fixed_class,execution_decision);
insert into public.life_browser_steps(user_id,session_id,command_id,position,step_kind,step,action_class,decision,rule_source)
  select user_id,session_id,id,1,'fill_text','{"kind":"fill_text"}','order','handed_over','fixed'
  from public.life_device_commands where kind = 'act';
insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
  values (life_test.id('owner'),:'owner_device_id',0,'failed-before-stop',1,'attach','{}',
    statement_timestamp()+interval '1 minute');
update public.life_device_commands set status = 'failed' where correlation_id = 'failed-before-stop';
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
    and (select count(*) from public.life_device_commands where cancelled_at = (receipt->>'stopped_at')::timestamptz
      and status = 'cancelled' and version = 2) = 2,
    'Stop ends sessions, records audit and cancels pending device work in one transaction');
  perform life_test.ok(public.life_stop_all() = receipt
    and (select count(*) from public.life_browser_events where kind = 'stopped') = 1,'Stop replay is idempotent');
  perform life_test.ok(exists(select 1 from public.life_device_commands c where c.correlation_id = 'failed-before-stop'
    and c.status = 'failed' and c.version = 2 and c.cancelled_at is null
    and not exists(select 1 from public.life_device_results r where (r.user_id,r.command_id) = (c.user_id,c.id))),
    'Stop preserves a failed command without a result while cancelling pending work');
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
insert into public.life_browser_steps(user_id,session_id,command_id,position,step_kind,step,action_class,decision,rule_source,created_at)
  select life_test.id('other'),id,gen_random_uuid(),1,'click','{"kind":"click"}','read','allowed','default',now()-audit_age
  from retention_sessions;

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
    statement_timestamp()+interval '1 minute'),
    (life_test.id('other'),:'other_device_id',0,:'revoke_session_id','failed-before-revoke',1,'snapshot','{}',
    statement_timestamp()+interval '1 minute');
update public.life_device_commands set status = 'failed' where correlation_id = 'failed-before-revoke';

set local role authenticated;
select life_test.claim('owner');
select life_test.denies(format('select public.life_revoke_device_keys(%L)',:'other_device_id'));
select life_test.claim('other',true);
select life_test.denies(format('select public.life_revoke_device_keys(%L)',:'other_device_id'));
select life_test.claim('other');
select public.life_revoke_device_keys(:'other_device_id');
select life_test.ok((select count(*) from public.life_device_keys where app_device_id = :'other_device_id' and revoked_at is not null) = 2
  and exists(select 1 from public.life_browser_sessions where id = :'revoke_session_id' and ended_at is not null)
  and exists(select 1 from public.life_device_commands where correlation_id = 'revoke-fixture' and cancelled_at is not null
    and status = 'cancelled' and version = 2),
  'the owner revokes both phone key purposes, ends its browser session and cancels its queued command');
select life_test.ok(exists(select 1 from public.life_device_commands c where c.correlation_id = 'failed-before-revoke'
  and c.status = 'failed' and c.version = 2 and c.cancelled_at is null
  and not exists(select 1 from public.life_device_results r where (r.user_id,r.command_id) = (c.user_id,c.id))),
  'device revocation preserves a failed command without a result');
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
