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
reset role;
update auth.sessions set not_after=now()-interval '1 minute' where id=(current_setting('fixture.other')::jsonb->>'session_id')::uuid;
set local role authenticated;
select pg_temp.expect(not exists(select 1 from public.habit_goal_revisions)
  and not public.habit_delete_goal('fixture'),'expired session loses visibility and delete access');
rollback;
