-- Run in the disposable full-migration database.
create schema life_test;
grant usage on schema life_test to authenticated,service_role;
create table life_test.owners(name text primary key,id uuid not null default gen_random_uuid(),session_id uuid not null default gen_random_uuid());
grant select on life_test.owners to authenticated,service_role;
insert into life_test.owners(name) values ('owner'),('other');
insert into auth.users(id) select id from life_test.owners;
insert into auth.sessions(id,user_id) select session_id,id from life_test.owners;
create function life_test.id(p_name text) returns uuid language sql stable as $$
  select id from life_test.owners where name = p_name
$$;
create function life_test.claim(p_name text, oauth boolean default false)
returns void language sql as $$
  select set_config('request.jwt.claims',(jsonb_build_object(
    'iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','aud','authenticated','role','authenticated',
    'is_anonymous',false,'sub',id,'session_id',session_id
  ) || case when oauth then jsonb_build_object('client_id',gen_random_uuid()) else '{}'::jsonb end)::text,true)
  from life_test.owners where name = p_name
$$;
create function life_test.ok(condition boolean, description text) returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'OS-L57: %', description; end if;
end
$$;
create function life_test.denies(command text, expected text default '42501') returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate = expected then return; end if;
    raise exception 'OS-L57 expected %, got % (%)', expected, sqlstate, sqlerrm;
  end;
  raise exception 'OS-L57 expected %, got success', expected;
end
$$;

insert into public.settings(user_id,connector_secret) values(life_test.id('owner'),repeat('5',48))
  on conflict(user_id) do nothing;
commit;

insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,occurred_at,expires_at) values
  (life_test.id('owner'),'57010000-0000-4000-8000-000000000001','seminar','seminar','Owner seminar',
    now()-interval '10 days',now()+interval '30 days'),
  (life_test.id('other'),'57010000-0000-4000-8000-000000000002','seminar','seminar','Other seminar',
    now(),now()+interval '30 days');
insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,subject,expires_at) values
  (life_test.id('owner'),'57010000-0000-4000-8000-000000000003','owner-mail','seminar','Owner seminar mail',now()+interval '30 days'),
  (life_test.id('other'),'57010000-0000-4000-8000-000000000004','other-mail','seminar','Other seminar mail',now()+interval '30 days');
insert into lemma_life.sync_activity_metadata(user_id,activity_id,schedule_precision,external_url)
  values(life_test.id('owner'),'57010000-0000-4000-8000-000000000001','exact','https://seminars.lemma.test/reading');
create temp table life_triage_test(label text primary key,request jsonb not null,result jsonb not null);
grant select,insert on life_triage_test to authenticated;
grant select on life_triage_test to service_role;

begin;
set local role authenticated;
select life_test.claim('owner');
select set_config('lemma.source','chatgpt',true),set_config('lemma.tool','mcp_write',true),set_config('lemma.summary','Spoofed source',true);
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity',
  'id','57010000-0000-4000-8000-000000000001','action','snooze',
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) as p)
insert into life_triage_test select 'snooze activity',p,public.life_triage_command(p) from request;
select life_test.ok((select result->>'status' = 'applied' and (result->>'actionNo')::bigint > 0
  from life_triage_test where label = 'snooze activity'),'the owner receives a journaled snooze');
select life_test.ok(not exists(select 1 from public.life_activity_triage_v)
  and exists(select 1 from public.life_activity_index_v where title = 'Owner seminar' and not dismissed)
  and exists(select 1 from public.life_mail_triage_v where subject = 'Owner seminar mail'
    and external_url = 'https://seminars.lemma.test/reading'),
  'future snooze hides only its v8 row and keeps the legacy index and linked mail');
select life_test.ok((select unread from public.life_mail_triage_v where subject = 'Owner seminar mail'),
  'an older indexed mail row is unread in Life until it is opened');
select life_test.denies($q$update public.life_mail_messages set read_in_life_at = now()$q$);
select public.life_mark_mail_read('57010000-0000-4000-8000-000000000003');
select public.life_mark_mail_read('57010000-0000-4000-8000-000000000003');
select life_test.ok((select not unread from public.life_mail_triage_v where subject = 'Owner seminar mail')
  and not exists(select 1 from public.life_mail_triage_v where unread)
  and exists(select 1 from public.life_mail_index_v where subject = 'Owner seminar mail'),
  'opening mail updates the unread projection while preserving the indexed message');
select life_test.denies($q$select public.life_mark_mail_read('57010000-0000-4000-8000-000000000004')$q$,'P0002');
select life_test.ok((select snoozed_until from public.life_next_snooze_v) =
  (select (request->>'until')::timestamptz from life_triage_test where label = 'snooze activity'),
  'owner wake query returns the stored release time');
select life_test.ok(exists(select 1 from public.action_changes
  where table_name = 'life_row_actions' and new->>'action' = 'snooze'),
  'first-party owners can read their Life journal');
select life_test.ok((select public.life_triage_command(request) = result from life_triage_test where label = 'snooze activity'),
  'an identical operation replays its receipt');
select life_test.ok((select public.life_triage_command((request-'until')||'{"action":"done"}')->>'status' = 'conflict'
  from life_triage_test where label = 'snooze activity'),'an operation cannot be reused for a different action');
select life_test.denies($q$update public.life_row_actions set action = 'done'$q$);
select life_test.ok(not has_table_privilege('authenticated','public.life_row_actions','INSERT')
  and not has_table_privilege('authenticated','public.life_row_actions','UPDATE')
  and not has_table_privilege('authenticated','public.life_row_actions','DELETE')
  and not has_table_privilege('authenticated','public.life_row_actions','TRUNCATE'),
  'the new state table revokes Supabase default browser write grants');
select life_test.denies($q$select public.life_triage_command('{"operationId":"57010000-0000-4000-8000-000000000011",
  "id":"57010000-0000-4000-8000-000000000002","kind":"activity","action":"done"}')$q$,'P0002');
select life_test.denies($q$select public.life_triage_command('{"operationId":"57010000-0000-4000-8000-000000000012",
  "id":"57010000-0000-4000-8000-000000000004","kind":"mail","action":"dismiss"}')$q$,'P0002');
select life_test.denies($q$select public.life_triage_command('{"operationId":"57010000-0000-4000-8000-000000000013",
  "id":"57010000-0000-4000-8000-000000000001","kind":"activity","action":"snooze","until":"2099-01-01T00:00:00Z"}')$q$,'22023');
select life_test.claim('other');
select life_test.ok(not exists(select 1 from public.life_row_actions)
  and (select snoozed_until is null from public.life_next_snooze_v)
  and (select count(*) = 1 from public.life_activity_triage_v where title = 'Other seminar'),
  'another owner sees only their own feed and wake state');
select life_test.denies((select format('select public.life_undo_triage(%L)',result->>'actionNo')
  from life_triage_test where label = 'snooze activity'),'P0002');
select life_test.claim('owner',true);
select life_test.denies($q$select public.life_mark_mail_read('57010000-0000-4000-8000-000000000003')$q$);
select life_test.ok(not exists(select 1 from public.life_mail_triage_v)
  and not exists(select 1 from public.life_row_actions),'OAuth cannot read the first-party feed or state');
select life_test.ok(not exists(select 1 from public.action_changes where table_name = 'life_row_actions'),
  'the journal observes the same first-party read boundary as the triage table');
select life_test.denies((select format('select public.life_undo_triage(%L)',result->>'actionNo')
  from life_triage_test where label = 'snooze activity'));
commit;

select life_test.ok(exists(select 1 from public.actions a join life_triage_test t on a.no = (t.result->>'actionNo')::bigint
  where t.label = 'snooze activity' and a.source = 'app' and a.tool = 'life_triage_command' and a.summary = 'Snoozed a Life item'),
  'browser-provided provenance is ignored');

begin;
select life_test.claim('owner');
set local role service_role;
select life_test.denies($q$select public.life_mark_mail_read('57010000-0000-4000-8000-000000000003')$q$);
select life_test.denies('select * from public.life_row_actions');
select life_test.denies('select * from public.life_calendar_details');
select life_test.denies($q$select public.life_triage_command('{"operationId":"57010000-0000-4000-8000-000000000015",
  "id":"57010000-0000-4000-8000-000000000001","kind":"activity","action":"done"}')$q$);
select life_test.denies('select public.life_undo_triage(1)');
select life_test.denies((select format($q$select public.mcp_commit(%L::uuid,'undo','chatgpt','Connector Undo',
  jsonb_build_array(jsonb_build_object('op','rpc','fn','undo_action','args',
    jsonb_build_object('p_no',%s::bigint,'p_force',true))))$q$,life_test.id('owner'),result->>'actionNo')
  from life_triage_test where label = 'snooze activity'));
commit;

select life_test.ok(exists(select 1 from public.life_row_actions where user_id = life_test.id('owner')
  and action = 'snooze') and exists(select 1 from public.actions a join life_triage_test t
  on a.no = (t.result->>'actionNo')::bigint where t.label = 'snooze activity' and a.undone_by is null)
  and not exists(select 1 from public.actions a join life_triage_test t
    on a.undoes = (t.result->>'actionNo')::bigint where t.label = 'snooze activity'),
  'Study MCP Undo cannot change first-party triage or leave an inverse journal');
begin;
set local role authenticated;
select life_test.claim('owner',true);
select life_test.denies((select format('select public.undo_action(%L::uuid,%s::bigint)',
  life_test.id('owner'),result->>'actionNo') from life_triage_test where label = 'snooze activity'));
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select public.life_undo_triage((result->>'actionNo')::bigint)
  from life_triage_test where label = 'snooze activity'),'owner can undo an active snooze');
select life_test.ok((select public.life_undo_triage((result->>'actionNo')::bigint)
  from life_triage_test where label = 'snooze activity'),'an already committed Undo replays safely');
select life_test.ok(not exists(select 1 from public.life_row_actions)
  and exists(select 1 from public.life_activity_triage_v where title = 'Owner seminar' and snoozed_until is null),
  'Undo removes the snooze and restores its exact original state');
commit;

-- Model a previously snoozed item after its wake instant. Its original occurrence
-- remains outside the ordinary Activity date window.
begin;
insert into public.life_row_actions(user_id,target_kind,target_id,action,snoozed_until,operation_id) values
  (life_test.id('owner'),'activity','57010000-0000-4000-8000-000000000001','snooze',
   '2026-01-01T10:00:00Z','57010000-0000-4000-8000-000000000014');
commit;
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(exists(select 1 from public.life_activity_triage_v
  where title = 'Owner seminar' and occurred_at < now()-interval '7 days' and snoozed_until <= now())
  and (select snoozed_until is null from public.life_next_snooze_v),
  'a due snooze is visible past the ordinary Activity window and leaves the pending wake query');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity',
  'id','57010000-0000-4000-8000-000000000001','action','done') as p)
