-- Run in the disposable migration replay from tests/mcp/sql/today-needs-you.mjs.
begin;

create temporary table today_owners as
select name,gen_random_uuid() as owner_id,gen_random_uuid() as user_session,gen_random_uuid() as oauth_id,
  gen_random_uuid() as chat_session,gen_random_uuid() as client_id,gen_random_uuid() as phone,gen_random_uuid() as phone_key,
  gen_random_uuid() as drive_id,gen_random_uuid() as untouched_drive,gen_random_uuid() as grant_id,gen_random_uuid() as grant_request,
  gen_random_uuid() as site_request,gen_random_uuid() as subject_id,gen_random_uuid() as project_id,gen_random_uuid() as book,
  gen_random_uuid() as reading_section,gen_random_uuid() as research_id,gen_random_uuid() as deadline,gen_random_uuid() as date_only,gen_random_uuid() as bill
from (values ('Owner'),('Other')) fixture(name);
grant select on today_owners to authenticated,service_role;

create function pg_temp.today_assert(condition boolean,description text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'OS-L52 %',description; end if;
end
$$;

create function pg_temp.today_identity(p_name text,p_oauth boolean default false)
returns void language sql as $$
  select set_config('request.jwt.claims',(jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'aud','authenticated','role','authenticated','is_anonymous',false,'sub',owner_id,
    'session_id',case when p_oauth then chat_session else user_session end)
    || case when p_oauth then jsonb_build_object('client_id',oauth_id) else '{}'::jsonb end)::text,true)
  from today_owners where name = p_name
$$;

create function pg_temp.today_data()
returns jsonb language sql as $$select public.home_summary()->'needsYou'$$;

create function pg_temp.seed_today_owner(p_name text) returns void language plpgsql as $$
begin
  insert into auth.users(id) select owner_id from (select * from today_owners where name = p_name) fixture_owner;
  insert into auth.oauth_clients(id) select oauth_id from (select * from today_owners where name = p_name) fixture_owner;
  insert into auth.sessions(id,user_id,oauth_client_id)
    select user_session,owner_id,null::uuid from (select * from today_owners where name = p_name) fixture_owner union all select chat_session,owner_id,oauth_id from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.settings(user_id,connector_secret,time_zone)
    select owner_id,replace(owner_id::text,'-','')||repeat('0',16),'Asia/Kolkata' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.money_settings(user_id,time_zone) select owner_id,'UTC' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.subjects(user_id,id,name,glyph,hue) select owner_id,subject_id,'Logic','L','cyan' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.projects(user_id,id,subject_id,slug,title,goal,status)
    select owner_id,project_id,subject_id,'logic',name||' path','Write proofs','active' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.sources(user_id,id,project_id,title,short,status,page_count)
    select owner_id,book,project_id,name||' book','book','ready',10 from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.reader_sections(user_id,id,source_id,ord,kind,title,structure_version)
    select owner_id,reading_section,book,0,'chapter','Introduction',1 from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.reader_positions(user_id,source_id,section_id,layer)
    select owner_id,book,reading_section,'original' from (select * from today_owners where name = p_name) fixture_owner;

  insert into public.money_obligations(user_id,id,label,kind,amount_minor,due_on)
    select owner_id,bill,name||' bill','bill',124000,(statement_timestamp() at time zone 'UTC')::date+3 from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.money_obligations(user_id,label,kind,amount_minor,due_on,status)
    select owner_id,label,kind,500,(statement_timestamp() at time zone 'UTC')::date+days,status
    from (select * from today_owners where name = p_name) fixture_owner cross join (values ('Later','bill',4,'scheduled'),('Past','bill',-1,'scheduled'),
      ('Income','income',1,'scheduled'),('Already paid','bill',1,'paid')) fixture(label,kind,days,status);
  insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,summary,occurred_at,expires_at)
    select owner_id,deadline,'exact','deadline',name||' deadline','Submit the problem set',now()+interval '1 day',now()+interval '1 week'
      from (select * from today_owners where name = p_name) fixture_owner
    union all select owner_id,date_only,'date','deadline',name||' all day','Submit the form',
      (now() at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata',now()+interval '1 week'
      from (select * from today_owners where name = p_name) fixture_owner
    union all select owner_id,gen_random_uuid(),'manual','deadline','Manual entry','',now()+interval '1 day',now()+interval '1 week'
      from (select * from today_owners where name = p_name) fixture_owner
    union all select owner_id,gen_random_uuid(),'unknown','deadline','Unknown calendar time','',now()+interval '1 day',now()+interval '1 week'
      from (select * from today_owners where name = p_name) fixture_owner;
  insert into lemma_life.sync_activity_metadata(user_id,activity_id,schedule_precision,schedule_date)
    select user_id,id,case dedupe_key when 'date' then 'date' when 'unknown' then 'unknown' else 'exact' end,
      case dedupe_key when 'date' then (now() at time zone 'Asia/Kolkata')::date end
    from public.life_activity_items where user_id in (select owner_id from (select * from today_owners where name = p_name) fixture_owner);
  insert into public.life_mail_messages(user_id,message_key,dedupe_key,subject,expires_at)
    select user_id,dedupe_key,dedupe_key,title,now()+interval '1 week' from public.life_activity_items
    where user_id in (select owner_id from (select * from today_owners where name = p_name) fixture_owner) and dedupe_key <> 'manual';

  insert into public.life_policy(user_id,enabled) select owner_id,true from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.app_devices(user_id,id,device_key,platform,label)
    select owner_id,phone,'today-fixture-phone','android','Fixture phone' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.life_device_keys(user_id,id,app_device_id,label,purpose,public_key,key_id)
    select owner_id,phone_key,phone,'Phone result key','device',
      decode('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978','hex'),repeat('a',64) from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.life_clients(user_id,id,oauth_client_id,label,status)
    select owner_id,client_id,oauth_id,'Fixture chat','active' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner_id,grant_request,client_id,'life.browser',900,0,now()-interval '1 minute',now()+interval '4 minutes','approved',now()
    from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
    select owner_id,grant_id,client_id,grant_request,'life.browser',0,now(),now()+interval '15 minutes' from (select * from today_owners where name = p_name) fixture_owner;
  insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,state,client_id,expires_at)
    select owner_id,drive_id,phone,0,'drive',name||' Drive','active',client_id,now()+interval '10 minutes' from (select * from today_owners where name = p_name) fixture_owner
    union all
    select owner_id,untouched_drive,phone,0,'drive',name||' alternate Drive','paused',client_id,now()+interval '10 minutes' from (select * from today_owners where name = p_name) fixture_owner;
  insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
    select owner_id,drive_id,1 from (select * from today_owners where name = p_name) fixture_owner;
  insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
    select owner_id,drive_id,client_id,'life.browser',grant_id,1 from (select * from today_owners where name = p_name) fixture_owner;
