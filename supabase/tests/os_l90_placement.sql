do $acl$
declare actor text;
begin
  if not exists(select from pg_class where oid='public.widget_placement_grants'::regclass and relrowsecurity)
    then raise exception 'Missing search grant RLS'; end if;
  foreach actor in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(actor,'public.widget_placement_grants','select,insert,update,delete,truncate')
      or has_function_privilege(actor,'public.widget_placement_current(text,text,text,text)','execute')<>(actor='authenticated')
      or has_function_privilege(actor,'public.widget_placement_decide(text,text,text,text,text,text,bigint)','execute')<>(actor='authenticated')
      or has_function_privilege(actor,'public.widget_placement_status(text)','execute')<>(actor='authenticated')
    then raise exception 'Search grant ACL mismatch %',actor; end if;
  end loop;
end $acl$;
