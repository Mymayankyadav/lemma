do $access$
declare
  caller text;
begin
  if not exists(select 1 from pg_class where oid='public.supply_usage_events'::regclass and relrowsecurity)
    then raise exception 'Missing stock activity RLS'; end if;
  foreach caller in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(caller,'public.supply_usage_events','insert,update,delete,truncate')
      or has_table_privilege(caller,'public.supply_usage_events','select')<>(caller='authenticated')
      or has_function_privilege(caller,'public.money_stock_record(uuid,integer,uuid,jsonb)','execute')<>(caller='authenticated')
      or has_function_privilege(caller,'public.money_stock_activity(uuid,boolean)','execute')<>(caller='authenticated')
      then raise exception 'Unexpected stock activity access %',caller; end if;
  end loop;
  if not exists(select 1 from pg_trigger where tgrelid='public.supply_usage_events'::regclass
     and tgname='lemma_account_delete_write_guard' and tgenabled='O')
    then raise exception 'Deletion guard missing'; end if;
end $access$;
