do $acl$
declare tbl text; proc text;
begin
  foreach tbl in array array['public.widget_packages','public.widget_grants','public.widget_changes',
      'public.widget_admissions','lemma_life.widget_keys'] loop
    if not exists(select from pg_class where oid=to_regclass(tbl) and relrowsecurity)
      or has_table_privilege('authenticated',tbl,'select,insert,update,delete,truncate')
      or has_table_privilege('anon',tbl,'select,insert,update,delete,truncate')
      or has_table_privilege('service_role',tbl,'select,insert,update,delete,truncate')
      then raise exception 'Unexpected package permissions %',tbl; end if;
  end loop;
  foreach proc in array array['public.widget_admit(uuid,uuid,uuid,bigint,uuid,boolean)',
    'public.widget_propose(uuid,uuid,uuid,bigint,uuid,text,text,integer)','public.widget_denial(uuid,uuid,uuid,text)'] loop
    if has_function_privilege('anon',proc,'execute') or has_function_privilege('authenticated',proc,'execute')
      or not has_function_privilege('service_role',proc,'execute') then raise exception 'Proposal permissions %',proc; end if;
  end loop;
  foreach proc in array array['public.widget_decide(text,text,text,text,text,text,bigint)',
    'public.widget_current(text,text,text,text)','public.widget_versions(text)'] loop
    if has_function_privilege('anon',proc,'execute') or has_function_privilege('service_role',proc,'execute')
      or not has_function_privilege('authenticated',proc,'execute') then raise exception 'Owner permissions %',proc; end if;
  end loop;
end $acl$;
