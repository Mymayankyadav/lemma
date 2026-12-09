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

do $$
declare
  activity_id uuid;
  indexed_mail public.life_mail_messages%rowtype;
  delete_activity jsonb;
  delete_mail jsonb;
  receipt jsonb;
begin
  select id into strict activity_id from public.life_activity_items where dedupe_key = 'shop.example:order-42';
  select * into strict indexed_mail from public.life_mail_messages where message_key = 'mail-1';

  delete_activity := jsonb_build_object('operationId',gen_random_uuid(),'resource','life_activity_items',
    'operation','delete','id',activity_id);
  receipt := public.life_command(delete_activity);
  perform life_test.ok(receipt->>'status' = 'applied' and receipt->>'id' = activity_id::text
    and not exists(select 1 from public.life_activity_items where id = activity_id),
    'activity deletion applies to the requested activity');
  perform life_test.ok(exists(select 1 from public.life_mail_messages where id = indexed_mail.id
    and dedupe_key = indexed_mail.dedupe_key and expires_at = indexed_mail.expires_at),
    'activity deletion preserves linked mail and its expiry');
  perform life_test.ok(public.life_command(delete_activity) = receipt,'activity deletion replays its receipt');

  delete_mail := jsonb_build_object('operationId',gen_random_uuid(),'resource','life_mail_messages',
    'operation','delete','id',indexed_mail.id);
  receipt := public.life_command(delete_mail);
  perform life_test.ok(receipt->>'status' = 'applied' and receipt->>'id' = indexed_mail.id::text
    and not exists(select 1 from public.life_mail_messages where id = indexed_mail.id),
    'the owner can explicitly delete the retained mail entry');
end
$$;

do $$
declare
  observed_at timestamptz := transaction_timestamp();
  item_key text;
  notification jsonb;
  mail jsonb;
begin
  foreach item_key in array array['notification-first','mail-first'] loop
    notification := jsonb_build_object('operationId',gen_random_uuid(),'resource','life_activity_items','operation','save',
      'patch',jsonb_build_object('kind','order','dedupe_key',item_key,'title','Order on its way',
        'occurred_at',observed_at - interval '1 hour','expires_at',observed_at + interval '3 days'));
    mail := jsonb_build_object('operationId',gen_random_uuid(),'resource','life_mail_messages','operation','save',
      'patch',jsonb_build_object('message_key',item_key,'dedupe_key',item_key,'subject','Order confirmed',
        'received_at',observed_at,'expires_at',observed_at + interval '2 days'));
    if item_key = 'notification-first' then perform public.life_command(notification); end if;
    perform public.life_command(mail);
    if item_key = 'mail-first' then perform public.life_command(notification); end if;
  end loop;
  perform life_test.ok((select count(*) from public.life_activity_items
    where dedupe_key in ('notification-first','mail-first') and kind = 'order' and title = 'Order on its way'
      and occurred_at = observed_at and expires_at = observed_at + interval '3 days') = 2,
    'either arrival order keeps the notification title, latest observation, and longest expiry');
end
$$;

do $$
declare
  observed_at timestamptz := transaction_timestamp();
  item_key text;
  observations jsonb[];
  arrival integer[];
  observation_index integer;
begin
  foreach arrival slice 1 in array array[[1,2,3,4],[2,4,3,1]] loop
    item_key := 'observations-' || arrival[1];
    select array_agg(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_activity_items',
      'operation','save','patch',jsonb_build_object('dedupe_key',item_key,'kind','notification','title',o.title,
        'occurred_at',observed_at - o.age,'expires_at',observed_at + o.retention)) order by o.position)
      into observations
      from (values (1,'Old notification',interval '3 hours',interval '10 days'),
                   (2,'First notification',interval '2 hours',interval '2 days'),
                   (3,'Latest notification',interval '1 hour',interval '3 days'))
        as o(position,title,age,retention);
    observations[4] := jsonb_build_object('operationId',gen_random_uuid(),'resource','life_mail_messages','operation','save',
      'patch',jsonb_build_object('message_key',item_key,'dedupe_key',item_key,'subject','Order confirmed',
        'received_at',observed_at,'expires_at',observed_at + interval '2 days'));
    foreach observation_index in array arrival loop
      perform life_test.ok(public.life_command(observations[observation_index])->>'status' = 'applied',
        'each out-of-order observation receives an applied receipt');
    end loop;
    perform life_test.ok(exists(select 1 from public.life_activity_items where dedupe_key = item_key
      and title = 'Latest notification' and occurred_at = observed_at and expires_at = observed_at + interval '10 days'),
      'late observations extend expiry without replacing newer notification details');
  end loop;
end
$$;

select life_test.ok((public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sources','operation','save','patch','{"kind":"manual","label":"My sources"}'::jsonb))->>'status') = 'applied'
  and (public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sites','operation','save','patch','{"origin":"https://shop.example","label":"Shop"}'::jsonb))->>'status') = 'applied',
  'owner saves source and site with receipts');
select life_test.ok(public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sites','operation','save','patch',jsonb_build_object('label','Longest origin',
    'origin','https://' || repeat(repeat('a',63) || '.',3) || repeat('b',61) || ':65535')))->>'status' = 'applied',
  'accept the maximum canonical hostname and port');
