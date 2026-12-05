insert into public.life_site_groups(user_id,id,label)
  select owner,'99000000-0000-4000-8000-000000000003','Commerce' from life_test.security_chat;
insert into public.life_sites(user_id,id,origin,label)
  select owner,'99000000-0000-4000-8000-000000000004','https://catalogue.invalid','Catalogue' from life_test.security_chat;
insert into public.life_site_rules(user_id,group_id,site_id,origin,action_class,decision,signed_by_key_id)
  select owner,'99000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000004',
    'https://catalogue.invalid','navigate','allow','99000000-0000-4000-8000-000000000001'
  from life_test.security_chat;
