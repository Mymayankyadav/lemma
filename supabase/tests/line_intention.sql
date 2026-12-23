begin;
create function pg_temp.expect(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'assertion: %',label; end if; end $$;
do $setup$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid(); sc uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  claims jsonb:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','aud','authenticated','role','authenticated','is_anonymous',false);
begin
  insert into auth.users(id) values(a),(b);
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b);
  insert into auth.sessions(id,user_id,oauth_client_id) values(sc,a,c);
  perform set_config('fixture.owner',(claims||jsonb_build_object('sub',a,'session_id',sa))::text,true);
  perform set_config('fixture.other',(claims||jsonb_build_object('sub',b,'session_id',sb))::text,true);
  perform set_config('fixture.assistant',(claims||jsonb_build_object('sub',a,'session_id',sc,'client_id',c))::text,true);
end $setup$;

-- The journal groups writes by transaction. Use separate synthetic transaction
-- numbers for fixture data and the saved change so Undo runs inside this rollback.
create function pg_temp.boundary() returns void language sql as $$
  update public.actions set txid=-no where txid=txid_current()
$$;

do $seed$
declare
  owner_id uuid := (current_setting('fixture.owner')::jsonb->>'sub')::uuid;
  task uuid := gen_random_uuid();
  plan uuid := gen_random_uuid();
  child uuid := gen_random_uuid();
begin
  insert into public.tasks(id,user_id,title) values(task,owner_id,'Read');
  insert into public.day_plans(id,user_id,plan_date,time_zone,ritual,status)
    values(plan,owner_id,date '2026-12-24','Asia/Kolkata','{"other":42}','committed');
  insert into public.day_plan_items(id,user_id,plan_id,task_id,position,reason)
    values(child,owner_id,plan,task,0,'later');
  insert into public.day_plans(user_id,plan_date,time_zone,ritual,status,closed_at) values
    (owner_id,'2026-12-25','Asia/Kolkata','{"restDay":false}','draft',null),
    (owner_id,'2026-12-26','Asia/Kolkata','{"bedtime":22}','previewed',null),
    (owner_id,'2026-12-27','Asia/Kolkata','{}','closed',now());
  perform pg_temp.boundary();
  perform set_config('fixture.child',child::text,true);
  perform set_config('fixture.change',jsonb_build_object(
    'schemaVersion',1,'operationId',gen_random_uuid(),'resource','day_plans','operation','intention',
    'target',jsonb_build_object('id',plan),'expectedVersion',1,'patch',jsonb_build_object('intention',repeat('अ',200)))::text,true);
end $seed$;

set local role authenticated;
do $test$
declare
  p jsonb:=current_setting('fixture.change')::jsonb;
  plan uuid:=(p#>>'{target,id}')::uuid;
  result jsonb; bad jsonb; who text;
begin
  perform pg_temp.expect(not has_function_privilege('anon','public.day_intention_command(jsonb)','execute')
    and not has_function_privilege('service_role','public.day_intention_command(jsonb)','execute'),'only authenticated');
  foreach who in array array['other','assistant','unsigned'] loop
    perform set_config('request.jwt.claims',coalesce(current_setting('fixture.'||who,true),'{}'),true);
    begin
      perform public.day_intention_command(p);
      raise exception 'non-owner write';
    exception when insufficient_privilege or no_data_found then null; end;
  end loop;
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  foreach bad in array array['{"intention":1}'::jsonb,'{"intention":"Read","status":"closed"}','{}',
    jsonb_build_object('intention',repeat('अ',201)), '{"intention":"  "}', jsonb_build_object('intention',chr(9))] loop
    begin
      perform public.day_intention_command(jsonb_set(p,'{patch}',bad));
      raise exception 'invalid patch accepted';
    exception when invalid_parameter_value then null; end;
  end loop;

  result:=public.day_intention_command(p);
  perform pg_temp.expect(result->>'status'='ok' and (result->>'actionNo')::bigint>0 and
    result#>'{plan,ritual}'='{"other":42}'::jsonb and result#>>'{plan,intention}'=repeat('अ',200),'owner update');
  perform set_config('fixture.first',result->>'actionNo',true);
  perform pg_temp.expect(public.day_intention_command(p)=result,'replay');
  perform pg_temp.expect((public.day_intention_command(p||jsonb_build_object('operationId',gen_random_uuid()))->>'status')='conflict','stale write');
  perform pg_temp.expect((select status='committed' and version=2 from public.day_plans where id=plan),'preserve committed status');
end $test$;
reset role;
select pg_temp.boundary();
set local role authenticated;
do $later$
declare
  p jsonb:=current_setting('fixture.change')::jsonb;
  plan uuid:=(p#>>'{target,id}')::uuid;
begin
  p:=p||jsonb_build_object('operationId',gen_random_uuid(),'expectedVersion',2,'patch',jsonb_build_object('intention','New aim'));
  perform public.day_intention_command(p);
  perform pg_temp.expect((select intention='New aim' and version=3 and status='committed'
    from public.day_plans where id=plan),'newer intention');
  perform pg_temp.expect((select id=current_setting('fixture.child')::uuid and version=1 from public.day_plan_items where plan_id=plan),'preserve item');
end $later$;
reset role;
select pg_temp.boundary();
set local role authenticated;
do $refuse$
begin
  begin
    perform public.undo_action(auth.uid(),current_setting('fixture.first')::bigint);
    raise exception 'undid a newer intention';
  exception when raise_exception then
    if sqlerrm not like 'Undo A% first' then raise; end if;
  end;
  perform pg_temp.expect((select intention='New aim' and status='committed' from public.day_plans where plan_date='2026-12-24'),'keeps newer intention');
end $refuse$;
do $more$
declare
  p jsonb:=current_setting('fixture.change')::jsonb;
  plan public.day_plans%rowtype;
  ask jsonb;
  answer jsonb;
begin
  for plan in select * from public.day_plans where plan_date between '2026-12-25' and '2026-12-27' loop
    ask:=p||jsonb_build_object('operationId',gen_random_uuid(),'target',jsonb_build_object('id',plan.id));
    if plan.status='closed' then
      begin
        perform public.day_intention_command(ask);
        raise exception 'changed a closed plan';
      exception when invalid_parameter_value then null; end;
      perform pg_temp.expect((select version=1 and status='closed' from public.day_plans where id=plan.id),'closed unchanged');
    else
      answer:=public.day_intention_command(ask);
      perform pg_temp.expect((answer#>>'{plan,status}')=plan.status and answer#>'{plan,ritual}'=plan.ritual and answer#>>'{plan,intention}'=repeat('अ',200),'preserve status and ritual');
      perform set_config('fixture.action',answer->>'actionNo',true);
    end if;
  end loop;
end $more$;
reset role;
select pg_temp.boundary();
set local role authenticated;
select public.undo_action(auth.uid(),current_setting('fixture.action')::bigint);
select pg_temp.expect((select intention='' and status='draft' and ritual='{"restDay":false}' from public.day_plans where plan_date='2026-12-25'),'journal restores false');
select pg_temp.expect((select intention='' and status='previewed' and ritual='{"bedtime":22}' from public.day_plans where plan_date='2026-12-26'),'journal restores absence');
rollback;