insert into life_triage_test select 'done activity',p,public.life_triage_command(p) from request;
select life_test.ok(not exists(select 1 from public.life_activity_triage_v),'Done hides a returned item');
commit;

begin;
set local role service_role;
select life_test.denies((select format($q$select public.mcp_commit(%L::uuid,'undo','chatgpt','Connector Undo',
  jsonb_build_array(jsonb_build_object('op','rpc','fn','undo_action','args',
    jsonb_build_object('p_no',%s::bigint,'p_force',true))))$q$,life_test.id('owner'),result->>'actionNo')
  from life_triage_test where label = 'done activity'));
commit;
select life_test.ok(exists(select 1 from public.life_row_actions where user_id = life_test.id('owner')
  and action = 'done'),'Study MCP Undo cannot replace Done with a prior snooze');

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select public.life_undo_triage((result->>'actionNo')::bigint)
  from life_triage_test where label = 'done activity'),'owner can undo Done');
select life_test.ok(exists(select 1 from public.life_activity_triage_v
  where title = 'Owner seminar' and snoozed_until = '2026-01-01T10:00:00Z'::timestamptz)
  and exists(select 1 from public.life_row_actions where operation_id = '57010000-0000-4000-8000-000000000014'),
  'Done Undo restores the previous snooze and operation exactly');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','mail',
  'id','57010000-0000-4000-8000-000000000003','action','dismiss') as p)
insert into life_triage_test select 'dismiss mail',p,public.life_triage_command(p) from request;
select life_test.ok(not exists(select 1 from public.life_mail_triage_v)
  and exists(select 1 from public.life_mail_index_v),'mail dismissal hides its index row only on v8');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select public.life_undo_triage((result->>'actionNo')::bigint)
  from life_triage_test where label = 'dismiss mail'),'owner can undo mail dismissal');
select life_test.ok(exists(select 1 from public.life_mail_triage_v),'mail comes back after Undo');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','mail',
  'id','57010000-0000-4000-8000-000000000003','action','snooze',
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) as p)
insert into life_triage_test select 'snooze mail',p,public.life_triage_command(p) from request;
select life_test.ok(not exists(select 1 from public.life_mail_triage_v)
  and (select snoozed_until is not null from public.life_next_snooze_v),'mail Snooze hides the row and schedules its return');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','mail',
  'id','57010000-0000-4000-8000-000000000003','action','done') as p)
insert into life_triage_test select 'done mail',p,public.life_triage_command(p) from request;
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.denies((select format('select public.life_undo_triage(%L)',result->>'actionNo')
  from life_triage_test where label = 'snooze mail'),'P0001');
select life_test.ok(exists(select 1 from public.life_row_actions where target_kind = 'mail' and action = 'done'),
  'stale Undo never rewinds a newer mail action');
select life_test.ok((select public.life_undo_triage((result->>'actionNo')::bigint)
  from life_triage_test where label = 'done mail'),'owner can undo the newer mail action');
select life_test.ok((select snoozed_until from public.life_next_snooze_v) =
  (select (request->>'until')::timestamptz from life_triage_test where label = 'snooze mail'),
  'Undo restores the originally requested Mail wake instant');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'title','Algebraic topology seminar',
  'startsAt','2026-11-12T08:30:00Z','endsAt','2026-11-12T09:30:00Z','zone','Asia/Kolkata',
  'place','Room 327','link','https://seminars.lemma.test/reading') as p)
insert into life_triage_test select 'calendar',p,public.life_save_calendar(p) from request;
select life_test.ok(exists(select 1 from public.calendar_blocks b join public.life_calendar_details d using (user_id,id)
  join life_triage_test t on b.id = (t.result->>'id')::uuid
  where t.label = 'calendar' and b.title = 'Algebraic topology seminar' and b.time_zone = 'Asia/Kolkata'
    and b.starts_at = '2026-11-12T08:30:00Z'::timestamptz and b.ends_at = '2026-11-12T09:30:00Z'::timestamptz
    and b.version = 1 and d.place = 'Room 327' and d.link = 'https://seminars.lemma.test/reading'),
  'the real calendar block and its prefilled details commit together');
select life_test.ok((select public.life_save_calendar(request) = result from life_triage_test where label = 'calendar'),
  'replaying the Calendar save does not create another block');
select life_test.ok((select public.life_save_calendar(request||'{"place":"Later room"}')->>'status' = 'conflict'
  from life_triage_test where label = 'calendar'),'a changed Calendar payload cannot reuse a prior save receipt');
select life_test.denies($q$update public.life_calendar_details set place = 'Other room'$q$);
select life_test.ok(public.lemma_export_page('life_calendar_details')#>>'{rows,0,place}' = 'Room 327'
  and public.lemma_export_page('life_row_actions')#>>'{rows,0,action}' = 'snooze',
  'the first-party owner can export their Life data');
do $$
declare snapshot uuid := public.begin_owner_export();
begin
  perform life_test.ok(public.owner_export_page(snapshot,'life_calendar_details')#>>'{rows,0,link}' =
    'https://seminars.lemma.test/reading','first-party backups retain Life metadata');
  perform life_test.claim('owner',true);
  perform life_test.denies(format('select public.owner_export_page(%L,%L)',snapshot,'life_calendar_details'),'P0001');
  perform life_test.denies(format('select public.owner_export_page(%L,%L)',snapshot,'life_row_actions'),'P0001');
  perform life_test.ok(not (public.owner_export_page(snapshot)#>'{rows}' @>
    '[{"table_name":"life_calendar_details"}]'::jsonb), 'the snapshot manifest filters first-party Life resources');
  perform life_test.ok(public.owner_export_page(snapshot,'calendar_blocks')#>>'{rows,0,title}' =
    'Algebraic topology seminar','the same snapshot still serves ordinary Calendar data');
  perform life_test.ok(not exists(select 1 from public.action_changes where table_name = 'life_calendar_details'),
    'Calendar metadata in the journal requires a first-party session');
  perform life_test.claim('owner');
  perform public.end_owner_export(snapshot);
end
$$;
select life_test.claim('other');
select life_test.ok(not exists(select 1 from public.life_calendar_details),'another owner cannot read calendar details');
select life_test.ok(public.lemma_export_page('life_calendar_details')->'rows' = '[]'::jsonb,
  'another first-party owner cannot export these details');
