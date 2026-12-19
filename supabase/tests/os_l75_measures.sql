-- Disposable migrated database. All records are synthetic and rolled back.
begin;
create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'OS-L75 assertion: %',label; end if;
end
$$;

do $setup$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid();
  ledger uuid:=gen_random_uuid(); account uuid:=gen_random_uuid();
  first_category uuid:=gen_random_uuid(); second_category uuid:=gen_random_uuid();
  expense uuid:=gen_random_uuid(); original uuid:=gen_random_uuid(); reversed_by uuid:=gen_random_uuid();
  study_a uuid:=gen_random_uuid(); study_b uuid:=gen_random_uuid();
  claims jsonb:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'aud','authenticated','role','authenticated','is_anonymous',false);
begin
  insert into auth.users(id) values(a),(b);
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b);
  perform set_config('fixture.owner',(claims||jsonb_build_object('sub',a,'session_id',sa))::text,true);
  perform set_config('fixture.other',(claims||jsonb_build_object('sub',b,'session_id',sb))::text,true);
  insert into public.money_settings(user_id,blur_amounts) values(a,false)
    on conflict(user_id) do update set blur_amounts=false;
  insert into public.money_ledger_accounts(id,user_id,type,path) values(ledger,a,'asset','asset.fixture.cash');
  insert into public.money_accounts(id,user_id,kind,label_text,liquidity,ledger_account_id,opened_on)
    values(account,a,'cash','Synthetic','liquid',ledger,'2026-01-01');
  insert into public.money_categories(id,user_id,kind,key,label_text) values
    (first_category,a,'expense','fixture.first','One'),(second_category,a,'expense','fixture.second','Two');
  insert into public.money_entries(id,user_id,kind,value_on,reverses_entry_id,grade) values
    (expense,a,'purchase','2026-01-02',null,'confirmed'),
    (original,a,'purchase','2026-01-02',null,'confirmed'),
    (reversed_by,a,'reversal','2026-01-05',original,'confirmed'),
    (gen_random_uuid(),a,'purchase','2026-01-02',null,'reported');
  insert into public.money_postings(user_id,entry_id,ledger_account_id,account_id,amount_minor) values
    (a,expense,ledger,account,-19999),(a,original,ledger,account,-500),(a,reversed_by,ledger,account,500);
  insert into public.money_classifications(user_id,entry_id,splits,decided_by) values
    (a,expense,jsonb_build_array(jsonb_build_object('categoryId',first_category,'amountBaseMinor',15000),
      jsonb_build_object('categoryId',second_category,'amountBaseMinor',4999)),'user'),
    (a,original,jsonb_build_array(jsonb_build_object('categoryId',first_category,'amountBaseMinor',500)),'user'),
    (a,reversed_by,jsonb_build_array(jsonb_build_object('categoryId',first_category,'amountBaseMinor',-500)),'user');
  update public.money_entries set status='posted',posted_at=now() where id in (expense,original,reversed_by);
  update public.money_entries set status='reversed',version=version+1 where id=original;
  update public.money_entries set version=version+1 where id=expense;
  insert into public.study_entries(id,user_id,source,status,saved_at) values
    (study_a,a,'manual','saved','2026-01-02T12:30Z'),(study_b,a,'manual','saved','2026-01-02T12:31Z');
  insert into public.study_intervals(user_id,entry_id,kind,started_at,ended_at) values
    (a,study_a,'focus','2026-01-02T12:00Z','2026-01-02T12:10Z'),
    (a,study_b,'focus','2026-01-02T12:05Z','2026-01-02T12:15Z');
end
$setup$;
set constraints all immediate;
set local role authenticated;
do $owner$
declare
  s jsonb:=jsonb_build_object('measure_id','money.expense','unit','minor_inr','alias','spend',
    'start_on','2026-01-02','end_on','2026-01-03','zone','UTC','window','day',
    'binding',repeat('a',64),'purpose','goal','placement','goal');
  g uuid; alternative jsonb; result jsonb; ref uuid;
