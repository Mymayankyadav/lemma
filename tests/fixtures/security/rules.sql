insert into public.life_site_groups(user_id,id,label,sites)
  select owner,'99000000-0000-4000-8000-000000000003','Commerce',array['https://catalogue.invalid'] from life_test.security_chat;
insert into public.life_sites(user_id,id,origin,label)
  select owner,'99000000-0000-4000-8000-000000000004','https://catalogue.invalid','Catalogue' from life_test.security_chat;
begin;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_register_device_key('99000000-0000-4000-8000-000000000001','rules',:'rules_public_key',repeat('d',64));
commit;
insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,made_on,signed_statement,device_signature,signed_by_key_id)
  select owner,'99000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000004',
    'https://catalogue.invalid','navigate','allow','phone','fixture phone statement',decode('3006020101020102','hex'),
    (select id from public.life_device_keys where (user_id,app_device_id,purpose) =
      (owner,'99000000-0000-4000-8000-000000000001','rules'))
  from life_test.security_chat;
