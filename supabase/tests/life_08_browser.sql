begin;
insert into public.life_policy(user_id,enabled) select id,true from life_test.owners;
insert into public.life_device_keys(user_id,label,public_key)
  select id,'Phone',decode(repeat('72',32),'hex') from life_test.owners;
insert into public.life_sites(user_id,origin,label) select id,'https://shop.example','Shop' from life_test.owners;

set local role authenticated;
select life_test.claim('owner');
insert into public.life_site_groups(user_id,label) values (life_test.id('owner'),'Shopping');
select public.life_block_site_rule(g.id,s.id,'read') from public.life_site_groups g join public.life_sites s using(user_id);
select life_test.ok((select decision from public.life_site_rules) = 'blocked','first-party owner tightens a site rule');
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

set local role service_role;
select life_test.denies('select * from public.life_site_rules');
insert into public.life_browser_sessions(user_id,device_id,generation,mode,expires_at)
  select user_id,id,0,'drive',statement_timestamp()+interval '5 minutes' from public.life_device_keys;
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

select life_test.denies($sql$
  insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision)
    select user_id,session_id,id,1,'order','allowed' from public.life_device_commands
$sql$,'23514');
select life_test.denies($sql$
  insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision)
    select user_id,session_id,id,1,'payment','allowed' from public.life_device_commands
$sql$,'23514');
insert into public.life_browser_steps(user_id,session_id,command_id,position,action_class,decision)
  select user_id,session_id,id,1,'order','handed_over' from public.life_device_commands where kind = 'act';
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_browser_sessions) = 1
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
    and exists(select 1 from public.life_browser_events where kind = 'stopped')
    and (select count(*) from public.life_device_commands where cancelled_at = (receipt->>'stopped_at')::timestamptz) = 2,
    'Stop ends sessions, records audit and cancels pending device work in one transaction');
  perform life_test.ok(public.life_stop_all() = receipt
    and (select count(*) from public.life_browser_events where kind = 'stopped') = 1,'Stop replay is idempotent');
end
$$;
select life_test.claim('other');
select life_test.ok((select ended_at is null from public.life_browser_sessions),'Stop leaves the other owner running');
set local role service_role;
select life_test.denies($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,expires_at)
    select user_id,id,0,'drive',statement_timestamp()+interval '5 minutes'
      from public.life_device_keys where user_id = life_test.id('owner')
$sql$);
select life_test.denies($sql$
  update public.life_browser_sessions set ended_at = null,end_reason = null where user_id = life_test.id('owner')
$sql$);

reset role;
update public.life_browser_sessions set started_at = statement_timestamp()-interval '1 hour',
    expires_at = statement_timestamp()-interval '55 minutes' where user_id = life_test.id('other');
update public.life_browser_sessions set started_at = statement_timestamp()-interval '31 days',
    expires_at = statement_timestamp()-interval '31 days'+interval '5 minutes' where user_id = life_test.id('owner');
select lemma_life.purge_browser_history();
select life_test.ok((select count(*) from public.life_browser_sessions) = 1
  and (select end_reason from public.life_browser_sessions) = 'expired'
  and (select count(*) from public.life_browser_events) = 1
  and (select count(*) from public.life_browser_steps) = 1
  and (select count(*) from public.life_device_commands) = 3,'purge expires sessions and removes old audit rows');
rollback;
\echo OS-L17 browser RLS, prohibited steps, Stop and retention passed
