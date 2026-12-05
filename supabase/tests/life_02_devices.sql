begin;
insert into public.life_policy(user_id,enabled) select id,true from life_test.owners;
insert into public.life_device_keys(user_id,label,public_key)
  select id,'Phone',decode(repeat('42',32),'hex') from life_test.owners;
set local role service_role;
insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
  select user_id,id,0,'trace-fixture',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
    from public.life_device_keys;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select user_id,id,'refused','{}' from public.life_device_commands;
select life_test.denies($sql$
  insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,id,9,'trace-fixture',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
      from public.life_device_keys
$sql$);
select life_test.denies($sql$
  insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,id,0,'bad ref',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
      from public.life_device_keys
$sql$,'23514');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_device_keys) = 1
  and (select correlation_id from public.life_device_commands) = 'trace-fixture'
  and (select count(*) from public.life_device_results) = 1,'owner isolation on all device tables');
select life_test.denies('update public.life_device_keys set revoked_at = now()');
select life_test.denies('delete from public.life_device_commands');
select life_test.denies('delete from public.life_device_results');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_device_keys) = 0
  and (select count(*) from public.life_device_commands) = 0
  and (select count(*) from public.life_device_results) = 0,'OAuth refusal on all device tables');
set local role anon;
select life_test.denies('select * from public.life_device_commands');
reset role;
update public.life_device_commands set issued_at = statement_timestamp()-interval '2 minutes',
  expires_at = statement_timestamp()-interval '1 minute' where user_id = life_test.id('owner');
select lemma_life.purge_device_commands();
select life_test.ok((select count(*) from public.life_device_commands) = 1
  and (select count(*) from public.life_device_results) = 1,'purge expires commands and cascades results');
rollback;
\echo OS-L17 device RLS and expiry passed
