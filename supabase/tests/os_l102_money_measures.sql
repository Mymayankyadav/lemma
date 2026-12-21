-- Disposable migrated database. All records are synthetic and rolled back.
begin;
create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'OS-L102 assertion: %',label; end if;
end
$$;

do $setup$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid();
  ledger uuid:=gen_random_uuid(); account uuid:=gen_random_uuid();
  first_category uuid:=gen_random_uuid(); second_category uuid:=gen_random_uuid();
  expense uuid:=gen_random_uuid(); original uuid:=gen_random_uuid(); reversed_by uuid:=gen_random_uuid();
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
end
$setup$;
set constraints all immediate;
set local role authenticated;
do $owner$
declare
  s jsonb:=jsonb_build_object('measure_id','money.expense','unit','minor_inr','alias','spend',
    'start_on','2026-01-02','end_on','2026-01-03','zone','UTC','window','day',
    'binding',repeat('a',64),'purpose','widget','placement','money');
  g uuid; result jsonb; until_at timestamptz:=clock_timestamp()+interval '30 seconds';
begin
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(not has_table_privilege('authenticated','public.habit_measure_grants','INSERT,UPDATE,DELETE'),
    'no browser writes');
  perform pg_temp.expect(public.money_widget_approve(s||'{"unit":"count"}',until_at) is null,'unit mismatch');
  perform pg_temp.expect(public.money_widget_approve(s||'{"owner":"other"}',until_at) is null,'unknown field');
  perform pg_temp.expect(public.money_widget_approve(s||'{"purpose":"goal"}',until_at) is null,'other purpose');
  perform pg_temp.expect(public.money_widget_approve(s,clock_timestamp()-interval '1 minute') is null,'expired');
  g:=public.money_widget_approve(s,until_at);
  result:=public.money_widget_read(g,s);
  perform pg_temp.expect(result->>'coverage'='complete' and (result->>'value')::int=19999,
    'one current expense by value date, excluding posted reversal and child splits');
  perform pg_temp.expect(public.money_widget_read(g,s||'{"placement":"search"}')->>'coverage'='denied',
    'separate placements');
  perform pg_temp.expect(public.money_widget_read(g,s||'{"alias":"different"}')->>'coverage'='denied','stale alias');
  perform pg_temp.expect(public.money_widget_read(g,s||'{"measure_id":"money.available"}')->>'coverage'='denied',
    'no scope widening');
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  perform pg_temp.expect(not exists(select 1 from public.habit_measure_grants where id=g),'RLS hides grant');
  perform pg_temp.expect(public.money_widget_read(g,s)->>'coverage'='denied','other owner denied');
  perform pg_temp.expect(not public.habit_remove_measure(g,false),'other owner cannot revoke');
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  perform pg_temp.expect(public.habit_remove_measure(g,false),'owner removal');
  perform pg_temp.expect(public.money_widget_read(g,s)->>'coverage'='denied','immediate loss');
  s:=s||'{"placement":"search","measure_id":"money.available"}';
  g:=public.money_widget_approve(s,until_at);
  perform pg_temp.expect(public.money_widget_read(g,s)='{"coverage":"approved"}','separate projection grant');
  perform set_config('fixture.scope',s::text,true);
  perform set_config('fixture.grant',g::text,true);
end
$owner$;
reset role;
update public.money_settings set blur_amounts=true where user_id=(current_setting('fixture.owner')::jsonb->>'sub')::uuid;
set local role authenticated;
select pg_temp.expect(public.money_widget_read(current_setting('fixture.grant')::uuid,
  current_setting('fixture.scope')::jsonb)='{"coverage":"hidden"}','mask at source');
reset role;
update public.habit_measure_grants set expires_at=clock_timestamp()-interval '1 second'
  where id=current_setting('fixture.grant')::uuid;
set local role authenticated;
select pg_temp.expect(public.money_widget_read(current_setting('fixture.grant')::uuid,
  current_setting('fixture.scope')::jsonb)='{"coverage":"denied"}','expired grant');
rollback;