end
$$;
select pg_temp.seed_today_owner('Owner');
commit;
begin;
select pg_temp.seed_today_owner('Other');
commit;

begin;
set local role service_role;
select pg_temp.today_assert(public.life_site_access_request(owner_id,oauth_id,chat_session,
  extract(epoch from now()+interval '4 minutes')::bigint,drive_id,gen_random_uuid(),site_request,
  jsonb_build_object('origin','https://'||lower(name)||'.example.org','level','read-only','reason','Read course notes'))
  #>>'{value,status}' = 'pending','ordinary OS-L38 tool queues the approval') from today_owners;
reset role;

create temporary table today_commands as
select o.name,o.owner_id,o.phone,o.drive_id,o.untouched_drive,r.command_id,
  gen_random_uuid() as denial,gen_random_uuid() as second_denial,gen_random_uuid() as third_denial,gen_random_uuid() as claimed_denial
from today_owners o join lemma_life.site_access_requests r on (r.user_id,r.request_id) = (o.owner_id,o.site_request);
grant select on today_commands to authenticated,service_role;

-- The disposable SQL environment has no Realtime server. Capture the existing
-- private wire event so Open and Undo exercise their actual wake branch.
create schema realtime;
create temporary table today_wakes(payload jsonb,event text,topic text,private boolean);
-- OS-L60 also sends site_access_epoch on the same private topics whenever a rule
-- revision, grant or key changes (a Drive session start advances the revision).
-- Keep those apart so the command-wake assertions below stay exact, and check
-- them on their own after the Watch wake.
create temporary table today_epochs(payload jsonb,topic text,private boolean);
create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
  insert into pg_temp.today_wakes select $1,$2,$3,$4 where $2 is distinct from 'site_access_epoch';
  insert into pg_temp.today_epochs select $1,$3,$4 where $2 = 'site_access_epoch';
$$;

-- Keep the real Stop/push integration and capture only its HTTP transport.
create schema net;
create schema vault;
create table vault.decrypted_secrets(name text,decrypted_secret text);
insert into vault.decrypted_secrets values ('push_shared_secret','fixture-only-push-secret');
create temporary table today_stop_wakes(url text,body jsonb);
create function net.http_post(url text,body jsonb default '{}'::jsonb,params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,timeout_milliseconds integer default 1000)
returns bigint language plpgsql as $$
begin
  insert into pg_temp.today_stop_wakes values (url,body);
  return 1;
end
$$;

-- OS-F10K: inspect the real five-family projection without changing the Today fixtures.
savepoint os_f10k_projection;
-- log_change() records one action per transaction, and an action may touch one owner only.
-- This fixture file is one transaction and needs rows for two owners, so seed them with the
-- change-log triggers off; the guard itself stays untouched and is exercised elsewhere.
set local session_replication_role=replica;
insert into public.proposals(user_id,id,project_id,kind,payload,origin,reason)
select owner_id,site_request,project_id,'card',jsonb_build_object('front',name||' fixture question','back','Answer'),'other','Fixture study'
from today_owners;
insert into public.life_proposals(user_id,id,kind,title,payload)
select owner_id,site_request,'note',name||' fixture note','{"body":"Fixture"}'::jsonb from today_owners;
insert into public.money_proposals(user_id,id,kind,title,patch,reason,snapshot_hash,expires_at)
select owner_id,site_request,'categorise',name||' fixture money','{}'::jsonb,'Fixture money',repeat('a',64),now()+interval '1 hour'
from today_owners;
set local session_replication_role=origin;

set local role authenticated;
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(
  (select count(distinct family) from public.approval_inbox)=5
  and (select count(*) from public.approval_inbox where request_id in
    (select 'study:'||site_request from today_owners where name='Owner'
      union all select 'life:'||site_request from today_owners where name='Owner'
      union all select 'money:'||site_request from today_owners where name='Owner'))=3
  and not exists(select 1 from public.approval_inbox where title like 'Other fixture%'),
  'OS-F10K five families, owner isolation and family-qualified colliding UUIDs');
select pg_temp.today_assert(
  (select count(*) from public.approval_inbox where family='browser' and live
    and title='https://owner.example.org' and preview->>'kind'='site_access'
    and not (preview ?| array['fingerprint','signature','command','signed_request']))=1
  and (select count(*) from public.approval_inbox where family='browser')=1,
  'OS-F10K only the owner browser request and safe preview');
do $metadata$
begin
  begin
    update public.proposals set confidence=1,decided_by='owner' where id=
      (select site_request from today_owners where name='Owner');
    raise exception 'OS-F10K direct provenance write was not rejected';
  exception when insufficient_privilege then null;
  end;
end
$metadata$;
-- OS-F11: decide() routes by family and keeps each target's own checks.
do $decide_route$
declare
  fixture uuid:=(select site_request from today_owners where name='Owner');
begin
  if public.approval_decide('study:'||fixture,'reject')->>'status'<>'rejected' then raise exception 'OS-F11 study decide'; end if;
  if (select p.status||p.decided_by from public.proposals p where p.id=fixture)<>'rejectedowner' then
    raise exception 'OS-F11 decide did not reject a study request and record the owner';
  end if;
  if public.approval_decide('money:'||fixture,'reject')->>'status'<>'rejected' then raise exception 'OS-F11 money decide'; end if;
  if (select p.status||p.decided_by from public.money_proposals p where p.id=fixture)<>'rejectedowner' then
    raise exception 'OS-F11 decide did not reject a money request through the ledger command and record the owner';
  end if;
end
$decide_route$;
do $decide$
begin
  begin
    perform public.approval_decide('life:'||(select site_request from today_owners where name='Owner'),'approve');
    raise exception 'OS-F11 a life note was decided without its own flow';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.approval_decide('browser:'||(select site_request from today_owners where name='Owner'),'approve');
    raise exception 'OS-F11 a browser request was decided through decide';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.approval_decide('study:'||(select site_request from today_owners where name='Other'),'reject');
    raise exception 'OS-F11 another owner request was decided';
  exception when sqlstate 'P0002' then null;
  end;
end
$decide$;
select pg_temp.today_identity('Other');
select pg_temp.today_assert(
  (select count(distinct family) from public.approval_inbox)=5
  and not exists(select 1 from public.approval_inbox where title like 'Owner fixture%' or title='https://owner.example.org'),
  'OS-F10K second owner cannot see first owner requests');
select pg_temp.today_identity('Owner',true);
select pg_temp.today_assert(not exists(select 1 from public.approval_inbox),'OS-F10K OAuth cannot read first-party Inbox');
reset role;
rollback to savepoint os_f10k_projection;
release savepoint os_f10k_projection;

set local role authenticated;
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(
  pg_temp.today_data()->'approvals' @> '[{"host":"owner.example.org","request":"Read-only access · Read course notes"}]'
  and jsonb_array_length(pg_temp.today_data()->'approvals') = 1
  and pg_temp.today_data()->'drive' @> '[{"task":"Owner Drive"}]'
  and jsonb_array_length(pg_temp.today_data()->'drive') = 1
  and pg_temp.today_data()->'bills' @> '[{"label":"Owner bill","amountMinor":124000,"version":1}]'
  and jsonb_array_length(pg_temp.today_data()->'bills') = 1
  and pg_temp.today_data()->'mailDeadlines' @> '[{"title":"Owner deadline","scheduleDate":null},{"title":"Owner all day"}]'
  and jsonb_array_length(pg_temp.today_data()->'mailDeadlines') = 2
  and pg_temp.today_data()#>>'{mailDeadlines,0,scheduleDate}' = ((now() at time zone 'Asia/Kolkata')::date)::text
  and pg_temp.today_data()#>>'{reading,title}' = 'Owner book'
  and pg_temp.today_data()->'research' = '[]'::jsonb,
  'the first-party owner gets only their eligible sources, with exact paise and optional research absent');
select pg_temp.today_assert(public.life_workspace_home(true,true)->'needsYou' = pg_temp.today_data()
  and public.money_home_summary(true)->'needsYou' = pg_temp.today_data()
  and public.exam_home_summary()->'needsYou' = pg_temp.today_data(),
  'the existing wrapper RPCs carry the same owner projection');

select set_config('request.headers','{"prefer":"return=representation, lemma-today-needs-you=v8.life"}',true);
select pg_temp.today_assert(jsonb_array_length(pg_temp.today_data()->'approvals') = 1
  and pg_temp.today_data()->'bills' = '[]'::jsonb and pg_temp.today_data()->'reading' = 'null'::jsonb,
  'a device asks only for enabled sources');
select set_config('request.headers','{"prefer":"return=representation"}',true);
select pg_temp.today_assert(not (public.home_summary() ? 'needsYou'),'an old client gets no new key');
select set_config('request.headers','{"prefer":"lemma-today-needs-you=v8.life.money.reader"}',true);

select pg_temp.today_identity('Other');
select pg_temp.today_assert(pg_temp.today_data()->'approvals' @> '[{"host":"other.example.org"}]'
  and pg_temp.today_data()::text not like '%Owner%' and pg_temp.today_data()::text not like '%owner.example.org%',
  'another owner receives none of the first owner''s actionable rows or amounts');
select pg_temp.today_assert(not public.today_needs_you_open_approval(o.owner_id,a.command_id)
  and not public.today_needs_you_approval(o.owner_id,a.command_id,a.denial,false)
  and not public.today_needs_you_watch_drive(o.owner_id,a.drive_id)
  and not public.today_needs_you_stop_drive(o.owner_id,a.drive_id),'another owner cannot act on these rows')
from today_commands o cross join today_commands a where o.name = 'Other' and a.name = 'Owner';
select pg_temp.today_identity('Owner',true);
select pg_temp.today_assert(not (public.home_summary() ? 'needsYou'),'an OAuth token gets none of the v8 projection');
do $$
begin
  begin
    perform public.today_needs_you_open_approval(owner_id,command_id) from today_commands where name = 'Owner';
    raise exception 'An OAuth token unexpectedly opened a phone approval';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.today_needs_you_watch_drive(owner_id,drive_id) from today_commands where name = 'Owner';
    raise exception 'An OAuth token unexpectedly woke a Drive session';
  exception when insufficient_privilege then null;
  end;
end
$$;

reset role;
savepoint selected_phone;
create temporary table today_alternate as
select owner_id,oauth_id,chat_session,client_id,grant_id,gen_random_uuid() as phone,gen_random_uuid() as phone_key,
  gen_random_uuid() as drive_id,gen_random_uuid() as request_id from today_owners where name = 'Owner';
grant select on today_alternate to authenticated,service_role;
insert into public.app_devices(user_id,id,device_key,platform,label)
select owner_id,phone,'today-fixture-spare','android','Second fixture phone' from today_alternate;
insert into public.life_device_keys(user_id,id,app_device_id,label,purpose,public_key,key_id)
select owner_id,phone_key,phone,'Second phone key','device',
  decode('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296','hex'),repeat('b',64) from today_alternate;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,state,client_id,expires_at)