commit;

begin;
set local role service_role;
select life_test.denies(format($q$select public.mcp_read(%L,'export','{"table":"life_calendar_details"}')$q$,
  life_test.id('owner')),'P0001');
select life_test.denies(format($q$select public.mcp_read(%L,'export','{"table":"life_row_actions"}')$q$,
  life_test.id('owner')),'P0001');
select life_test.ok(public.mcp_read(life_test.id('owner'),'export','{"table":"calendar_blocks"}')
  #>>'{page,rows,0,title}' = 'Algebraic topology seminar','Study export retains ordinary Calendar records');
select life_test.ok(not (public.mcp_read(life_test.id('owner'),'export','{"cursor":"life_"}')#>'{page,rows}'
  @> '[{"table_name":"life_calendar_details"}]'::jsonb or
  public.mcp_read(life_test.id('owner'),'export','{"cursor":"life_"}')#>'{page,rows}'
  @> '[{"table_name":"life_row_actions"}]'::jsonb),'Study export does not advertise first-party Life data');
commit;

begin;
set local role authenticated;
select life_test.claim('owner',true);
select life_test.denies($q$select public.lemma_export_page('life_calendar_details')$q$,'P0001');
select life_test.denies($q$select public.lemma_export_page('life_row_actions')$q$,'P0001');
do $$
declare snapshot uuid := public.begin_owner_export();
begin
  perform life_test.denies(format('select public.owner_export_page(%L,%L)',snapshot,'life_calendar_details'),'P0001');
  perform life_test.denies(format('select public.owner_export_page(%L,%L)',snapshot,'life_row_actions'),'P0001');
  perform life_test.ok(public.owner_export_page(snapshot,'calendar_blocks')#>>'{rows,0,title}' =
    'Algebraic topology seminar','OAuth backups retain ordinary Calendar records');
  perform public.end_owner_export(snapshot);
end
$$;
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
  'resource','calendar_blocks','operation','delete','target',jsonb_build_object('id',result->>'id'),
  'expectedVersion',result->'version','patch','{}'::jsonb) as p from life_triage_test where label = 'calendar')
insert into life_triage_test select 'calendar deletion',p,public.study_command(p) from request;
select life_test.ok(not exists(select 1 from public.life_calendar_details)
  and not exists(select 1 from public.calendar_blocks),'Undo of Calendar creation removes the block and details');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select public.undo_action(life_test.id('owner'),(result->>'actionNo')::bigint)->>'undone' is not null
  from life_triage_test where label = 'calendar deletion'),'ordinary Calendar deletion can be undone');
select life_test.ok(exists(select 1 from public.calendar_blocks b join public.life_calendar_details d using (user_id,id)
  where d.place = 'Room 327'),'calendar details survive the existing deletion Undo');
commit;

begin;
select life_test.denies(format($q$insert into public.life_row_actions(user_id,target_kind,target_id,action,operation_id)
  values (%L,'activity','57010000-0000-4000-8000-000000000002','done',gen_random_uuid())$q$,
  life_test.id('owner')),'23503');
insert into public.life_row_actions(user_id,target_kind,target_id,action,operation_id) values
  (life_test.id('other'),'activity','57010000-0000-4000-8000-000000000002','done',gen_random_uuid());
commit;

begin;
update public.life_activity_items set occurred_at = now()-interval '2 days',expires_at = now()-interval '1 day'
  where id in ('57010000-0000-4000-8000-000000000001','57010000-0000-4000-8000-000000000002');
update public.life_mail_messages set received_at = now()-interval '2 days',expires_at = now()-interval '1 day'
  where id = '57010000-0000-4000-8000-000000000003';
select lemma_life.purge_expired_data();
select life_test.ok(not exists(select 1 from public.life_row_actions)
  and not exists(select 1 from public.actions where txid = txid_current()),
  'retention cascades across owners without creating a shared action or retaining hidden rows');
commit;

begin;
insert into public.life_proposals(user_id, id, kind, title, payload) values
  (life_test.id('owner'), '57020000-0000-4000-8000-000000000001', 'memory', 'Original suggestion',
    '{"body":"Original text","source":"From browsing"}'),
  (life_test.id('owner'), '57020000-0000-4000-8000-000000000002', 'memory', 'Later suggestion', '{}');
insert into public.memory_categories(user_id, id, label) values
  (life_test.id('owner'), '57020000-0000-4000-8000-000000000003', 'Owner reading'),
  (life_test.id('other'), '57020000-0000-4000-8000-000000000004', 'Other reading');

