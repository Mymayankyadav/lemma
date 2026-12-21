-- Isolated, synthetic owner sessions. Always roll back the entire fixture.
begin;
create function pg_temp.expect(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'OS-L76 assertion: %',label; end if;
end
$$;
do $setup$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid();
  claims jsonb:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'aud','authenticated','role','authenticated','is_anonymous',false);
begin
  insert into auth.users(id) values(a),(b);
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b);
  perform set_config('fixture.owner',(claims||jsonb_build_object('sub',a,'session_id',sa))::text,true);
  perform set_config('fixture.other',(claims||jsonb_build_object('sub',b,'session_id',sb))::text,true);
end
$setup$;
set local role authenticated;
do $owner$
declare
  today date:=(now() at time zone 'UTC')::date;
  rule jsonb:=jsonb_build_object('id','fixture','version',1,'effectiveOn',today,
    'zone','UTC','rolloverHour',0,'cycle','{"kind":"day"}'::jsonb,
    'eligibleDays','[0,1,2,3,4,5,6]'::jsonb,'coverage','complete','streak','eligible','paused',false,
    'bindings',jsonb_build_array(jsonb_build_object('alias','practice','mode','total','measure','manual.checkins','digest',repeat('a',64))),
    'condition','{"op":"count","alias":"practice","unit":"count","compare":"gte","target":1}'::jsonb);
  edited jsonb:=rule||jsonb_build_object('version',2,'effectiveOn',today+1);
  historical jsonb:=rule||jsonb_build_object('version',3,'effectiveOn',today-7);
begin
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(not has_table_privilege('authenticated','public.habit_goal_revisions','INSERT,UPDATE,DELETE'),
    'direct mutation denied');
  perform pg_temp.expect(not has_function_privilege('anon','public.habit_append_goal(jsonb,boolean)','execute'),
    'no anonymous writes');
  perform pg_temp.expect(public.habit_append_goal(rule),'first revision');
  perform pg_temp.expect(not public.habit_append_goal(rule),'stale author rejected');
  perform pg_temp.expect(not public.habit_append_goal(historical,true),'missing predecessor rejected');
  perform pg_temp.expect(public.habit_append_goal(edited),'future edit');
  perform pg_temp.expect(not public.habit_append_goal(historical,false),'unconfirmed backfill rejected');
  perform pg_temp.expect(public.habit_append_goal(historical,true),'explicit backfill accepted');
  perform pg_temp.expect((select definition=rule from public.habit_goal_revisions where version=1),'first version unchanged');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect(not exists(select 1 from public.habit_goal_revisions),'foreign owner cannot read');
  perform pg_temp.expect(not public.habit_delete_goal('fixture'),'foreign owner cannot delete');
  perform pg_temp.expect(public.habit_append_goal(rule),'independent rule with same name');
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(public.habit_delete_goal('fixture'),'owner removes revisions');
  perform pg_temp.expect(not exists(select 1 from public.habit_goal_revisions),'all owner revisions removed');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect((select count(*) from public.habit_goal_revisions)=1,'other owner preserved');
end
$owner$;
do $controls$
declare
  today date:=(now() at time zone 'UTC')::date;
  rule jsonb:=jsonb_build_object('id','queued','version',1,'effectiveOn',today,
    'zone','UTC','rolloverHour',0,'cycle','{"kind":"day"}'::jsonb,
    'eligibleDays','[0,1,2,3,4,5,6]'::jsonb,'coverage','complete','streak','eligible','paused',false,
    'bindings',jsonb_build_array(jsonb_build_object('alias','study','mode','total','measure','study.completed','digest',repeat('a',64))),
    'condition','{"op":"count","alias":"study","unit":"count","compare":"gte","target":1}'::jsonb);
  edited jsonb:=jsonb_set(rule,'{condition,target}','2')||jsonb_build_object('version',2,'effectiveOn',today+1);
  pause_row jsonb:=rule||'{"version":3,"paused":true,"control":{"kind":"pause","sourceVersion":1}}'::jsonb;
  resume_row jsonb:=rule||'{"version":4,"control":{"kind":"resume","sourceVersion":1}}'::jsonb;
  weekly jsonb:=rule||jsonb_build_object('id','weekly','effectiveOn',today-1,
    'cycle',jsonb_build_object('kind','week','startsOn',(extract(dow from today)::integer+6)%7));
  weekly_pause jsonb:=weekly||'{"version":2,"paused":true,"control":{"kind":"pause","sourceVersion":1}}'::jsonb;