select owner_id,drive_id,phone,0,'drive','Second Drive','active',client_id,now()+interval '10 minutes' from today_alternate;

set local role authenticated;
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(jsonb_array_length(pg_temp.today_data()->'drive') = 2
  and public.today_needs_you_watch_drive(owner_id,drive_id),
  'Watch accepts the selected Drive among two running tasks') from today_alternate;
reset role;
select pg_temp.today_assert(count(*) = 1 and bool_and(w.event = 'command_pending' and w.private
  and w.topic = lemma_life.life_command_topic(a.owner_id,a.phone_key)
  and w.payload = jsonb_build_object('session_id',a.drive_id)),
  'Watch wakes only the selected Drive session on its enrolled phone') from today_wakes w cross join today_alternate a;
select pg_temp.today_assert(count(*) > 0 and bool_and(e.private and jsonb_typeof(e.payload->'epoch') = 'number'
  and (select array_agg(key) from jsonb_object_keys(e.payload) key) = array['epoch']
  and exists (select from public.life_device_keys k where k.user_id = a.owner_id and k.purpose = 'device'
    and k.revoked_at is null and e.topic = lemma_life.life_command_topic(k.user_id,k.id))),
  'OS-L60 epoch broadcasts are private, carry only the epoch and go to the owner''s active device-key topics')
