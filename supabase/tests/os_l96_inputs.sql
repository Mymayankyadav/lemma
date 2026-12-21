do $checks$
begin
  if not (select relrowsecurity from pg_class where oid='lemma_life.workflow_input_bindings'::regclass)
    or has_table_privilege('authenticated','lemma_life.workflow_input_bindings','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('anon','lemma_life.workflow_input_bindings','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_function_privilege('anon','public.workflow_input_options(text)','EXECUTE')
    or has_function_privilege('authenticated','public.drive_file_read(uuid,text,uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.drive_file_admit(uuid,text,uuid,text,text,integer)','EXECUTE')
    or has_function_privilege('authenticated','public.drive_task_grant(uuid,text,text,integer,text,text,text,timestamptz)','EXECUTE')
  then raise exception 'Unexpected input access'; end if;
end $checks$;

do $bound$
declare
  rpc text;
  args constant text:='(text,uuid,integer,integer,integer,text,integer)';
begin
  foreach rpc in array array['public.workflow_input_bound','public.workflow_input_resume'] loop
    if not has_function_privilege('authenticated',rpc||args,'EXECUTE')
      or has_function_privilege('anon',rpc||args,'EXECUTE')
      or has_function_privilege('service_role',rpc||args,'EXECUTE')
    then raise exception 'Unexpected bound-run authority'; end if;
  end loop;
  if has_function_privilege('authenticated',
    'lemma_life.workflow_input_for_run(text,uuid,integer,integer,integer,text,integer,boolean)','EXECUTE')
  then raise exception 'Private bound-run helper exposed'; end if;
end $bound$;
