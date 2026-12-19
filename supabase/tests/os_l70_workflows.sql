-- Loaded by tests/mcp/sql/os-l70-workflows.mjs in a disposable database.
-- Reject accidental future grants even when no row currently matches.
do $checks$
declare
  tbl text;
  proc text;
begin
  foreach tbl in array array['workflow_plans','workflow_schedules','workflow_occurrences','workflow_runs','workflow_events',
    'workflow_assignments','workflow_wakes','workflow_effect_receipts'] loop
    if not exists(select 1 from pg_class where oid=to_regclass('lemma_life.'||tbl) and relrowsecurity)
      or not has_table_privilege('authenticated','lemma_life.'||tbl,'select')
      or has_table_privilege('authenticated','lemma_life.'||tbl,'insert,update,delete,truncate')
      or has_table_privilege('anon','lemma_life.'||tbl,'select,insert,update,delete,truncate')
      or has_table_privilege('service_role','lemma_life.'||tbl,'select,insert,update,delete,truncate') then
      raise exception 'Unexpected workflow table privileges: %',tbl;
    end if;
  end loop;
  foreach tbl in array array['workflow_phone_inputs','workflow_candidates'] loop
    if not exists(select from pg_class where oid=to_regclass('lemma_life.'||tbl) and relrowsecurity)
      or exists(select from unnest(array['anon','authenticated','service_role']) u
        where has_table_privilege(u,'lemma_life.'||tbl,'select,insert,update,delete,truncate')) then
      raise exception 'Unexpected private privileges: %',tbl;
    end if;
  end loop;
  foreach proc in array array['public.workflow_phone_action(uuid,uuid,jsonb)','public.workflow_claim(uuid,text,uuid,uuid,text,integer)',
    'public.workflow_advance(uuid,text,uuid,jsonb)'] loop
    if has_function_privilege('authenticated',proc,'execute') or has_function_privilege('anon',proc,'execute')
      or not has_function_privilege('service_role',proc,'execute') then
      raise exception 'Unexpected worker privileges: %',proc;
    end if;
  end loop;
  foreach proc in array array['public.workflow_publish(text,jsonb)','public.workflow_saved(text,text,integer)',
    'public.workflow_set_enabled(text,text,integer,boolean)',
    'public.workflow_start(text,text,integer,text,timestamptz,text,text,timestamptz,text,boolean)',
    'public.workflow_phone_context(text)',
    'public.workflow_start_inputs(text,text,integer,text,timestamptz,text,text,timestamptz,text,jsonb)',
    'public.workflow_control_receipt(text,uuid,integer)','public.workflow_run_views(text,uuid)',
    'public.workflow_set_paused(text,uuid,integer,integer,boolean)','public.workflow_stop(text,uuid)'] loop
    if not has_function_privilege('authenticated',proc,'execute') or has_function_privilege('anon',proc,'execute')
      or has_function_privilege('service_role',proc,'execute') then
      raise exception 'Unexpected owner privileges: %',proc;
    end if;
  end loop;
end $checks$;
