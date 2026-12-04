begin;
set local role authenticated;
select life_test.claim('owner');
create temp table activity_test(notification jsonb, mail jsonb, operation_id uuid);
insert into activity_test values (jsonb_build_object(
  'operationId',gen_random_uuid(),'resource','life_activity_items','operation','save',
  'patch',jsonb_build_object('kind','order','dedupe_key','shop.example:order-42','title','Order on its way')
),jsonb_build_object(
  'operationId',gen_random_uuid(),'resource','life_mail_messages','operation','save',
  'patch',jsonb_build_object('message_key','mail-1','dedupe_key','shop.example:order-42','subject','Order confirmed')
),gen_random_uuid());
select life_test.ok((public.life_command(notification)->>'status') = 'applied','notification command') from activity_test;
select life_test.ok((public.life_command(mail)->>'status') = 'applied','mail command') from activity_test;
select life_test.ok((select count(*) from public.life_activity_items) = 1
  and (select count(*) from public.life_activity_items a join public.life_mail_messages m using (user_id,dedupe_key)) = 1
  and exists(select 1 from public.life_activity_items where title = 'Order on its way'),'notification and mail merge on owner/key');
select life_test.ok(public.life_command(notification) = public.life_command(notification),'same command replays receipt') from activity_test;
select life_test.ok((public.life_command(notification ||
  jsonb_build_object('patch',(notification->'patch') || '{"title":"Different"}')) ->> 'status') = 'conflict',
  'operation id reused with different payload is refused') from activity_test;
select life_test.ok((select count(*) from public.command_receipts
  where trusted_writer_version = 1 and user_id = life_test.id('owner') and resource in ('life_activity_items','life_mail_messages')) = 2,
  'trusted receipts recorded once');
select life_test.ok((public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sources','operation','save','patch','{"kind":"manual","label":"My sources"}'::jsonb))->>'status') = 'applied'
  and (public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sites','operation','save','patch','{"origin":"https://shop.example","label":"Shop"}'::jsonb))->>'status') = 'applied',
  'owner saves source and site with receipts');
select life_test.denies('update public.life_sources set enabled=true');
select life_test.denies('delete from public.life_mail_messages');

select life_test.claim('other');
select life_test.ok((select count(*) from public.life_activity_items) = 0
  and (select count(*) from public.life_mail_messages) = 0
  and (select count(*) from public.life_sources) = 0
  and (select count(*) from public.life_sites) = 0,'other owner cannot see any of the four tables');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_activity_items) = 0,'OAuth cannot read owner activity');
select life_test.denies('select public.life_command(notification) from activity_test');

reset role;
insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
  values (life_test.id('owner'),'expired','note','Expired',statement_timestamp()-interval '2 days',statement_timestamp()-interval '1 day');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'expired'),'expired activity is hidden');
reset role;
select lemma_life.purge_expired_data();
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'expired'),'expired activity is purged');
rollback;
\echo OS-L7 activity, mail, expiry, receipts and RLS passed