from today_epochs e cross join today_alternate a;
select pg_temp.today_assert(s.state = 'active' and not exists (
  select from public.life_device_commands c where (c.user_id,c.session_id) = (a.owner_id,a.drive_id)),
  'Watch can wake an idle Drive session without creating commands or changing its state')
from today_alternate a join public.life_browser_sessions s on (s.user_id,s.id) = (a.owner_id,a.drive_id);

savepoint expired_drive;
update public.life_browser_sessions s set started_at = now()-interval '2 minutes',expires_at = now()-interval '1 minute'
from today_alternate a where (s.user_id,s.id) = (a.owner_id,a.drive_id);
set local role authenticated;
select pg_temp.today_assert(not public.today_needs_you_watch_drive(owner_id,drive_id),'an expired Drive session cannot wake its phone')
from today_alternate;
rollback to expired_drive;

savepoint revoked_phone;
update public.life_device_keys k set revoked_at = now() from today_alternate a where (k.user_id,k.id) = (a.owner_id,a.phone_key);
set local role authenticated;
select pg_temp.today_assert(not public.today_needs_you_watch_drive(owner_id,drive_id),'a revoked phone cannot receive the selected Drive wake')
from today_alternate;
rollback to revoked_phone;

insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
select owner_id,drive_id,1 from today_alternate;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
select owner_id,drive_id,client_id,'life.browser',grant_id,1 from today_alternate;
set local role service_role;
select pg_temp.today_assert(public.life_site_access_request(owner_id,oauth_id,chat_session,
  extract(epoch from now()+interval '4 minutes')::bigint,drive_id,gen_random_uuid(),request_id,
  jsonb_build_object('origin','https://selected.example.org','level','read-only','reason','Read another source'))
  #>>'{value,status}' = 'pending','the second phone has its own approval') from today_alternate;
reset role;
create temporary table today_alternate_command as
select a.owner_id,a.phone_key,r.command_id from today_alternate a
join lemma_life.site_access_requests r on (r.user_id,r.request_id) = (a.owner_id,a.request_id);
grant select on today_alternate_command to authenticated;
set local role authenticated;
select pg_temp.today_assert(jsonb_array_length(pg_temp.today_data()->'approvals') = 2
  and public.today_needs_you_open_approval(owner_id,command_id),
  'Open accepts the selected queued request among two approvals') from today_alternate_command;
reset role;
select pg_temp.today_assert(count(*) = 2 and bool_and(w.event = 'command_pending' and w.private
  and w.topic = lemma_life.life_command_topic(a.owner_id,a.phone_key))
  and count(*) filter (where w.payload = jsonb_build_object('id',a.command_id,'version',1)) = 1,
  'Open publishes just the selected approval command on the second enrolled phone')
from today_wakes w cross join today_alternate_command a;
rollback to selected_phone;

set local role authenticated;
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(public.today_needs_you_open_approval(owner_id,command_id),'Open checks the pending phone command')
  from today_commands where name = 'Owner';
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,denial,false),'Deny commits immediately')
  from today_commands where name = 'Owner';