select life_test.denies(format($sql$ select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
  'resource','life_sites','operation','save','patch',jsonb_build_object('origin',%L,'label','Invalid origin'))) $sql$, origin),
  '23514') from unnest(array['https://shop.example:443','https://shop.example:65536','https://127.0.0.1']) entries(origin);

do $$
declare
  site_a uuid := gen_random_uuid();
  site_b uuid := gen_random_uuid();
  edit_id uuid := gen_random_uuid();
  save_site jsonb := '{"resource":"life_sites","operation":"save"}';
  command jsonb;
  receipt jsonb;
begin
  perform life_test.ok(public.life_command(save_site || jsonb_build_object('operationId',gen_random_uuid(),
    'id',site_a,'patch','{"origin":"https://first.example","label":"First"}'::jsonb))->>'id' = site_a::text,
    'a new site uses its requested id');
  perform life_test.ok(public.life_command(save_site || jsonb_build_object('operationId',gen_random_uuid(),
    'id',site_b,'patch','{"origin":"https://second.example","label":"Second"}'::jsonb))->>'id' = site_b::text,
    'a second site uses its own id');

  command := save_site || jsonb_build_object('operationId',edit_id,'id',site_a,
    'patch','{"origin":"https://second.example","label":"Misrouted edit"}'::jsonb);
  perform life_test.denies(format('select public.life_command(%L::jsonb)',command),'23505');
  perform life_test.ok((select label from public.life_sites where id = site_a) = 'First'
    and (select label from public.life_sites where id = site_b) = 'Second',
    'a conflicting origin leaves both site labels intact');
  perform life_test.ok(not exists(select 1 from public.command_receipts
    where user_id = life_test.id('owner') and operation_id = edit_id),
    'a conflicting origin leaves no command receipt');

  command := command || '{"patch":{"origin":"https://first.example","label":"First edited"}}'::jsonb;
  receipt := public.life_command(command);
  perform life_test.ok(receipt->>'status' = 'applied' and receipt->>'id' = site_a::text
    and (select label from public.life_sites where id = site_a) = 'First edited',
    'the corrected save updates the explicit site id');
  perform life_test.ok(public.life_command(command) = receipt,'a repeated site edit replays its receipt');

  receipt := public.life_command(save_site || jsonb_build_object('operationId',gen_random_uuid(),
    'patch','{"origin":"https://second.example","label":"Second edited"}'::jsonb));
  perform life_test.ok(receipt->>'status' = 'applied' and receipt->>'id' = site_b::text
    and (select label from public.life_sites where id = site_b) = 'Second edited',
    'a save without an id updates the site at its origin');
end
$$;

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
-- Compare the same fresh mail observation on either side of the expiry purge.
insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at,dismissed)
  select life_test.id('owner'),key,'note','Dismissed',statement_timestamp()-interval '2 days',
    statement_timestamp() + case when key = 'still-live' then interval '1 day' else interval '-1 day' end,true
  from unnest(array['before-purge','after-purge','still-live']) as keys(key);
insert into public.life_activity_items(user_id,dedupe_key,kind,title,occurred_at,expires_at)
  values (life_test.id('owner'),'expired','note','Expired',statement_timestamp()-interval '2 days',statement_timestamp()-interval '1 day');
insert into public.life_mail_messages(user_id,message_key,dedupe_key,subject,received_at,expires_at) values
  (life_test.id('owner'),'expired-mail','expired','Expired mail',statement_timestamp()-interval '2 days',statement_timestamp()-interval '1 day'),
  (life_test.id('owner'),'retained-mail','expired','Retained mail',statement_timestamp()-interval '2 days',statement_timestamp()+interval '1 day');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'expired'),'expired activity is hidden');
select life_test.ok(not exists(select 1 from public.life_mail_messages where message_key = 'expired-mail')
  and exists(select 1 from public.life_mail_messages where message_key = 'retained-mail'),
  'mail visibility follows each entry expiry');
select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_mail_messages',
  'operation','save','patch',jsonb_build_object('message_key',key,'dedupe_key',key,'subject','Fresh mail')))
  from unnest(array['before-purge','still-live']) as keys(key);
reset role;
select lemma_life.purge_expired_data();
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'expired'),'expired activity is purged');
select life_test.ok(not exists(select 1 from public.life_mail_messages where message_key = 'expired-mail')
  and exists(select 1 from public.life_mail_messages where message_key = 'retained-mail' and dedupe_key = 'expired'),
  'purge removes mail at its own expiry and preserves unexpired mail when its activity expires');
set local role authenticated;
select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_mail_messages',
  'operation','save','patch',jsonb_build_object('message_key','after-purge','dedupe_key','after-purge','subject','Fresh mail')));
select life_test.ok((select count(*) from public.life_activity_items
  where dedupe_key in ('before-purge','after-purge') and not dismissed) = 2,
  'fresh mail revives an expired dismissal both before and after purge');
select life_test.ok((select dismissed from public.life_activity_items where dedupe_key = 'still-live'),
  'fresh mail preserves a dismissal while the activity is still live');
rollback;
\echo OS-L7 activity, mail, expiry, receipts and RLS passed