set local role authenticated;
select life_test.claim('owner');
select life_test.denies('select * from public.life_memory_proposal_actions');
select life_test.denies($q$select public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010', true, 'Edited title', 'Edited text', '57020000-0000-4000-8000-000000000004')$q$, '23503');
select life_test.ok((select status = 'pending' from public.life_proposals where id = '57020000-0000-4000-8000-000000000001'),
  'a failed memory save leaves its suggestion pending');
select life_test.ok(public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010', true, 'Edited title', 'Edited text', '57020000-0000-4000-8000-000000000003'),
  'edited suggestion saves immediately');
select life_test.ok(public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010', true, 'Edited title', 'Edited text', '57020000-0000-4000-8000-000000000003'),
  'an exact retry succeeds');
select life_test.denies($q$select public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010', true, 'Other edit', 'Edited text', '57020000-0000-4000-8000-000000000003')$q$, '40001');
select life_test.ok((select count(*) = 1 from public.life_memory_index_v where title = 'Edited title' and body = 'Edited text'
  and source_label = 'From browsing' and category_id = '57020000-0000-4000-8000-000000000003'),
  'approved suggestion creates exactly one categorized memory with provenance');
select life_test.ok((select status = 'approved' and decided_at is not null from public.life_proposals
  where id = '57020000-0000-4000-8000-000000000001'), 'the proposal is atomically approved');

select life_test.claim('other');
select life_test.denies($q$select public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010')$q$, 'P0002');
select life_test.claim('owner', true);
select life_test.denies($q$select public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010')$q$);
select life_test.claim('owner');
select life_test.ok(public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010'), 'the owner can undo a kept edit');
select life_test.ok((select status = 'pending' and decided_at is null and payload->>'body' = 'Original text'
  from public.life_proposals where id = '57020000-0000-4000-8000-000000000001'), 'Undo restores the original suggestion');
select life_test.ok(not exists(select 1 from public.life_memory_index_v where title = 'Edited title'),
  'Undo removes the memory created by the decision');
select life_test.denies($q$select public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010', true, 'Edited title', 'Edited text', '57020000-0000-4000-8000-000000000003')$q$, '40001');

select life_test.ok(public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000011', false), 'dismiss a suggestion');
select life_test.ok(public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000010'), 'a repeated old Undo succeeds without touching a newer dismissal');
select life_test.ok((select status = 'rejected' from public.life_proposals where id = '57020000-0000-4000-8000-000000000001'),
  'a stale Undo leaves the newer status intact');
select life_test.ok(public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000001',
  '57020000-0000-4000-8000-000000000011'), 'undo that dismissal');
select life_test.ok((select status = 'pending' and decided_at is null from public.life_proposals
  where id = '57020000-0000-4000-8000-000000000001'), 'undoing a dismissal makes the suggestion available again');

select life_test.ok(public.life_apply_memory_proposal('57020000-0000-4000-8000-000000000002',
  '57020000-0000-4000-8000-000000000012', true), 'keep an unedited suggestion');
reset role;
update public.memories set body = 'New owner edit', updated_at = updated_at + interval '1 second'
  where user_id = life_test.id('owner') and title = 'Later suggestion';
set local role authenticated;
select life_test.claim('owner');
select life_test.denies($q$select public.life_undo_memory_proposal('57020000-0000-4000-8000-000000000002',
  '57020000-0000-4000-8000-000000000012')$q$, '40001');
select life_test.ok(exists(select 1 from public.life_memory_index_v where body = 'New owner edit'),
  'Undo never deletes a memory that subsequently changed');
rollback;

begin;
insert into public.memory_categories(user_id,id,label,chat_readable) values
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000001','Course notes',false),
  (life_test.id('other'),'57030000-0000-4000-8000-000000000002','Other notes',false);
insert into public.memories(user_id,id,title,body,category_id,created_at,updated_at) values
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000003','Stored notes','Original content',
   '57030000-0000-4000-8000-000000000001','2026-11-01T09:00:00Z','2026-11-02T09:00:00.123456Z');
insert into lemma_life.memory_origins(user_id,memory_id,label)
  values (life_test.id('owner'),'57030000-0000-4000-8000-000000000003','From browsing');
insert into public.life_proposals(user_id,id,kind,status,title,payload,decided_at) values
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000004','collection','approved','Reading order','{}',now());
insert into public.life_collections(user_id,id,proposal_id,title,columns) values
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000005','57030000-0000-4000-8000-000000000004','Reading order','[]');
insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data) values
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000005',1,'First',null,'First note','{"pages":9007199254740993.125000}'),
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000005',3,'Second','https://reading.lemma.test/two','Second note','{"read":false}'),
  (life_test.id('owner'),'57030000-0000-4000-8000-000000000005',7,'Third',null,'Third note','{}');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select set_config('lemma.source','chatgpt',true),set_config('lemma.tool','mcp_write',true);
with request as (select '{"operationId":"57030000-0000-4000-8000-000000000010",
  "id":"57030000-0000-4000-8000-000000000003","version":"2026-11-02T09:00:00.123456Z","change":"edit",
  "title":"Revised notes","body":"More precise","categoryId":null}'::jsonb p)
insert into life_triage_test select 'edit memory',p,public.life_memory_change(p) from request;
select life_test.ok(current_setting('lemma.source') = 'app' and current_setting('lemma.tool') = 'life_memory_change',
  'saved memory provenance cannot be spoofed by the browser');
select life_test.ok(exists(select 1 from public.life_memory_index_v where title = 'Revised notes'
  and body = 'More precise' and category_id is null and source_label = 'From browsing'
  and updated_at > '2026-11-02T09:00:00.123456Z'::timestamptz), 'the stored memory edit applies immediately');
select life_test.ok((select public.life_memory_change(request) = result from life_triage_test where label = 'edit memory'),
  'memory edit replays the receipt even when the expected version is stale');
select life_test.ok((select public.life_memory_change(request||'{"body":"Another body"}')->>'status' = 'conflict'
  from life_triage_test where label = 'edit memory'), 'changed input cannot reuse the edit receipt');
select life_test.denies($q$select public.life_memory_change('{"operationId":"57030000-0000-4000-8000-000000000011",
  "id":"57030000-0000-4000-8000-000000000003","version":"2026-11-02T09:00:00.123456Z","change":"delete"}')$q$,'40001');
select life_test.denies('select inverse from public.life_saved_change_undo');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId','57030000-0000-4000-8000-000000000012',
  'id',id,'version',updated_at,'change','edit','title','Latest notes','body','A newer textual edit','categoryId',null) p
  from public.life_memory_index_v where id = '57030000-0000-4000-8000-000000000003')
insert into life_triage_test select 'edit memory again',p,public.life_memory_change(p) from request;
select life_test.denies($q$select public.life_undo_saved_change('57030000-0000-4000-8000-000000000010')$q$,'40001');
select life_test.ok(exists(select 1 from public.life_memory_index_v where title = 'Latest notes'),
  'stale Undo leaves the later memory edit intact');
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000012'),'undo the latest memory edit');
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000010'),'undo the original memory edit');
select life_test.ok(exists(select 1 from public.life_memory_index_v where title = 'Stored notes'
  and body = 'Original content' and category_id = '57030000-0000-4000-8000-000000000001' and source_label = 'From browsing'
  and updated_at = '2026-11-02T09:00:00.123456Z'::timestamptz), 'Undo restores the original memory fields and microsecond revision');
select life_test.denies($q$select public.life_memory_change('{"operationId":"57030000-0000-4000-8000-000000000019",
  "id":"57030000-0000-4000-8000-000000000003","version":"2026-11-02T09:00:00.123456Z","change":"edit",
  "title":"Foreign category","body":"Cannot save","categoryId":"57030000-0000-4000-8000-000000000002"}')$q$,'23503');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select '{"operationId":"57030000-0000-4000-8000-000000000013",
  "id":"57030000-0000-4000-8000-000000000003","version":"2026-11-02T09:00:00.123456Z","change":"delete"}'::jsonb p)
insert into life_triage_test select 'delete memory',p,public.life_memory_change(p) from request;
select life_test.ok(not exists(select 1 from public.life_memory_index_v where title = 'Stored notes'),
  'deletion removes the saved memory from the owner list');
select life_test.ok((select public.life_memory_change(request) = result from life_triage_test where label = 'delete memory'),
  'the exact deletion request replays after its memory is gone');
select life_test.claim('other');
select life_test.denies($q$select public.life_undo_saved_change('57030000-0000-4000-8000-000000000013')$q$,'P0002');
select life_test.claim('owner',true);
select life_test.denies($q$select public.life_undo_saved_change('57030000-0000-4000-8000-000000000013')$q$);
select life_test.claim('owner');
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000013'),'owner can undo deletion');
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000013'),'Undo replays without overwriting newer data');
select life_test.ok(exists(select 1 from public.life_memory_index_v where id = '57030000-0000-4000-8000-000000000003'
  and title = 'Stored notes' and body = 'Original content' and source_label = 'From browsing'
  and category_id = '57030000-0000-4000-8000-000000000001'), 'Deletion Undo restores identity, content, category and origin');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
select set_config('lemma.source','chatgpt',true),set_config('lemma.tool','mcp_write',true);
with request as (select '{"operationId":"57030000-0000-4000-8000-000000000014",
  "id":"57030000-0000-4000-8000-000000000005","version":1,"change":"move","position":1,"toPosition":7}'::jsonb p)
insert into life_triage_test select 'move reference',p,public.life_collection_change(p) from request;
select life_test.ok(current_setting('lemma.source') = 'app' and current_setting('lemma.tool') = 'life_collection_change',
  'saved collection provenance cannot be spoofed by the browser');
select life_test.ok((select array_agg(title order by position) = array['Second','Third','First']
  and array_agg(position order by position) = array[1,3,7] from public.life_collection_rows),
  'reorder uses the existing position slots even when there are gaps');
select life_test.ok(exists(select 1 from public.life_collection_rows where position = 7 and title = 'First'
  and number_text->>'pages' = '9007199254740993.125000'), 'reorder retains exact typed fractional data');
select life_test.ok((select public.life_collection_change(request) = result from life_triage_test where label = 'move reference'),
  'the reorder receipt is idempotent');
select life_test.ok((select public.life_collection_change(request||'{"toPosition":3}')->>'status' = 'conflict'
  from life_triage_test where label = 'move reference'),'changed input cannot reuse the reorder receipt');
select life_test.denies($q$update public.life_collection_rows set note = 'Direct write'$q$);
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000014'),'owner can undo the reorder');
select life_test.ok((select array_agg(title order by position) = array['First','Second','Third'] from public.life_collection_rows)
  and (select version = 3 from public.life_collections where id = '57030000-0000-4000-8000-000000000005'),
  'reorder Undo restores the exact order and advances the concurrency token');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select '{"operationId":"57030000-0000-4000-8000-000000000015",
  "id":"57030000-0000-4000-8000-000000000005","version":3,"change":"remove","position":3}'::jsonb p)
insert into life_triage_test select 'remove reference',p,public.life_collection_change(p) from request;
select life_test.ok((select array_agg(position order by position) = array[1,7] from public.life_collection_rows),
  'removal drops only the selected slot');
select life_test.claim('other');
select life_test.denies($q$select public.life_undo_saved_change('57030000-0000-4000-8000-000000000015')$q$,'P0002');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57030000-0000-4000-8000-000000000016",
  "id":"57030000-0000-4000-8000-000000000005","version":4,"change":"remove","position":1}')$q$,'40001');
select life_test.claim('owner');
select life_test.ok(public.life_undo_saved_change('57030000-0000-4000-8000-000000000015'),'owner can undo removal');
select life_test.ok(exists(select 1 from public.life_collection_rows where position = 3 and title = 'Second'
  and url = 'https://reading.lemma.test/two' and note = 'Second note' and data = '{"read":false}'),
  'removal Undo restores the exact reference and its slot');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57030000-0000-4000-8000-000000000017",
  "id":"57030000-0000-4000-8000-000000000005","version":3,"change":"remove","position":1}')$q$,'40001');
select life_test.ok(public.life_collection_change('{"operationId":"57030000-0000-4000-8000-000000000018",
  "id":"57030000-0000-4000-8000-000000000005","version":5,"change":"move","position":7,"toPosition":1}')->>'status' = 'applied',
  'the current collection version can reorder a subsequent reference');
select life_test.ok(public.life_collection_change('{"operationId":"57030000-0000-4000-8000-000000000020",
  "id":"57030000-0000-4000-8000-000000000005","version":6,"change":"remove","position":3}')->>'status' = 'applied',
  'a newer remove advances the version');
select life_test.denies($q$select public.life_undo_saved_change('57030000-0000-4000-8000-000000000018')$q$,'40001');
select life_test.ok((select array_agg(title order by position) = array['Third','Second'] from public.life_collection_rows),
  'stale collection Undo leaves both newer durable changes intact');
commit;

select life_test.ok(exists(select 1 from public.life_saved_change_undo
  where operation_id = '57030000-0000-4000-8000-000000000013' and inverse is null and undone_at is not null),
  'sensitive inverse data is erased immediately after Undo');
update public.life_saved_change_undo set expires_at = now() - interval '1 second'
  where operation_id = '57030000-0000-4000-8000-000000000020';
select lemma_life.purge_saved_change_undo();
select life_test.ok(not exists(select 1 from public.life_saved_change_undo
  where operation_id = '57030000-0000-4000-8000-000000000020'),
  'expired inverse entries and their private payloads are purged');

-- A successful provider refresh rotates the current set; it is not a TTL purge.
grant select on life_test.owners to service_role;
create function life_test.refresh_arxiv(items jsonb) returns boolean language plpgsql as $$
declare lease uuid;
begin
  select (q.job->>'job')::uuid into strict lease from public.life_sync_claim() q(job)
    where q.job->>'owner' = life_test.id('owner')::text and q.job->>'provider' = 'arxiv';
  return public.life_sync_finish(life_test.id('owner'),'arxiv',lease,jsonb_build_object('status','ready','items',items));
end
$$;
begin;
set local role service_role;
select public.life_sync_control(life_test.id('owner'),'arxiv','connect','{"query":"analysis"}');
select life_test.ok(life_test.refresh_arxiv((select jsonb_agg(jsonb_build_object(
  'key','os57-'||tag,'title','OS57 '||tag,'summary','Saved rotation fixture','kind','web',
  'url','https://arxiv.org/abs/2612.01234v1','occurredAt',statement_timestamp()))
  from unnest(array['due','undo','owner-delete','ttl','disconnect','plain']) tag)), 'actual initial provider ingestion');
commit;
create temp table rotation_ids as select id,dedupe_key,source_id from public.life_activity_items
  where user_id = life_test.id('owner') and dedupe_key like 'arxiv:os57-%';
grant select on rotation_ids to authenticated;

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.denies(format('select public.life_triage_command(%L)',jsonb_build_object(
  'operationId',gen_random_uuid(),'kind','activity','action','snooze','id',a.id,
  'until',to_char((a.expires_at+interval '1 second') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))), '22023')
  from public.life_activity_triage_v a join rotation_ids using (id)
  where dedupe_key = 'arxiv:os57-due';
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','snooze',
  'id',a.id,'until',to_char((a.expires_at-interval '1 hour') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) p
  from public.life_activity_triage_v a join rotation_ids using (id) where dedupe_key = 'arxiv:os57-due')
insert into life_triage_test select 'rotate due',p,public.life_triage_command(p) from request;
select life_test.ok((select result->>'status' = 'applied' from life_triage_test where label = 'rotate due'),
  'the retention-limited wake is accepted for an expiring arXiv result');
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','snooze',
  'id',(select id from rotation_ids where dedupe_key = 'arxiv:os57-undo'),
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) p)
insert into life_triage_test select 'rotate undo',p,public.life_triage_command(p) from request;
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','snooze',
  'id',(select id from rotation_ids where dedupe_key = 'arxiv:os57-owner-delete'),
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) p)
insert into life_triage_test select 'rotate owner-delete',p,public.life_triage_command(p) from request;
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','snooze',
  'id',(select id from rotation_ids where dedupe_key = 'arxiv:os57-ttl'),
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) p)
insert into life_triage_test select 'rotate ttl',p,public.life_triage_command(p) from request;
commit;

begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','snooze',
  'id',(select id from rotation_ids where dedupe_key = 'arxiv:os57-disconnect'),
  'until',to_char((statement_timestamp()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) p)
insert into life_triage_test select 'rotate disconnect',p,public.life_triage_command(p) from request;
commit;

update lemma_life.sync_connections set next_sync_at = statement_timestamp()-interval '1 second'
  where user_id = life_test.id('owner') and provider = 'arxiv';
begin;
set local role service_role;
select life_test.ok(life_test.refresh_arxiv('[]'), 'actual rotation completed');
commit;
select life_test.ok((select count(*) = 5 from public.life_rotation_holds where user_id = life_test.id('owner'))
  and not exists(select 1 from public.life_activity_items where dedupe_key = 'arxiv:os57-plain'),
  'rotation keeps triaged identities while removing the ordinary omitted sibling');
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not exists(select 1 from public.life_activity_triage_v where title like 'OS57 %')
  and not exists(select 1 from public.life_activity_index_v where title like 'OS57 %' and not dismissed),
  'a rotated sleeping result is hidden in v8 and legacy views');
select life_test.ok(public.life_undo_triage((select (result->>'actionNo')::bigint from life_triage_test where label = 'rotate undo')),
  'the original journal receipt still undoes Snooze after provider rotation');
select life_test.ok(exists(select 1 from public.life_activity_triage_v where title = 'OS57 undo')
  and not exists(select 1 from public.life_activity_index_v where title = 'OS57 undo' and not dismissed),
  'Undo restores the v8 row without reviving an omitted legacy result');
select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_activity_items','operation','delete',
  'id',(select id from rotation_ids where dedupe_key = 'arxiv:os57-owner-delete')));
commit;
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'arxiv:os57-owner-delete')
  and not exists(select 1 from public.life_rotation_holds where activity_id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-owner-delete')),
  'a first-party explicit delete is not mistaken for a provider rotation');
update public.life_row_actions set snoozed_until = statement_timestamp()-interval '1 second'
  where target_id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-due');
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(exists(select 1 from public.life_activity_triage_v where title = 'OS57 due'), 'a due held row returns without a provider re-observation');
select life_test.claim('other');
select life_test.ok(not exists(select 1 from public.life_rotation_holds), 'rotation holds remain owner isolated');
select life_test.claim('owner',true);
select life_test.ok(not exists(select 1 from public.life_rotation_holds), 'OAuth cannot read first-party holds');
commit;
update lemma_life.sync_connections set next_sync_at = statement_timestamp()-interval '1 second'
  where user_id = life_test.id('owner') and provider = 'arxiv';
begin;
set local role service_role;
select life_test.ok(life_test.refresh_arxiv('[{"key":"os57-due","title":"OS57 due returned","kind":"web","summary":"Updated source","url":"https://arxiv.org/abs/2612.01234v2"}]'),
  'same-key provider re-observation completed');
commit;
select life_test.ok(exists(select 1 from public.life_activity_items where id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-due')
  and title = 'OS57 due returned' and not dismissed) and not exists(select 1 from public.life_rotation_holds where activity_id =
  (select id from rotation_ids where dedupe_key = 'arxiv:os57-due')), 're-observation clears the hold on the same identity');
update public.life_activity_items set occurred_at = now()-interval '2 days',expires_at = now()-interval '1 day'
  where id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-ttl');
select lemma_life.purge_expired_data();
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'arxiv:os57-ttl')
  and not exists(select 1 from public.life_rotation_holds where activity_id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-ttl'))
  and not exists(select 1 from public.life_row_actions where target_id = (select id from rotation_ids where dedupe_key = 'arxiv:os57-ttl')),
  'TTL purge removes the held row, state and hold without extending retention');
begin;
set local role service_role;
select public.life_sync_control(life_test.id('owner'),'arxiv','disconnect');
commit;
select life_test.ok(not exists(select 1 from public.life_rotation_holds where user_id = life_test.id('owner'))
  and exists(select 1 from public.life_activity_items where dedupe_key = 'arxiv:os57-due'),
  'disconnect removes only held rows and preserves ordinary history under its TTL');
begin;
set local role service_role;
select public.life_sync_control(life_test.id('owner'),'arxiv','connect','{"query":"analysis"}');
select life_test.ok(life_test.refresh_arxiv('[{"key":"os57-source-delete","title":"OS57 source delete","kind":"web","url":"https://arxiv.org/abs/2612.01235"}]'),
  'reconnected provider indexed a source-deletion fixture');