select pg_temp.today_assert(not public.today_needs_you_open_approval(owner_id,command_id)
  and public.life_phone_command(phone,command_id,1) is null
  and pg_temp.today_data()->'approvals' = '[]'::jsonb,
  'Deny hides the row and blocks the existing phone relay')
  from today_commands where name = 'Owner';
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,denial,true),'Undo restores the pending request')
  from today_commands where name = 'Owner';
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,denial,true)
  and pg_temp.today_data()->'approvals' @> '[{"host":"owner.example.org","onPhone":false}]',
  'replaying Undo restores the queued phone-only request and does not grant')
  from today_commands where name = 'Owner';
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,second_denial,false),'owner can deny the still-queued request')
  from today_commands where name = 'Owner';
reset role;
select pg_temp.today_assert((lemma_life.live_phone_command(owner_id,command_id,true)).id is null,
  'a phone result arriving after Deny cannot release a grant') from today_commands where name = 'Owner';
select pg_temp.today_assert(not exists (select from public.life_site_grants),'web decisions create no site grants');
select pg_temp.today_assert(count(*) = 2 and bool_and(event = 'command_pending' and private
  and topic = lemma_life.life_command_topic(o.owner_id,o.phone_key)
  and payload = jsonb_build_object('id',c.command_id,'version',1)), 'Open and Undo only wake the existing private phone command')
