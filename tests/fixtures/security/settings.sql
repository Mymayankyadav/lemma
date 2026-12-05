insert into life_test.owners(id,name) values ('11111111-1111-4111-8111-111111111111','security-fixture');
insert into auth.users select id from life_test.owners where name = 'security-fixture';
insert into auth.sessions(id,user_id) select session_id,id from life_test.owners where name = 'security-fixture';
create table life_test.security_chat as
  select life_test.id('security-fixture') as owner,life_test.search_grant(life_test.id('security-fixture')) as chat;
grant select on life_test.security_chat to authenticated;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner,'99000000-0000-4000-8000-000000000001',:'a5_public_key','android','Example Android'
  from life_test.security_chat;
begin;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_register_device_key('99000000-0000-4000-8000-000000000001','device',:'a5_public_key');
commit;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at)
  select owner,'99000000-0000-4000-8000-000000000002','99000000-0000-4000-8000-000000000001',0,'drive','Read the sample',
    now()+interval '12 minutes' from life_test.security_chat;

-- All call kinds share the same root receipt relation, including scopes and
-- action detail from older installations that have no call-detail record.
do $$
declare
  actor public.life_clients;
  t record;
begin
  select c.* into actor from public.life_clients c join life_test.security_chat f on c.user_id = f.owner;
  for t in select * from (values ('life_context',null,'served'),('life_search',null,'served'),('life_get',null,'served'),
    ('propose',null,'served'),('access','status','served'),('access','drive','waiting_for_owner'),
    ('browser_read','snapshot','served'),('browser_act',null,'paused'),('lookup',null,'served')) calls(tool,op,outcome)
  loop
    perform lemma_life.mcp_receipt(actor,gen_random_uuid(),'life.items.read',null,t.tool,t.op,t.outcome);
  end loop;
end $$;