commit;
begin;
set local role authenticated;
select life_test.claim('owner');
select public.life_triage_command(jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','done',
  'id',(select id from public.life_activity_items where dedupe_key = 'arxiv:os57-source-delete')));
commit;
update lemma_life.sync_connections set next_sync_at = statement_timestamp()-interval '1 second'
  where user_id = life_test.id('owner') and provider = 'arxiv';
begin;
set local role service_role;
select life_test.ok(life_test.refresh_arxiv('[]'), 'source-deletion fixture was held during rotation');
commit;
begin;
set local role authenticated;
select life_test.claim('owner');
select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),'resource','life_sources','operation','delete',
  'id',(select source_id from rotation_ids limit 1)));
commit;
select life_test.ok(not exists(select 1 from public.life_activity_items where dedupe_key = 'arxiv:os57-source-delete')
  and not exists(select 1 from public.life_rotation_holds where user_id = life_test.id('owner')),
  'explicit source deletion removes held content before the existing FK detaches ordinary history');

-- Ordinary Gmail delivery records have activity kind mail. Classification and
-- search are projections in the v8 view; no provider or legacy row is rewritten.
insert into public.life_sources(user_id,id,kind,label,enabled) values
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000001','gmail','Owner Gmail',true);
insert into public.life_activity_items(user_id,id,source_id,dedupe_key,kind,title,summary,expires_at) values
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000002','57050000-0000-4000-8000-000000000001','gmail:delivery','mail','Notebook delivery','Delivery to mailroom. ETA: 10 Dec 2026.',now()+interval '30 days'),
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000003','57050000-0000-4000-8000-000000000001','gmail:bounce','mail','Mail delivery subsystem','Undelivered mail',now()+interval '30 days');
insert into public.life_mail_messages(user_id,id,source_id,message_key,dedupe_key,subject,snippet,expires_at) values
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000004','57050000-0000-4000-8000-000000000001','delivery','gmail:delivery','Notebook delivery','Delivery to mailroom. ETA: 10 Dec 2026.',now()+interval '30 days'),
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000005','57050000-0000-4000-8000-000000000001','bounce','gmail:bounce','Mail delivery subsystem','Undelivered mail',now()+interval '30 days');
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(exists(select 1 from public.life_mail_triage_v where subject = 'Notebook delivery'
  and mail_kind = 'delivery' and activity_kind = 'mail' and search_text ilike '%Owner Gmail%' and search_text ilike '%mailroom%')
  and exists(select 1 from public.life_mail_triage_v where subject = 'Mail delivery subsystem' and mail_kind = 'mail'),
  'normal indexed deliveries are filterable/searchable while bounces remain mail');
select life_test.ok(exists(select 1 from public.calendar_blocks b join public.life_calendar_details d using(user_id,id)
  where d.place = 'Room 327' and d.link = 'https://seminars.lemma.test/reading'),
  'the owner can still read saved Calendar details after the original Life source expired');
commit;

-- Append a server-read owner web result to a typed saved collection.
insert into public.life_proposals(user_id,id,kind,title,payload) values
  (life_test.id('owner'),'57060000-0000-4000-8000-000000000001','collection','Typed reading list','{"rows":[]}');
insert into public.life_collections(user_id,id,proposal_id,title,columns) values
  (life_test.id('owner'),'57060000-0000-4000-8000-000000000002','57060000-0000-4000-8000-000000000001','Typed reading list',
    '[{"name":"Title","key":"title","type":"text"},{"name":"Source","key":"sourceURL","type":"url"},{"name":"Pages","key":"pages","type":"number"},{"name":"Read","key":"read","type":"boolean"}]');
insert into public.life_collection_rows(user_id,collection_id,position,title,url,note,data) values
  (life_test.id('owner'),'57060000-0000-4000-8000-000000000002',500,'Original sibling','https://arxiv.org/abs/2612.01230','Keep this','{"title":"Original sibling","pages":2,"read":true}');
insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,summary,expires_at) values
  (life_test.id('owner'),'57060000-0000-4000-8000-000000000003','os57-append','web','Indexed result','Source note',now()+interval '7 days'),
  (life_test.id('other'),'57060000-0000-4000-8000-000000000004','os57-foreign-append','web','Private other result','Private note',now()+interval '7 days');
insert into lemma_life.sync_activity_metadata(user_id,activity_id,external_url) values
  (life_test.id('owner'),'57060000-0000-4000-8000-000000000003','https://arxiv.org/abs/2612.01234'),
  (life_test.id('other'),'57060000-0000-4000-8000-000000000004','https://arxiv.org/abs/2612.01235');
begin;
set local role authenticated;
select life_test.claim('owner');
with request as (select '{"operationId":"57060000-0000-4000-8000-000000000010","id":"57060000-0000-4000-8000-000000000002",
  "version":1,"change":"add","sourceId":"57060000-0000-4000-8000-000000000003"}'::jsonb p)
insert into life_triage_test select 'append web',p,public.life_collection_change(p) from request;
select life_test.ok(exists(select 1 from public.life_collection_rows where collection_id = '57060000-0000-4000-8000-000000000002'
  and position = 1 and title = 'Indexed result' and url = 'https://arxiv.org/abs/2612.01234' and note = 'Source note'
  and data = '{"title":"Indexed result","sourceURL":"https://arxiv.org/abs/2612.01234","pages":null,"read":null}'),
  'append uses an available slot and projects known values into declared types without inventing numbers or booleans');
select life_test.ok((select public.life_collection_change(request) = result from life_triage_test where label = 'append web')
  and (select count(*) = 2 from public.life_collection_rows where collection_id = '57060000-0000-4000-8000-000000000002'),
  'a lost append acknowledgement replays without adding another reference');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57060000-0000-4000-8000-000000000011","id":"57060000-0000-4000-8000-000000000002",
  "version":1,"change":"add","sourceId":"57060000-0000-4000-8000-000000000003"}')$q$,'40001');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57060000-0000-4000-8000-000000000012","id":"57060000-0000-4000-8000-000000000002",
  "version":2,"change":"add","sourceId":"57060000-0000-4000-8000-000000000004"}')$q$,'P0002');
select life_test.claim('other');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57060000-0000-4000-8000-000000000013","id":"57060000-0000-4000-8000-000000000002",
  "version":2,"change":"add","sourceId":"57060000-0000-4000-8000-000000000004"}')$q$,'40001');
