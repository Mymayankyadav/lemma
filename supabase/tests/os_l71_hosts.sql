do $acl$
declare
  tbl text;
  proc text;
begin
  foreach tbl in array array['workflow_hosts','workflow_host_requests','workflow_host_audit'] loop
    if not exists(select from pg_class where oid=to_regclass('lemma_life.'||tbl) and relrowsecurity)
      or has_table_privilege('authenticated','lemma_life.'||tbl,'select,insert,update,delete,truncate')
      or has_table_privilege('anon','lemma_life.'||tbl,'select,insert,update,delete,truncate')
      or has_table_privilege('service_role','lemma_life.'||tbl,'select,insert,update,delete,truncate')
      then raise exception 'Unexpected host grants %',tbl; end if;
  end loop;
  foreach proc in array array['public.workflow_host_admit(uuid,uuid,uuid,bigint,uuid,text,boolean)',
      'public.workflow_host_call(uuid,uuid,uuid,bigint,uuid,text,jsonb)',
      'public.workflow_host_denial(uuid,uuid,uuid,text)'] loop
    if has_function_privilege('anon',proc,'execute') or has_function_privilege('authenticated',proc,'execute')
      or not has_function_privilege('service_role',proc,'execute') then raise exception 'Unexpected MCP grants %',proc; end if;
  end loop;
  foreach proc in array array['public.workflow_task_contexts()','public.workflow_host_status()',
    'public.workflow_host_test(text,text,text,text,text,text)','public.workflow_host_confirm(uuid,uuid)',
    'public.workflow_host_revoke(uuid)','public.workflow_host_results(text,uuid)'] loop
    if has_function_privilege('anon',proc,'execute') or has_function_privilege('service_role',proc,'execute')
      or not has_function_privilege('authenticated',proc,'execute') then raise exception 'Unexpected owner grants %',proc; end if;
  end loop;
end $acl$;
