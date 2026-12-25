do $checks$
declare relation text;
begin
  foreach relation in array array['lemma_life.bar_requests','lemma_life.bar_proofs'] loop
    if not (select relrowsecurity from pg_class where oid=relation::regclass)
      or has_table_privilege('authenticated',relation,'INSERT,UPDATE,DELETE,TRUNCATE')
      or has_table_privilege('anon',relation,'INSERT,UPDATE,DELETE,TRUNCATE')
      then raise exception 'Unexpected proposal access'; end if;
  end loop;
  if has_function_privilege('authenticated','public.action_bar_payload(uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.action_bar_report(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb,text)','EXECUTE')
    or has_function_privilege('anon','public.action_bar_send(uuid,uuid,integer,text,text)','EXECUTE')
  then raise exception 'Unexpected host access'; end if;
end $checks$;