select life_test.claim('owner',true);
select life_test.denies($q$select public.life_collection_change('{"operationId":"57060000-0000-4000-8000-000000000014","id":"57060000-0000-4000-8000-000000000002",
  "version":2,"change":"add","sourceId":"57060000-0000-4000-8000-000000000003"}')$q$);
select life_test.claim('owner');
select life_test.ok(public.life_undo_saved_change('57060000-0000-4000-8000-000000000010'), 'owner can undo adding a web result');
select life_test.ok((select count(*) = 1 from public.life_collection_rows where collection_id = '57060000-0000-4000-8000-000000000002')
  and exists(select 1 from public.life_collection_rows where collection_id = '57060000-0000-4000-8000-000000000002'
  and position = 500 and data = '{"title":"Original sibling","pages":2,"read":true}'), 'append Undo preserves the exact neighboring reference');
commit;
insert into public.life_collection_rows(user_id,collection_id,position,title,note,data)
  select life_test.id('owner'),'57060000-0000-4000-8000-000000000002',slot,'Capacity fixture','','{}' from generate_series(1,499) slot;
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.denies($q$select public.life_collection_change('{"operationId":"57060000-0000-4000-8000-000000000015","id":"57060000-0000-4000-8000-000000000002",
  "version":3,"change":"add","sourceId":"57060000-0000-4000-8000-000000000003"}')$q$,'22023');
select life_test.ok((select count(*) = 500 from public.life_collection_rows where collection_id = '57060000-0000-4000-8000-000000000002'),
  'capacity refusal does not mutate the collection');
commit;

-- Reading progress is first-party and follows the reference through slot changes.
insert into public.life_proposals(user_id,id,kind,title,payload) values
  (life_test.id('owner'),'57a70000-0000-4000-8000-000000000001','collection','Study references','{"rows":[]}');
insert into public.life_collections(user_id,id,proposal_id,title,columns) values
  (life_test.id('owner'),'57a70000-0000-4000-8000-000000000002','57a70000-0000-4000-8000-000000000001',
    'Study references','[]');
insert into public.life_collection_rows(user_id,collection_id,position,title,url,data,reference_id) values
  (life_test.id('owner'),'57a70000-0000-4000-8000-000000000002',1,'Closed sets','https://reading.lemma.test/closed','{}',
    '57a70000-0000-4000-8000-000000000003'),
  (life_test.id('owner'),'57a70000-0000-4000-8000-000000000002',7,'Continuity',null,'{}',
    '57a70000-0000-4000-8000-000000000004');

begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_collection_reference_status('57a70000-0000-4000-8000-000000000002',
  '57a70000-0000-4000-8000-000000000003','read',true),'the owner can record an opened reference');
select life_test.ok(public.life_collection_reference_status('57a70000-0000-4000-8000-000000000002',
  '57a70000-0000-4000-8000-000000000003','prepared',true),'the owner can prepare a reference');
select life_test.denies($q$update public.life_collection_rows set prepared_at=now()$q$);
select life_test.claim('owner',true);
select life_test.denies($q$select public.life_collection_reference_status('57a70000-0000-4000-8000-000000000002',
  '57a70000-0000-4000-8000-000000000003','prepared',false)$q$);
select life_test.claim('other');
select life_test.denies($q$select public.life_collection_reference_status('57a70000-0000-4000-8000-000000000002',
  '57a70000-0000-4000-8000-000000000003','read',false)$q$,'P0002');
select life_test.claim('owner');
select life_test.ok(public.life_collection_change('{"operationId":"57a70000-0000-4000-8000-000000000005",
  "id":"57a70000-0000-4000-8000-000000000002","version":1,"change":"move","position":1,"toPosition":7}')->>'status'
    = 'applied','reference status does not advance the structural version');
select life_test.ok(exists(select 1 from public.life_collection_rows where reference_id = '57a70000-0000-4000-8000-000000000003'
  and position = 7 and read_at is not null and prepared_at is not null)
  and exists(select 1 from public.life_collection_rows where reference_id = '57a70000-0000-4000-8000-000000000004'
  and position = 1 and read_at is null and prepared_at is null),'both reference statuses follow the moved row');
select life_test.ok(public.life_collection_change('{"operationId":"57a70000-0000-4000-8000-000000000006",
  "id":"57a70000-0000-4000-8000-000000000002","version":2,"change":"remove","position":7}')->>'status'
    = 'applied','the owner can remove a prepared reference');
select life_test.ok(public.life_undo_saved_change('57a70000-0000-4000-8000-000000000006'),'the owner can restore it');
select life_test.ok(exists(select 1 from public.life_collection_rows where reference_id = '57a70000-0000-4000-8000-000000000003'
  and position = 7 and read_at is not null and prepared_at is not null),'Undo restores the same reference with its progress');
commit;

begin;
select life_test.claim('owner');
set local role service_role;
select life_test.denies($q$select public.life_collection_reference_status('57a70000-0000-4000-8000-000000000002',
  '57a70000-0000-4000-8000-000000000003','read',false)$q$);
commit;

with result as (
  select lemma_life.mcp_get(life_test.id('owner'),
    '{"handle":"collection:57a70000-0000-4000-8000-000000000002","part":"body"}',now())#>'{value,item,rows,1}' as row
)
select life_test.ok(row->>'title' = 'Closed sets' and not (row ?| array['reference_id','read_at','prepared_at']),
  'Life MCP returns the existing collection fields without exposing owner progress') from result;

-- PostgreSQL counts Unicode code points. A title edit must not trim or shorten
-- an existing body at the valid boundary, including its surrounding spaces.
insert into public.memories(user_id,id,title,body,updated_at) values
  (life_test.id('owner'),'57070000-0000-4000-8000-000000000001','Unicode notes',
   '  🙂'||repeat('a',7999)||'  ','2026-11-02T09:00:00.123456Z');
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_memory_change(jsonb_build_object(
  'operationId','57070000-0000-4000-8000-000000000002','id','57070000-0000-4000-8000-000000000001',
  'version','2026-11-02T09:00:00.123456Z','change','edit','title','Renamed Unicode notes',
  'body','  🙂'||repeat('a',7999)||'  ','categoryId',null))->>'status' = 'applied',
  'the title-only Unicode edit is accepted at the database character limit');
select life_test.ok(exists(select 1 from public.life_memory_index_v where id = '57070000-0000-4000-8000-000000000001'
  and title = 'Renamed Unicode notes' and body = '  🙂'||repeat('a',7999)||'  '),
  'title-only edit preserves every body character and existing surrounding whitespace');
select life_test.ok(public.life_undo_saved_change('57070000-0000-4000-8000-000000000002'),
  'the Unicode title edit remains undoable');
select life_test.ok(exists(select 1 from public.life_memory_index_v where id = '57070000-0000-4000-8000-000000000001'
  and title = 'Unicode notes' and body = '  🙂'||repeat('a',7999)||'  '),
  'Unicode Undo restores the exact original memory');
commit;

-- Following a delivery changes the existing Today card under owner scope.
select life_test.ok(lemma_life.delivery_complete('Notebook delivered',null)
  and lemma_life.delivery_complete('Notebook parcel','Your Amazon package has been delivered.')
  and lemma_life.delivery_complete(null,'Your parcel has been delivered and is ready for pickup.'),
  'plain confirmation, a carrier name and a pickup detail all end a delivery');
select life_test.ok(not lemma_life.delivery_complete('Will the parcel be delivered today?',null)
  and not lemma_life.delivery_complete('Notebook parcel','Your parcel will be delivered by Friday.')
  and not lemma_life.delivery_complete(null,'Your package was not delivered today.')
  and not lemma_life.delivery_complete('Notebook to be delivered today',null),
  'an estimate, negative status or question is not confirmed delivery');
insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,summary,occurred_at,expires_at) values
  (life_test.id('owner'),'57140000-0000-4000-8000-000000000001','today-newer-delivery','delivery','Newer ordinary delivery',
    'On the way',statement_timestamp(),statement_timestamp()+interval '14 days'),
  (life_test.id('owner'),'57140000-0000-4000-8000-000000000002','today-older-delivery','order','Older followed delivery',
    'On the way',statement_timestamp()-interval '10 days',statement_timestamp()+interval '14 days'),
  (life_test.id('owner'),'57140000-0000-4000-8000-000000000005','today-delivery-mail','mail','Notebook parcel',
    'On the way',statement_timestamp(),statement_timestamp()+interval '14 days');
insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,subject,snippet,expires_at) values
  (life_test.id('owner'),'57140000-0000-4000-8000-000000000003','today-delivery-mail','today-delivery-mail',
    'Notebook parcel','Your parcel will be delivered by Friday.',statement_timestamp()+interval '14 days'),
  (life_test.id('owner'),'57140000-0000-4000-8000-000000000004','today-not-delivery','today-not-delivery',
    'Mail delivery subsystem','Undelivered mail',statement_timestamp()+interval '14 days');
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,rows,0,title}' = 'Newer ordinary delivery',
  'Today uses its ordinary highlight before an explicit selection');
select life_test.ok(public.life_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003') is false,
  'a delivery promise is an eligible unselected delivery');
select life_test.denies($q$select public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000004',true)$q$,'22023');
select life_test.ok(public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',true)
  and public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',true),
  'switching on twice records the same selection');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,rows,0,title}' = 'Newer ordinary delivery'
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,id}' = '57140000-0000-4000-8000-000000000005'
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' = 'Notebook parcel'
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,detail}' = 'Following delivery',
  'Today includes the selected mail without replacing the legacy rows or projecting the snippet');
select life_test.denies($q$select count(*) from public.life_today_delivery_pins$q$);
select life_test.denies($q$update public.life_today_delivery_pins set followed_at = statement_timestamp()$q$);
select life_test.claim('other');
select life_test.ok(public.life_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003') is null,
  'another owner cannot read the selection');
select life_test.denies($q$select public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',true)$q$,'22023');
select life_test.claim('owner',true);
select life_test.ok(public.life_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003') is null,
  'OAuth cannot read a first-party selection');
select life_test.denies($q$select public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',false)$q$);
select life_test.claim('owner');
select life_test.ok(not public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',false),
  'switching off removes the selection');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' is null,
  'switching off removes the optional highlight');
select life_test.ok(public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',true),
  'the owner can follow the delivery again');
commit;
begin;
set local role service_role;
select life_test.claim('owner');
select life_test.ok(lemma_life.home_card() -> 'followed_delivery' is null,
  'a service session projecting the ordinary card does not expose an owner follow');
select life_test.denies($q$select public.life_set_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003',false)$q$);
commit;
update public.life_activity_items set summary = 'Notebook delivered.' where id = '57140000-0000-4000-8000-000000000005';
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' is null,
  'an explicitly confirmed related activity ends the selected mail delivery');
commit;
delete from public.life_activity_items where id = '57140000-0000-4000-8000-000000000005';
update public.life_mail_messages set snippet = 'Your Amazon package has been delivered and is ready for pickup.'
  where id = '57140000-0000-4000-8000-000000000003';
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_today_delivery_pin('mail','57140000-0000-4000-8000-000000000003') is null
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' is null,
  'explicit provider completion stops the Today highlight');
