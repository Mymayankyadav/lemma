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
  subject uuid; project uuid; source uuid; task uuid := gen_random_uuid();
  who text; account uuid;
begin
  foreach who in array array['other','owner'] loop
    account := (current_setting('fixture.'||who)::jsonb->>'sub')::uuid;
    insert into public.subjects(user_id,name,glyph,hue) values(account,'Test','T','cyan') returning id into subject;
    insert into public.projects(user_id,subject_id,slug,title,goal)
      values(account,subject,'tasks','Tasks','Practice') returning id into project;
    insert into public.sources(user_id,project_id,title,short) values(account,project,'Sheet','Sheet') returning id into source;
    perform set_config('fixture.'||who||'_file',source::text,true);
    perform pg_temp.boundary();
  end loop;
  insert into public.tasks(id,user_id,title) values(task,owner_id,'A task');
  perform pg_temp.boundary();
  perform set_config('fixture.change',jsonb_build_object(
    'operationId',gen_random_uuid(),'schemaVersion',1,'resource','tasks','operation','update',
    'target',jsonb_build_object('id',task),'expectedVersion',1,'patch',jsonb_build_object(
      'parts','[{"id":"p","title":"Step","done":true}]'::jsonb,'link','https://example.invalid/',
      'file_id',source,'remind_at','2026-12-23T09:30:00+05:30'))::text,true);
end $seed$;

set local role authenticated;
do $test$
declare
  p jsonb:=current_setting('fixture.change')::jsonb;
  task uuid:=(p#>>'{target,id}')::uuid;
  result jsonb; bad jsonb; who text; fifty jsonb;
begin
  perform pg_temp.expect(not has_function_privilege('anon','public.task_extra_command(jsonb)','execute')
    and not has_function_privilege('service_role','public.task_extra_command(jsonb)','execute'),'only authenticated');
  foreach who in array array['other','assistant','unsigned'] loop
    perform set_config('request.jwt.claims',coalesce(current_setting('fixture.'||who,true),'{}'),true);
    if who <> 'assistant' then
      perform pg_temp.expect(not exists(select 1 from public.tasks where id=task),'no cross-account reads');
    end if;
    begin
      perform public.task_extra_command(p);
      raise exception 'non-owner write';
    exception when insufficient_privilege or no_data_found then null; end;
  end loop;
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect((select parts='[]' from public.tasks where id=task),'old task');
  begin
    update public.tasks set link='https://example.invalid/' where id=task;
    raise exception 'direct write';
  exception when insufficient_privilege then null; end;

  select jsonb_agg(jsonb_build_object('id',i::text,'title',repeat('x',200),'done',false)) into fifty
    from generate_series(1,50) i;
  perform pg_temp.expect(public.lemma_task_parts_ok(fifty) and not public.lemma_task_parts_ok(fifty||(p#>'{patch,parts}')),'limit');
  foreach bad in array array[
    p||'{"owner":"x"}', p||'{"target":{"id":"bad"}}', p||'{"patch":{}}', p||'{"patch":{"status":"completed"}}',
    p||'{"patch":{"link":"file:///invalid"}}',p||'{"patch":{"remind_at":"tomorrow"}}',
    p||'{"patch":{"parts":{}}}',p||'{"patch":{"parts":[{"id":"a","title":" Trim","done":true}]}}',
    p||'{"patch":{"parts":[{"id":"a","title":"X","done":true,"other":null}]}}',
    p||'{"patch":{"parts":[{"id":"a","title":"X","done":false},{"id":"a","title":"Y","done":true}]}}',
    jsonb_set(p,'{patch,file_id}',to_jsonb(current_setting('fixture.other_file')))
  ] loop
    begin
      perform public.task_extra_command(bad);
      raise exception 'invalid request accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  perform set_config('lemma.tool','untrusted',true);
  result:=public.task_extra_command(p);
  perform pg_temp.expect(result = jsonb_build_object('status','ok','id',task,'version',2,'actionNo',result->'actionNo')
    and result->>'actionNo' is not null and public.task_extra_command(p)=result,'one change on replay');
  perform pg_temp.expect(public.task_extra_command(p||'{"patch":{"parts":null}}')->>'status'='conflict','changed payload');
  perform pg_temp.expect(public.task_extra_command(p||jsonb_build_object('operationId',gen_random_uuid())) =
    '{"status":"conflict","currentVersion":2}'::jsonb,'stale version');
  perform pg_temp.expect((select version=2 and status='backlog' and title='A task' and parts=p#>'{patch,parts}'
    and link=p#>>'{patch,link}' and file_id::text=current_setting('fixture.owner_file')
    and remind_at='2026-12-23T04:00:00Z' from public.tasks where id=task),'saved fields');
  perform pg_temp.expect((select source='app' and tool='task_extra_command' and summary='Changed task details'
    from public.actions where no=(result->>'actionNo')::bigint),'journal attribution');
  perform set_config('fixture.action',result->>'actionNo',true);
end $test$;
reset role;
select pg_temp.boundary();
set local role authenticated;
select public.undo_action(auth.uid(),current_setting('fixture.action')::bigint);
select pg_temp.expect((select parts='[]' and link is null and file_id is null and remind_at is null
  from public.tasks where id=(current_setting('fixture.change')::jsonb#>>'{target,id}')::uuid),'undo');
reset role;
insert into public.account_deletion_requests(user_id) values(auth.uid());
set local role authenticated;
do $deleted$
begin
  perform public.task_extra_command(current_setting('fixture.change')::jsonb);
  raise exception 'account deletion must block writes';
exception when insufficient_privilege then null; end $deleted$;
rollback;
