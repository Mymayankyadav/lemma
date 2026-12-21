do $acl$
declare
  writer text:='public.tutor_widget_command(jsonb,jsonb,text,uuid,text,uuid)';
  reader text:='public.tutor_widget_refs(uuid,uuid,uuid[])';
  caller text;
begin
  if not exists(select from pg_class where oid='public.tutor_reply_widgets'::regclass and relrowsecurity)
    then raise exception 'Missing tutor widget RLS'; end if;
  foreach caller in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(caller,'public.tutor_reply_widgets','select,insert,update,delete,truncate')
      or has_function_privilege(caller,writer,'execute')<>(caller='service_role')
      or has_function_privilege(caller,reader,'execute')<>(caller='authenticated')
      or has_function_privilege(caller,'lemma_life.tutor_widget_delete()','execute')
      or has_function_privilege(caller,'lemma_life.tutor_widgets_enabled(uuid)','execute')
      then raise exception 'Unexpected tutor widget access %',caller; end if;
  end loop;
end $acl$;