select life_test.ok(public.life_set_today_delivery_pin('activity','57140000-0000-4000-8000-000000000002',true),
  'a retained activity can be followed outside the ordinary Today window');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' = 'Older followed delivery',
  'Today uses the retained activity while it is still valid');
commit;
update public.life_activity_items set expires_at = statement_timestamp()-interval '1 second'
  where id = '57140000-0000-4000-8000-000000000002';
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_today_delivery_pin('activity','57140000-0000-4000-8000-000000000002') is null
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,title}' is null,
  'expiry stops the selection without postponing the source retention deadline');
commit;
delete from public.life_activity_items where id = '57140000-0000-4000-8000-000000000002';
delete from public.life_mail_messages where id = '57140000-0000-4000-8000-000000000003';
select life_test.ok(not exists(select 1 from public.life_today_delivery_pins where target_id in
  ('57140000-0000-4000-8000-000000000002','57140000-0000-4000-8000-000000000003')),
  'source deletion cascades to both selection kinds');

-- Gmail saves each update under its own message key, even for one shipment.
begin;
insert into public.life_sources(user_id,id,kind,label,enabled) values
  (life_test.id('owner'),'57150000-0000-4000-8000-000000000001','gmail','Separate owner mailbox',true),
  (life_test.id('other'),'57050000-0000-4000-8000-000000000001','gmail','Other Gmail',true);
insert into public.life_activity_items(user_id,id,source_id,dedupe_key,kind,title,summary,occurred_at,expires_at) values
  (life_test.id('owner'),'57150000-0000-4000-8000-000000000002','57050000-0000-4000-8000-000000000001',
    'gmail:notebook-shipped','mail','Notebook parcel','Your parcel has shipped. Tracking reference: NBOOK-482163.',
    now()-interval '2 days',now()+interval '14 days');
insert into public.life_mail_messages(user_id,id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at) values
  (life_test.id('owner'),'57150000-0000-4000-8000-000000000003','57050000-0000-4000-8000-000000000001',
    'gmail:notebook-shipped','gmail:notebook-shipped','Notebook parcel','Your parcel has shipped. Tracking reference: NBOOK-482163.',
    now()-interval '2 days',now()+interval '14 days');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.life_set_today_delivery_pin('mail','57150000-0000-4000-8000-000000000003',true),
  'an indexed Gmail dispatch can be followed');
select life_test.ok(public.life_workspace_home(false,false) #>> '{life,followed_delivery,id}' = '57150000-0000-4000-8000-000000000002',
  'Today follows the original indexed shipment');

reset role;
insert into public.life_mail_messages(user_id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at) values
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000001','gmail:notebook-unrelated','gmail:notebook-unrelated',
    'Notebook parcel delivered','Tracking number: NBOOK-492163.',now()-interval '1 day',now()+interval '14 days'),
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000001','gmail:notebook-old','gmail:notebook-old',
    'Notebook parcel delivered','Tracking number: NBOOK-482163.',now()-interval '3 days',now()+interval '14 days'),
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000001','gmail:notebook-expected','gmail:notebook-expected',
    'Notebook parcel status','Your parcel will be delivered by Friday. Tracking number: NBOOK-482163.',
    now()-interval '1 day',now()+interval '14 days'),
  (life_test.id('owner'),'57150000-0000-4000-8000-000000000001','gmail:notebook-other-mailbox','gmail:notebook-other-mailbox',
    'Notebook parcel delivered','Tracking number: NBOOK-482163.',now()-interval '1 day',now()+interval '14 days'),
  (life_test.id('other'),'57050000-0000-4000-8000-000000000001','gmail:notebook-delivered','gmail:notebook-delivered',
    'Notebook parcel delivered','Tracking number: NBOOK-482163.',now()-interval '1 day',now()+interval '14 days');
set local role authenticated;
select life_test.ok(public.life_today_delivery_pin('mail','57150000-0000-4000-8000-000000000003') is true
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,id}' = '57150000-0000-4000-8000-000000000002',
  'an unrelated, earlier, in-transit or other-mailbox update leaves the followed shipment active');

reset role;
insert into public.life_mail_messages(user_id,source_id,message_key,dedupe_key,subject,snippet,received_at,expires_at) values
  (life_test.id('owner'),'57050000-0000-4000-8000-000000000001','gmail:notebook-delivered','gmail:notebook-delivered',
    'Notebook parcel delivered','Tracking number: nbook-482163.',now()-interval '12 hours',now()+interval '14 days');
set local role authenticated;
select life_test.ok(public.life_today_delivery_pin('mail','57150000-0000-4000-8000-000000000003') is null
  and public.life_workspace_home(false,false) #>> '{life,followed_delivery,id}' is null
  and public.life_workspace_home(false,false) #>> '{life,rows,0,title}' = 'Newer ordinary delivery',
  'a separate confirmed Gmail delivery for the same tracking reference ends the follow');
select life_test.denies($q$select public.life_set_today_delivery_pin('mail','57150000-0000-4000-8000-000000000003',true)$q$,'22023');
rollback;

select life_test.ok(
  lemma_life.delivery_tracking_reference('Tracking number is 482163',null) = '482163'
  and lemma_life.delivery_tracking_reference(null,rpad('Tracking reference: NBOOK-482163. ',200,'x')) = 'nbook-482163',
  'complete tracking references survive ordinary sentence and field boundaries');
select life_test.ok(
  lemma_life.delivery_tracking_reference('Tracking reference: NBOOK-482 [phone or account number].',null) is null
  and lemma_life.delivery_tracking_reference('Tracking reference: NBOOK-482.163',null) is null
  and lemma_life.delivery_tracking_reference(null,lpad(' Tracking reference: NBOOK-482',200,'x')) is null
  and lemma_life.delivery_tracking_reference(
    'Tracking number: NBOOK-482163. Tracking ID: OTHER-482163.',null) is null,
  'partial, masked and ambiguous tracking references cannot clear a delivery follow');

-- An account purge with an active sync lease is cleanup, never rotation. It
-- must erase triage without recreating private journal entries during the sweep.
begin;
set local role service_role;
select public.life_sync_control(life_test.id('owner'),'arxiv','connect','{"query":"analysis"}');
select life_test.ok(life_test.refresh_arxiv('[{"key":"os57-purge","title":"OS57 purge","kind":"web","url":"https://arxiv.org/abs/2612.01236"}]'),
  'account cleanup fixture is indexed through the real provider path');
commit;
begin;
set local role authenticated;
select life_test.claim('owner');
select public.life_triage_command(jsonb_build_object('operationId',gen_random_uuid(),'kind','activity','action','done',
  'id',(select id from public.life_activity_items where dedupe_key = 'arxiv:os57-purge')));
commit;
update lemma_life.sync_connections set next_sync_at = statement_timestamp()-interval '1 second'
  where user_id = life_test.id('owner') and provider = 'arxiv';
begin;
set local role service_role;
select life_test.ok(exists(select 1 from public.life_sync_claim() q(job)
  where q.job->>'owner' = life_test.id('owner')::text and q.job->>'provider' = 'arxiv'),
  'the provider has a live lease before cleanup');
select public.lemma_begin_account_delete(life_test.id('owner'));
commit;
begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.denies($q$select public.life_triage_command(jsonb_build_object('operationId',gen_random_uuid(),
  'kind','activity','action','dismiss','id',(select id from public.life_activity_items where dedupe_key = 'arxiv:os57-purge')))$q$);
commit;
begin;
set local role service_role;
select life_test.ok(public.lemma_purge_account_rows(life_test.id('owner'))->>'status' = 'purged',
  'real account cleanup completes with a triaged result and active provider lease');
commit;
select life_test.ok(not exists(select 1 from public.life_row_actions where user_id = life_test.id('owner'))
  and not exists(select 1 from public.life_rotation_holds where user_id = life_test.id('owner'))
  and not exists(select 1 from public.actions where user_id = life_test.id('owner')),
  'account cleanup leaves no Life decisions, holds, or recreated history');
select life_test.ok(exists(select 1 from public.life_activity_items where user_id = life_test.id('other')),
  'account cleanup preserves the other owner');