from today_wakes cross join today_owners o join today_commands c using (owner_id) where o.name = 'Owner';

set local role service_role;
select pg_temp.today_assert(public.life_site_access_answers(owner_id,oauth_id,chat_session,
  extract(epoch from now()+interval '4 minutes')::bigint,drive_id)->'answers' @> '[{"status":"refused","reason":"declined"}]',
  'the requesting chat receives the existing refusal wire shape') from today_owners where name = 'Owner';
set local role authenticated;
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,second_denial,true),
  'owner Undo still works after the normal answer-poll path observed the refusal') from today_commands where name = 'Owner';
reset role;
select pg_temp.today_assert(r.answer is null and r.answered_at is null and r.delivered_at is null,
  'Undo clears the exact refusal and its old delivery marker together')
from lemma_life.site_access_requests r join today_commands c on (r.user_id,r.command_id)=(c.owner_id,c.command_id) where c.name='Owner';
set local role authenticated;
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,third_denial,false),'owner can deny again')
from today_commands where name='Owner';
set local role service_role;
select pg_temp.today_assert(public.life_site_access_request(owner_id,oauth_id,chat_session,
  extract(epoch from now()+interval '4 minutes')::bigint,drive_id,gen_random_uuid(),site_request,
  jsonb_build_object('origin','https://owner.example.org','level','read-only','reason','Read course notes'))
  #>>'{value,status}' = 'refused','the ordinary same-ID repeat reads the refusal') from today_owners where name='Owner';
set local role authenticated;
select pg_temp.today_assert(public.today_needs_you_approval(owner_id,command_id,third_denial,true),
  'owner Undo behaves identically after the same-ID result path') from today_commands where name='Owner';
set local role service_role;
select pg_temp.today_assert(public.life_site_access_request(owner_id,oauth_id,chat_session,
  extract(epoch from now()+interval '4 minutes')::bigint,drive_id,gen_random_uuid(),site_request,
  jsonb_build_object('origin','https://owner.example.org','level','read-only','reason','Read course notes'))
  #>>'{value,status}' = 'pending','the chat sees the reopened, ungranted request after Undo') from today_owners where name='Owner';
set local role authenticated;
select pg_temp.today_assert(pg_temp.today_data()->'approvals' @> jsonb_build_array(jsonb_build_object('id',command_id,'onPhone',false)),
  'Today sees the queued approval before the phone wins the claim') from today_commands where name='Owner';
select pg_temp.today_assert(public.life_phone_command(phone,command_id,1)->>'kind' = 'site-access-request',
  'the existing relay claims an undone request only on the phone') from today_commands where name='Owner';
select pg_temp.today_assert(pg_temp.today_data()->'approvals' @> '[{"host":"owner.example.org","onPhone":true}]'
  and not public.today_needs_you_approval(owner_id,command_id,claimed_denial,false),
  'when the phone claim wins the shared policy lock, web Deny refuses and exposes the phone handoff')
from today_commands where name='Owner';
select pg_temp.today_assert(public.today_needs_you_open_approval(owner_id,command_id)
  and not public.today_needs_you_approval(owner_id,command_id,claimed_denial,true),
  'the raced Deny can hand off to the phone and has no Undo receipt') from today_commands where name='Owner';
reset role;
select pg_temp.today_assert(count(*)=1,'the claimed approval handoff re-wakes the exact current command on its enrolled phone')
from today_wakes w cross join today_owners o join today_commands a using (owner_id)
join public.life_device_commands c on (c.user_id,c.id)=(a.owner_id,a.command_id)
where o.name='Owner' and c.status='claimed' and w.event='command_pending' and w.private
  and w.topic=lemma_life.life_command_topic(o.owner_id,o.phone_key)
  and w.payload=jsonb_build_object('id',c.id,'version',c.version);
select pg_temp.today_assert(r.answer is null and r.answered_at is null
  and (lemma_life.live_phone_command(c.owner_id,c.command_id,true)).id = c.command_id
  and not exists (select from lemma_life.today_approval_denials d where (d.user_id,d.operation_id) = (c.owner_id,c.claimed_denial)),
  'a claimed phone prompt is never falsely denied or given an Undo receipt')
from today_commands c join lemma_life.site_access_requests r on (r.user_id,r.command_id)=(c.owner_id,c.command_id) where c.name='Owner';
select pg_temp.today_assert(not exists (select from public.life_site_grants),'a failed web Deny creates no site grants');
set local role authenticated;
select pg_temp.today_assert(public.today_needs_you_stop_drive(owner_id,drive_id),'one Stop ends the owner''s Life activity')
  from today_commands where name = 'Owner';
reset role;
select pg_temp.today_assert(s.state = 'ended' and s.end_reason = 'stopped' and c.status = 'cancelled'
  and exists (select from public.life_browser_events e where (e.user_id,e.session_id,e.kind) = (a.owner_id,a.drive_id,'stopped'))
  and exists (select from public.life_browser_sessions d where (d.user_id,d.id,d.state) = (a.owner_id,a.untouched_drive,'ended')),
  'Stop fences claimed commands, audits and ends all of this owner''s sessions')
from today_commands a join public.life_browser_sessions s on (s.user_id,s.id)=(a.owner_id,a.drive_id)
join public.life_device_commands c on (c.user_id,c.id)=(a.owner_id,a.command_id) where a.name = 'Owner';
select pg_temp.today_assert(count(*) = 6,'the denial and Undo history contains exactly six owner actions')
from lemma_life.site_access_audit where tool = 'today_needs_you_approval';
select pg_temp.today_assert(count(*)=1 and bool_and(w.body = jsonb_build_object('lifeStop',jsonb_build_object('owner',o.owner_id,'epoch','1'))),
  'Stop queues the existing native stop wake with the newly revoked generation') from today_stop_wakes w cross join today_owners o where o.name='Owner';
select pg_temp.today_assert(not p.enabled and p.generation=1 and not exists (
  select from public.life_grants g where g.user_id=o.owner_id and g.revoked_at is null),
  'Stop revokes the owner policy and grants so the phone can verify the wake')
from today_owners o join public.life_policy p on p.user_id=o.owner_id where o.name='Owner';
select pg_temp.today_assert(p.enabled and s.state='active','Stop never affects another owner')
from today_owners o join public.life_policy p on p.user_id=o.owner_id
join public.life_browser_sessions s on (s.user_id,s.id)=(o.owner_id,o.drive_id) where o.name='Other';
set local role authenticated;
select pg_temp.today_assert(not public.today_needs_you_approval(owner_id,command_id,third_denial,true),
  'Undo cannot resurrect a stopped session') from today_commands where name='Owner';
select pg_temp.today_assert(not public.today_needs_you_watch_drive(owner_id,drive_id),
  'Watch cannot wake a stopped session') from today_commands where name='Owner';
reset role;

create temporary table today_paid(owner_id uuid,bill uuid,receipt jsonb);
grant insert,select,delete on today_paid to authenticated;
set local role authenticated;
insert into today_paid(owner_id,bill,receipt)
select owner_id,bill,public.money_command(jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
  'resource','money_obligations','operation','mark_paid','target',jsonb_build_object('id',bill),'expectedVersion',1,'patch','{}'::jsonb))
from today_owners where name = 'Owner';
select pg_temp.today_assert(receipt->>'status' = 'applied' and pg_temp.today_data()->'bills' = '[]'::jsonb,
  'normal Money action marks the actual bill paid') from today_paid;
select pg_temp.today_identity('Other');
select pg_temp.today_assert(not public.today_needs_you_undo_bill(o.owner_id,p.bill,(p.receipt->>'actionNo')::bigint),
  'a second owner cannot apply the bill receipt') from today_owners o cross join today_paid p where o.name = 'Other';
select pg_temp.today_identity('Owner');
select pg_temp.today_assert(public.today_needs_you_undo_bill(owner_id,bill,(receipt->>'actionNo')::bigint),
  'the exact current Money receipt can be reversed') from today_paid;
select pg_temp.today_assert(public.today_needs_you_undo_bill(owner_id,bill,(receipt->>'actionNo')::bigint)
  and pg_temp.today_data()->'bills' @> '[{"label":"Owner bill","version":3}]','Undo restores the bill and replays idempotently')
from today_paid;
savepoint newer_bill_edit;
delete from today_paid;
insert into today_paid(owner_id,bill,receipt)
select owner_id,bill,public.money_command(jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
  'resource','money_obligations','operation','mark_paid','target',jsonb_build_object('id',bill),'expectedVersion',3,'patch','{}'::jsonb))
