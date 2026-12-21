do $checks$
begin
  if not (select relrowsecurity from pg_class where oid='lemma_life.bar_pickups'::regclass)
    or has_table_privilege('authenticated','lemma_life.bar_pickups','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('anon','lemma_life.bar_pickups','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    then raise exception 'Pickup rows accessible'; end if;
  if has_function_privilege('authenticated','public.action_bar_pickup_claim(uuid,uuid,uuid,bigint,uuid,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.action_bar_pickup_status()','EXECUTE')
    or has_function_privilege('anon','public.action_bar_pickup_stop(uuid)','EXECUTE')
    or has_function_privilege('anon','public.action_bar_pickup_export()','EXECUTE')
    then raise exception 'Pickup permissions'; end if;
end $checks$;