begin
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(not has_table_privilege('authenticated','public.habit_measure_grants','INSERT,UPDATE,DELETE'),
    'no direct grant writes');
  perform pg_temp.expect(not has_function_privilege('anon','public.habit_read_measure(uuid,jsonb)','EXECUTE'),
    'anonymous access denied');
  perform pg_temp.expect(public.habit_approve_measure(s,now()-interval '1 minute') is null,'expired approval denied');
  perform pg_temp.expect(public.habit_approve_measure(s||'{"unit":"count"}',now()+interval '1 hour') is null,'unit mismatch');
  perform pg_temp.expect(public.habit_approve_measure(s||'{"measure_id":"site.visits","unit":"count"}',now()+interval '1 hour')
    is null,'no remote site source');
  g:=public.habit_approve_measure(s,now()+interval '1 hour');
  perform pg_temp.expect(g is not null,'owner approval');
  perform set_config('fixture.scope',s::text,true);
  perform set_config('fixture.grant',g::text,true);
  result:=public.habit_read_measure(g,s);
  perform pg_temp.expect(result->>'value'='19999' and result->>'unit'='minor_inr'
    and result->>'coverage'='complete' and (select count(*) from jsonb_object_keys(result))=5,
    'latest posted version counted once, no draft, reversal, split duplication or raw fields');
  perform pg_temp.expect(public.habit_read_measure(g,s)->>'version'=result->>'version','repeat is idempotent');
  perform pg_temp.expect(public.habit_read_measure(g,s||'{"placement":"run"}')='{"coverage":"denied"}','placement bound');
  perform pg_temp.expect(public.habit_read_measure(g,s||'{"end_on":"2026-01-04"}')='{"coverage":"denied"}','period bound');
  alternative:=s||'{"start_on":"2026-01-03","end_on":"2026-01-04"}';
  ref:=public.habit_approve_measure(alternative,now()+interval '1 hour');
  perform pg_temp.expect(public.habit_read_measure(ref,alternative)->>'value'='0','complete empty projection is zero');
  alternative:=s||'{"measure_id":"focus.seconds","unit":"seconds"}';
  ref:=public.habit_approve_measure(alternative,now()+interval '1 hour');
  perform pg_temp.expect(public.habit_read_measure(ref,alternative)->>'value'='900','overlaps counted once');
  alternative:=s||'{"measure_id":"time.logs","unit":"count"}';
  ref:=public.habit_approve_measure(alternative,now()+interval '1 hour');
  perform pg_temp.expect(public.habit_read_measure(ref,alternative)->>'value'='2','time log records');
  alternative:=s||'{"measure_id":"manual.checkins","unit":"count","alias":"practice"}';
  ref:=public.habit_approve_measure(alternative,now()+interval '1 hour');
  perform public.habit_set_checkin('practice','2026-01-02',true);
  perform public.habit_set_checkin('practice','2026-01-02',true);
  perform pg_temp.expect(public.habit_read_measure(ref,alternative)->>'value'='1','manual day idempotent');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect(not exists(select 1 from public.habit_measure_grants) and
    not exists(select 1 from public.habit_manual_checkins),'second owner cannot list first owner rows');
  perform pg_temp.expect(public.habit_read_measure(g,s)='{"coverage":"denied"}','second owner cannot resolve');
  perform pg_temp.expect(not public.habit_remove_measure(g,true),'second owner cannot revoke or erase');
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(public.habit_remove_measure(ref,true),'source erase');
  perform pg_temp.expect(not exists(select 1 from public.habit_manual_checkins),'manual source deleted');
  perform pg_temp.expect(public.habit_read_measure(ref,alternative)='{"coverage":"denied"}','deleted grant unavailable');
end
$owner$;
reset role;
update public.money_settings set blur_amounts=true where user_id=(current_setting('fixture.owner')::jsonb->>'sub')::uuid;
set local role authenticated;
select pg_temp.expect(public.habit_read_measure(current_setting('fixture.grant')::uuid,current_setting('fixture.scope')::jsonb)
  ='{"coverage":"hidden"}','masked owner sees no amount or version');
reset role;
update public.habit_measure_grants set expires_at=now()-interval '1 minute' where id=current_setting('fixture.grant')::uuid;
set local role authenticated;
select pg_temp.expect(public.habit_read_measure(current_setting('fixture.grant')::uuid,current_setting('fixture.scope')::jsonb)
  ='{"coverage":"denied"}','elapsed grant denied');
reset role;
update auth.sessions set not_after=now()-interval '1 minute' where id=(current_setting('fixture.owner')::jsonb->>'session_id')::uuid;
set local role authenticated;
select pg_temp.expect(not exists(select 1 from public.habit_measure_grants)
  and public.habit_approve_measure(current_setting('fixture.scope')::jsonb,now()+interval '1 hour') is null,
  'expired session loses RLS visibility and cannot approve');
rollback;