from today_owners where name = 'Owner';
select pg_temp.today_assert(public.money_command(jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
  'resource','money_obligations','operation','update','target',jsonb_build_object('id',bill),'expectedVersion',4,
  'patch','{"label":"Edited bill"}'::jsonb))->>'status' = 'applied','the bill can change on another screen') from today_paid;
select pg_temp.today_assert(not public.today_needs_you_undo_bill(owner_id,bill,(receipt->>'actionNo')::bigint),
  'a stale receipt cannot overwrite a newer bill edit') from today_paid;
rollback to newer_bill_edit;
reset role;

update public.money_settings set hide_on_today = true where user_id = (select owner_id from today_owners where name = 'Owner');
set local role authenticated;
select pg_temp.today_assert(pg_temp.today_data()->'bills' = '[]'::jsonb,'Money hiding omits the obligations');
reset role;

-- The sibling PR's table is independently deployed. Simulate its published
-- run state and Reader reference only when absent. An installed relation may
-- have its own required fields; this fixture must not change its schema or data.
create temporary table today_research_fixture as
select to_regclass('public.life_research_runs') is null as synthetic;
grant select on today_research_fixture to authenticated;
do $$begin
  if (select synthetic from today_research_fixture) then
    -- OS-L47 storage uses owner_id, a generated user_id, and top-level reader_ref.
    -- Its public JSON wire separately nests the same reference under report.
    create table public.life_research_runs (owner_id uuid,user_id uuid generated always as (owner_id) stored,
      id uuid,question text,state text,reader_ref uuid,updated_at timestamptz);
    insert into public.life_research_runs(owner_id,id,question,state,reader_ref,updated_at)
    select owner_id,research_id,name||' report','done',book,now() from today_owners
    union all select owner_id,gen_random_uuid(),'Running report','running',book,now() from today_owners
    union all select a.owner_id,gen_random_uuid(),'Foreign Reader report','done',b.book,now()
      from today_owners a cross join today_owners b where a.owner_id <> b.owner_id;
  end if;
