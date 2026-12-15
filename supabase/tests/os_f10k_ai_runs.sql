begin;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(public.ai_set_paused(true),'owner can pause');
select life_test.denies(format('select public.ai_runs_start(%L,%L,%L)',life_test.id('owner'),'chatgpt','schedule'));
select life_test.denies(format('select public.ai_runs_finish(%L,%L,null,%L,%L,null)',life_test.id('owner'),gen_random_uuid(),'{}','completed'));
reset role;
set local role service_role;
select life_test.ok(public.ai_runs_start(life_test.id('owner'),'chatgpt','schedule')='{"status":"paused"}'::jsonb,'paused start does not create a run');
select life_test.ok(not exists(select 1 from public.ai_runs where user_id=life_test.id('owner')),'no run while paused');
select life_test.ok(not exists(select 1 from public.ai_tags where user_id=life_test.id('owner')),'no seeds while paused');
reset role;
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not public.ai_set_paused(false),'owner can resume');
reset role;
insert into public.ai_tags(user_id,name,description) values (life_test.id('owner'),'Seminar','Owner changed criteria');
insert into public.ai_tags(user_id,name,description) values (life_test.id('other'),'Private','Other owner');
insert into public.ai_watches(user_id,title,criteria,active) values
  (life_test.id('owner'),'Current','Active criterion',true),
  (life_test.id('owner'),'Inactive','Inactive criterion',false),
  (life_test.id('other'),'Private','Other criterion',true);
insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
  values (life_test.id('owner'),'life','tag','*','ask','settings');
set local role service_role;
do $runs$
declare
  first_run jsonb;
  second_run jsonb;
  done jsonb;
  run uuid;
  counts jsonb := '{"seen":2,"tagged":1,"proposed":1,"auto_applied":0}'::jsonb;
begin
  first_run:=public.ai_runs_start(life_test.id('owner'),'chatgpt','schedule');
  perform life_test.ok(first_run->>'status'='running' and first_run->>'cursor' is null,'first start');
  run:=(first_run->>'run_id')::uuid;
  perform life_test.ok(jsonb_array_length(first_run->'tags')=4 and
    exists(select 1 from jsonb_array_elements(first_run->'tags') t where t->>'name'='Seminar' and t->>'description'='Owner changed criteria'),
    'seeds only missing rule tags and preserves owner criteria');
  perform life_test.ok(jsonb_array_length(first_run->'watches')=1 and first_run->'watches'->0->>'title'='Current',
    'only own active watches');
  perform life_test.ok(jsonb_array_length(first_run->'approval_policies')=4 and
    exists(select 1 from jsonb_array_elements(first_run->'approval_policies') p where p->>'kind'='tag' and p->>'mode'='ask'),
    'default policies preserve owner ask override');
  perform life_test.denies(format('select public.ai_runs_finish(%L,%L,%L,%L,%L)',life_test.id('other'),run,'cursor',counts,'completed'),'P0002');
  perform life_test.denies(format('select public.ai_runs_finish(%L,%L,%L,%L,%L)',life_test.id('owner'),run,'cursor','{"seen":1,"tagged":0,"proposed":0,"auto_applied":1}','completed'),'22023');
  done:=public.ai_runs_finish(life_test.id('owner'),run,'cursor',counts,'completed');
  perform life_test.ok(done->>'status'='completed' and done->>'seen'='2' and done->>'finished_at' is not null,'finish records counts and timestamp');
  perform life_test.ok(public.ai_runs_finish(life_test.id('owner'),run,'cursor',counts,'completed')=done,'exact finish replay');
  perform life_test.denies(format('select public.ai_runs_finish(%L,%L,%L,%L,%L)',life_test.id('owner'),run,'changed',counts,'completed'),'22023');
  update public.ai_tags set name='My seminars' where user_id=life_test.id('owner') and name='Seminar';
  second_run:=public.ai_runs_start(life_test.id('owner'),'claude','manual');
  perform life_test.ok(second_run->>'run_id'<>first_run->>'run_id' and second_run->>'cursor'='cursor','new run carries completed cursor');
  perform life_test.ok(jsonb_array_length(second_run->'tags')=4 and jsonb_array_length(second_run->'approval_policies')=4,
    'seed replay does not duplicate');
  perform life_test.ok(exists(select 1 from jsonb_array_elements(second_run->'tags') t where t->>'name'='My seminars')
    and not exists(select 1 from jsonb_array_elements(second_run->'tags') t where t->>'name'='Seminar'), 'renamed seed is not recreated');
end
$runs$;
reset role;
rollback;