begin
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(not has_table_privilege('authenticated','public.habit_goal_controls','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_function_privilege('anon','public.habit_control_goal_v2(jsonb)','execute')
    and not has_function_privilege('anon','public.habit_read_goals_v2(text)','execute'),'control privileges');
  perform pg_temp.expect(public.habit_append_goal(rule),'ordinary goal remains writable');
  perform pg_temp.expect(public.habit_append_goal(edited),'queue next target');
  perform pg_temp.expect(not public.habit_control_goal_v2(jsonb_set(pause_row,'{control,sourceVersion}','2')),
    'cannot use tomorrow as the pause source');
  perform pg_temp.expect(not public.habit_control_goal_v2(jsonb_set(pause_row,'{condition,target}','9')),
    'a control cannot alter the source target');
  perform pg_temp.expect(public.habit_control_goal_v2(pause_row),'pause with a pending edit');
  perform pg_temp.expect(not public.habit_control_goal_v2(pause_row),'stale control cannot append twice');
  perform pg_temp.expect(public.habit_control_goal_v2(resume_row),'resume without losing the queue');
  perform pg_temp.expect((select definition=(resume_row-'control') from public.habit_goal_revisions
    where rule_id='queued' and version=4),'legacy reader keeps the original twelve fields');
  perform pg_temp.expect((select count(*)=4 and count(*) filter(where definition ? 'control')=2
    and bool_or(definition=edited) and bool_or(definition=resume_row)
    from public.habit_read_goals_v2('queued')),'reader keeps ordinary revisions and explicit controls');
  perform pg_temp.expect(public.habit_append_goal(rule||jsonb_build_object('version',5,'effectiveOn',today-1),true),
    'a confirmed replacement is still an ordinary revision');
  perform pg_temp.expect((select count(*)=1 from public.habit_read_goals_v2('queued')
    where definition->>'version'='5' and not definition ? 'control'),'no inferred marker on replacement');
  perform pg_temp.expect(public.habit_append_goal(weekly),'start a weekly goal');
  perform pg_temp.expect(not public.habit_control_goal_v2(weekly_pause||jsonb_build_object('effectiveOn',today)),
    'a weekly pause must use the current week boundary');
  perform pg_temp.expect(public.habit_control_goal_v2(weekly_pause),'weekly control at exact boundary');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect(not exists(select from public.habit_goal_controls)
    and not exists(select from public.habit_read_goals_v2('queued'))
    and not public.habit_control_goal_v2(pause_row),'foreign owner isolated');
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(public.habit_delete_goal('queued'),'delete queued controls');
  perform pg_temp.expect(not exists(select from public.habit_goal_controls where rule_id='queued')
    and (select count(*)=2 from public.habit_read_goals_v2(null)),'cascade leaves unrelated weekly goal intact');
  perform pg_temp.expect(public.habit_delete_goal('weekly'),'remove weekly goal');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect((select count(*)=1 from public.habit_read_goals_v2('fixture')
    where definition->>'version'='1'),'the session about to expire sees its own rule');
  perform set_config('fixture.pending_control',(select (definition||
    '{"version":2,"paused":true,"control":{"kind":"pause","sourceVersion":1}}'::jsonb)::text
    from public.habit_read_goals_v2('fixture')),true);
end
$controls$;
-- Prove this exact next append is valid, then restore the same version before expiring the session.
savepoint valid_control;
select pg_temp.expect(public.habit_control_goal_v2(current_setting('fixture.pending_control')::jsonb),
  'the live session can append this exact control');
rollback to savepoint valid_control;
release savepoint valid_control;
select pg_temp.expect((select count(*)=1 from public.habit_read_goals_v2('fixture')),
  'the valid next control remains pending');
reset role;
update auth.sessions set not_after=now()-interval '1 minute' where id=(current_setting('fixture.other')::jsonb->>'session_id')::uuid;
set local role authenticated;
select pg_temp.expect(not exists(select 1 from public.habit_goal_revisions)
  and not public.habit_delete_goal('fixture'),'expired session loses visibility and delete access');
select pg_temp.expect(not exists(select from public.habit_read_goals_v2(null))
  and not public.habit_control_goal_v2(current_setting('fixture.pending_control')::jsonb),
  'expired owner cannot use v2');
rollback;