end$$;
set local role authenticated;
select pg_temp.today_assert(case when synthetic then
    pg_temp.today_data()->'research' = (select jsonb_build_array(jsonb_build_object(
      'id',research_id,'question','Owner report','reportId',book)) from today_owners where name='Owner')
  else pg_temp.today_data()->'research' = '[]'::jsonb end,
  'only a finished owner run with an accessible Reader report appears; a new owner has no installed runs')
from today_research_fixture;
select set_config('request.headers','{"prefer":"lemma-today-needs-you=v8.reader"}',true);
select pg_temp.today_assert(pg_temp.today_data()->'research' = '[]'::jsonb and pg_temp.today_data()#>>'{reading,title}' = 'Owner book',
  'Reader still projects a book when the Life sources are off');
reset role;
insert into public.reader_progress(user_id,source_id,section_id,layer,status)
select owner_id,book,reading_section,'original','done' from today_owners where name = 'Owner';
set local role authenticated;
select pg_temp.today_assert(pg_temp.today_data()->'reading' = 'null'::jsonb,'a completed book is excluded from Continue reading');
reset role;
delete from public.reader_positions where user_id = (select owner_id from today_owners where name = 'Owner');
update public.reader_progress set status = 'reading' where user_id = (select owner_id from today_owners where name = 'Owner');
set local role authenticated;
select pg_temp.today_assert(pg_temp.today_data()#>>'{reading,title}' = 'Owner book',
  'saved progress can resume an older book with no saved position');
rollback;
