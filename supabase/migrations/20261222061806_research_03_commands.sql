create function lemma_life.research_time(p_at timestamptz)
returns text language sql stable strict set search_path = '' as $$
  select to_char(p_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

create function lemma_life.research_source_value(p_source public.life_research_sources,p_excerpt boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',p_source.id,'url',p_source.url,'title',p_source.title,
    'used_for',p_source.used_for,'status',p_source.status,'quotes',p_source.quotes,
    'fetched_at',lemma_life.research_time(p_source.fetched_at))
    || case when p_excerpt and p_source.excerpt is not null then jsonb_build_object('excerpt',p_source.excerpt)
       else '{}'::jsonb end
$$;

create function lemma_life.research_run_value(p_run public.life_research_runs,p_excerpt boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(to_jsonb(p_run)
    - array['id','owner_id','user_id','reader_ref','report_md','created_at','updated_at','deadline_at'])
    || jsonb_build_object('run_id',p_run.id,'created_at',lemma_life.research_time(p_run.created_at),
      'updated_at',lemma_life.research_time(p_run.updated_at),'deadline_at',lemma_life.research_time(p_run.deadline_at),
      'sources',coalesce((
      select jsonb_agg(lemma_life.research_source_value(s,p_excerpt) order by s.fetched_at,s.id)
      from public.life_research_sources s where s.run_id = p_run.id and s.fetched_at is not null
    ),'[]'::jsonb))
    || case when p_run.reader_ref is not null then jsonb_build_object('report',jsonb_build_object(
      'reader_ref',p_run.reader_ref,'format','markdown')) else '{}'::jsonb end
$$;

create function lemma_life.research_target_allowed(p_run public.life_research_runs,p_url text)
returns boolean language sql set search_path = '' as $$
  -- Research has no attached phone browser session. Only a currently installed
  -- phone-approved origin or a live persistent phone grant permits its GETs.
  -- A missing site rule is never positive authority by itself.
  with target as (select substring(p_url from '^https?://[^/?#]+') as origin)
  select lemma_life.site_access_exact_origin(target.origin) is true
    and target.origin <> all(p_run.avoid) and not exists (
    select 1 from unnest(array['navigate','read']) as a(action)
    where coalesce(lemma_life.rule_choice(p_run.owner_id,'site',target.origin,a.action,null)->>'decision','allow') <> 'allow'
  ) and (exists (
    select 1 from lemma_life.site_access_inventory i
    join public.app_devices d on (d.user_id,d.id,d.platform) = (i.user_id,i.phone_id,'android')
    join public.life_device_keys r on (r.user_id,r.app_device_id,r.purpose) = (i.user_id,i.phone_id,'rules')
      and r.revoked_at is null and r.installed_defaults_revision = i.defaults_revision
    join public.life_device_keys device on (device.user_id,device.app_device_id,device.purpose) = (i.user_id,i.phone_id,'device')
      and device.revoked_at is null
    where (i.user_id,i.origin) = (p_run.owner_id,target.origin) and not exists (
      select 1 from (select v.* from lemma_life.site_access_revocations v
        where (v.user_id,v.origin) = (i.user_id,i.origin) and v.grant_id is null
        order by v.revoked_at desc,v.id desc limit 1) latest
      where latest.confirmed_at is null or (i.observed_at <= latest.confirmed_at
        and not lemma_life.site_access_restored(i.user_id,i.origin,latest.revoked_at))
    )
  ) or exists (
    select 1 from public.life_site_grants g
    join public.life_device_keys device on (device.user_id,device.app_device_id,device.purpose) = (g.user_id,g.phone_id,'device')
      and device.revoked_at is null
    cross join lateral lemma_life.site_access_grant_authority(g.user_id,g.phone_id) pin(authority)
    where (g.user_id,g.origin) = (p_run.owner_id,target.origin) and g.duration = 'until-revoked'
      and g.session_id is null and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
      and g.revoked_at is null and pin.authority->>'rulesKeyId' = g.rules_key_id
      and pin.authority->>'approvalKeyId' = g.approval_key_id
      and pin.authority->>'defaultsRevision' = split_part(g.signed_statement,chr(10),11)
      and not exists (select 1 from lemma_life.site_access_revocations v
        where (v.user_id,v.origin) = (g.user_id,g.origin) and (v.grant_id = g.grant_id or (v.grant_id is null
          and (v.confirmed_at is null or v.revoked_at >= g.granted_at
            or not lemma_life.site_access_restored(g.user_id,g.origin,v.revoked_at)))))
  )) from target
$$;

create function lemma_life.research_close_pending(p_run_id uuid,p_at timestamptz)
returns void language sql set search_path = '' as $$
  update public.life_research_sources set fetched_at = p_at
    where run_id = p_run_id and fetched_at is null
$$;

create function public.life_research_command(p_owner_id uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  run public.life_research_runs;
  source public.life_research_sources;
  run_id_arg uuid;
  at_time timestamptz;
  question_arg text;
  budget_arg jsonb;
  prefer_arg text[];
  avoid_arg text[];
  url_arg text;
  status_arg text;
  quotes_arg jsonb;
  title_arg text;
  markdown_arg text;
  path_id uuid;
  book_id uuid;
  action_no bigint;
  result jsonb := '{"ok":true}'::jsonb;
  code text;
begin
  perform lemma_life.research_journal_context('research','Research ' || coalesce(p_operation,'command'));
  if not lemma_life.research_enabled(p_owner_id) then return '{"ok":false,"code":"denied"}'; end if;
  if p_operation is null or p_operation not in ('start','plan','status','reserve_source','observe_source',
    'add_source','note','report_context','report','finish','pause','resume','stop','delete')
    or jsonb_typeof(p_args) is distinct from 'object' then
    return '{"ok":false,"code":"invalid_arguments"}';
  end if;

  -- Take writable locks in the shared Undo order. The run row, held only for
  -- this transaction, then serializes grants, lifecycle and report publication.
  if p_operation = 'report' then
    lock table public.life_research_reports in row exclusive mode;
    lock table public.projects,public.reader_sections,public.sources in row exclusive mode;
  end if;
  lock table public.life_research_runs in row exclusive mode;

  if p_operation = 'start' then
    budget_arg := lemma_life.research_budget(p_args->>'depth');
    question_arg := btrim(p_args->>'question');
    if budget_arg is null or not public.reader_text(p_args->'question',1,1000) or question_arg = ''
      or not lemma_life.research_string_list(coalesce(p_args->'prefer','[]'),20,267)
      or not lemma_life.research_string_list(coalesce(p_args->'avoid','[]'),20,267)
      or (p_args ? 'visible' and jsonb_typeof(p_args->'visible') is distinct from 'boolean') then
      return '{"ok":false,"code":"invalid_arguments"}';
    end if;
    prefer_arg := array(select jsonb_array_elements_text(coalesce(p_args->'prefer','[]')));
    avoid_arg := array(select jsonb_array_elements_text(coalesce(p_args->'avoid','[]')));
    if not lemma_life.research_origins(prefer_arg) or not lemma_life.research_origins(avoid_arg) then
      return '{"ok":false,"code":"invalid_arguments"}';
    end if;
    at_time := clock_timestamp();
    insert into public.life_research_runs(owner_id,question,depth,budget,prefer,avoid,visible,created_at,updated_at,deadline_at)
      values (p_owner_id,question_arg,p_args->>'depth',budget_arg,prefer_arg,avoid_arg,
        coalesce((p_args->>'visible')::boolean,false),at_time,at_time,
        at_time + make_interval(mins => (budget_arg->>'minutes')::integer)) returning * into run;
    return result || jsonb_build_object('run',lemma_life.research_run_value(run));
  end if;

  if coalesce(p_args->>'run_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return '{"ok":false,"code":"invalid_arguments"}';
  end if;
  run_id_arg := (p_args->>'run_id')::uuid;
  select * into run from public.life_research_runs r where (r.owner_id,r.id) = (p_owner_id,run_id_arg) for update;
  if not found then return '{"ok":false,"code":"not_found"}'; end if;
  at_time := clock_timestamp();
  if p_operation = 'delete' then
    delete from public.life_research_runs where id = run.id;
    return result || '{"deleted":true}'::jsonb;
  end if;
  if run.state in ('planned','running','paused') and at_time >= run.deadline_at then
    perform lemma_life.research_close_pending(run.id,at_time);
    update public.life_research_runs set state = 'stopped',stop_reason = 'time_budget',updated_at = at_time
      where id = run.id returning * into run;
  elsif run.state in ('running','paused') then
    update public.life_research_sources set fetched_at = at_time
      where run_id = run.id and fetched_at is null and lease_expires_at <= at_time;
    if run.pages_used = (run.budget->>'pages')::integer and not exists (
      select 1 from public.life_research_sources s where s.run_id = run.id and s.fetched_at is null
    ) then
      -- The page cap ends new browsing. Existing evidence can be checked and
      -- written within the same wall-clock budget, without another fetch.
      update public.life_research_runs set phase = 'checking'
        where id = run.id returning * into run;
    end if;
  end if;

  if p_operation = 'status' then
    return result || jsonb_build_object('run',lemma_life.research_run_value(run));
  elsif p_operation = 'stop' then
    if run.state not in ('done','failed') and (run.stop_reason is null or run.stop_reason in ('page_budget','time_budget')) then
      perform lemma_life.research_close_pending(run.id,at_time);
      update public.life_research_runs set state = 'stopped',stop_reason = 'manual',updated_at = at_time
        where id = run.id returning * into run;
    end if;
    return result || jsonb_build_object('run',lemma_life.research_run_value(run));
  end if;

  if run.state = 'paused' and p_operation not in ('pause','resume') then
    code := 'paused';
  elsif run.state = 'stopped' then
    code := case when run.stop_reason in ('page_budget','time_budget') then run.stop_reason else 'stopped' end;
  elsif run.state in ('done','failed') and not (run.state = 'done' and p_operation = 'finish') then
    code := 'closed';
  end if;
  if code is not null then
    return jsonb_build_object('ok',false,'code',code,'run',lemma_life.research_run_value(run));
  end if;

  if p_operation = 'report' and run.reader_ref is not null and run.report_md = p_args->>'markdown' then
    select c.action_no into action_no from public.action_changes c
      where c.table_name = 'sources' and c.row_pk = jsonb_build_object('id',run.reader_ref) and c.op = 'insert'
      order by c.action_no limit 1;
    return result || jsonb_build_object('run',lemma_life.research_run_value(run),'action_no',action_no);
  end if;

  case p_operation
    when 'plan' then
      if not lemma_life.research_string_list(p_args->'sub_questions',6,300) then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      update public.life_research_runs set sub_questions = p_args->'sub_questions',state = 'running',
        phase = 'reading',updated_at = at_time where id = run.id returning * into run;
    when 'pause' then
      if run.state <> 'paused' then
        perform lemma_life.research_close_pending(run.id,at_time);
        update public.life_research_runs set state = 'paused',updated_at = at_time where id = run.id returning * into run;
      end if;
    when 'resume' then
      if run.state = 'paused' then
        update public.life_research_runs set state = case when phase = 'planning' then 'planned' else 'running' end,
          updated_at = at_time where id = run.id returning * into run;
      end if;
    when 'reserve_source' then
      url_arg := p_args->>'url';
      if lemma_life.research_url(url_arg) is distinct from true then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      if lemma_life.research_target_allowed(run,url_arg) is distinct from true then
        return '{"ok":false,"code":"avoided"}';
      end if;
      select * into source from public.life_research_sources s where s.run_id = run.id
        and (url_arg = any(s.visited_urls) or s.url = url_arg)
        order by (s.fetched_at is null),s.fetched_at,s.id limit 1;
      if found then
        if source.fetched_at is null then return '{"ok":false,"code":"source_pending"}'; end if;
        if exists (select 1 from unnest(source.visited_urls) u(url)
          where lemma_life.research_target_allowed(run,u.url) is distinct from true) then
          return '{"ok":false,"code":"avoided"}';
        end if;
        result := result || jsonb_build_object('source',lemma_life.research_source_value(source,true));
      elsif run.pages_used >= (run.budget->>'pages')::integer then
        perform lemma_life.research_close_pending(run.id,at_time);
        update public.life_research_runs set state = 'stopped',stop_reason = 'page_budget',updated_at = at_time
          where id = run.id returning * into run;
        return jsonb_build_object('ok',false,'code','page_budget','run',lemma_life.research_run_value(run));
      else
        insert into public.life_research_sources(run_id,requested_url,url,visited_urls,lease_expires_at)
          values (run.id,url_arg,url_arg,array[url_arg],least(at_time + interval '30 seconds',run.deadline_at,
            (p_args->>'lease_deadline_at')::timestamptz)) returning * into source;
        update public.life_research_runs set pages_used = pages_used + 1,state = 'running',phase = 'reading',updated_at = at_time
          where id = run.id returning * into run;
        result := result || jsonb_build_object('reservation',jsonb_build_object(
          'id',source.id,'url',source.url,'deadline_at',source.lease_expires_at));
      end if;
    when 'observe_source', 'add_source' then
      if coalesce(p_args->>'reservation_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      select * into source from public.life_research_sources s where s.run_id = run.id
        and s.id = (p_args->>'reservation_id')::uuid;
      if not found or source.fetched_at is not null then return '{"ok":false,"code":"source_unavailable"}'; end if;
      url_arg := coalesce(p_args->>'url',source.visited_urls[cardinality(source.visited_urls)]);
      if lemma_life.research_url(url_arg) is distinct from true then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      if p_operation = 'observe_source' then
        if lemma_life.research_target_allowed(run,url_arg) is distinct from true then
          return '{"ok":false,"code":"avoided"}';
        end if;
        if url_arg <> source.visited_urls[cardinality(source.visited_urls)] then
          if cardinality(source.visited_urls) >= 8 or url_arg = any(source.visited_urls) or exists (
            select 1 from public.life_research_sources s where s.run_id = run.id and s.id <> source.id
              and (url_arg = any(s.visited_urls) or s.url = url_arg)
          ) then return '{"ok":false,"code":"source_unavailable"}'; end if;
          update public.life_research_sources set visited_urls = array_append(visited_urls,url_arg)
            where id = source.id;
        end if;
        return result || jsonb_build_object('reservation',jsonb_build_object(
          'id',source.id,'url',url_arg,'deadline_at',source.lease_expires_at));
      end if;

      status_arg := p_args->>'status';
      quotes_arg := coalesce(p_args->'quotes','[]');
      title_arg := btrim(p_args->>'title');
      if coalesce(status_arg,'') not in ('read','skipped','quarantined')
        or not public.reader_text(p_args->'title',1,500) or title_arg = ''
        or (p_args ? 'used_for' and not public.reader_text(p_args->'used_for',0,120))
        or (p_args ? 'excerpt' and not public.reader_text(p_args->'excerpt',0,8000))
        or not lemma_life.research_quotes(quotes_arg)
        or (status_arg <> 'read' and (quotes_arg <> '[]'::jsonb or coalesce(p_args->>'excerpt','') <> ''))
        or not url_arg = any(source.visited_urls) then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      -- A policy change between the HTTP request and publication prevents
      -- that page from becoming readable evidence or entering the cache.
      if status_arg <> 'skipped' and exists (select 1 from unnest(source.visited_urls) u(url)
        where lemma_life.research_target_allowed(run,u.url) is distinct from true) then
        status_arg := 'skipped';
        code := 'avoided';
      end if;
      update public.life_research_sources set url = url_arg,
        title = case when code is null then title_arg else 'Skipped source' end,
        used_for = case when status_arg = 'read' then coalesce(p_args->>'used_for','') else '' end,
        status = status_arg,quotes = case when status_arg = 'read' then quotes_arg else '[]'::jsonb end,
        excerpt = case when status_arg = 'read' then nullif(p_args->>'excerpt','') end,fetched_at = at_time
        where id = source.id returning * into source;
      if run.pages_used >= (run.budget->>'pages')::integer and not exists (
        select 1 from public.life_research_sources s where s.run_id = run.id and s.fetched_at is null
      ) then
        update public.life_research_runs set phase = 'checking',updated_at = at_time
          where id = run.id returning * into run;
      else
        update public.life_research_runs set updated_at = at_time where id = run.id returning * into run;
      end if;
      result := jsonb_build_object('ok',code is null,'source',lemma_life.research_source_value(source,true));
      if code is not null then result := result || jsonb_build_object('code',code); end if;
    when 'note' then
      if not public.reader_text(p_args->'text',1,1000) or btrim(p_args->>'text') = ''
        or jsonb_array_length(run.notes) >= 100
        or (p_args ? 'used_for' and (not p_args ? 'source_id' or not public.reader_text(p_args->'used_for',0,120)))
        or (p_args ? 'source_id' and coalesce(p_args->>'source_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      if p_args ? 'source_id' then
        select * into source from public.life_research_sources s where s.run_id = run.id
          and s.id = (p_args->>'source_id')::uuid and s.status = 'read' and s.fetched_at is not null;
        if not found then return '{"ok":false,"code":"source_unavailable"}'; end if;
        if p_args ? 'used_for' then
          update public.life_research_sources set used_for = p_args->>'used_for' where id = source.id;
        end if;
      end if;
      update public.life_research_runs set notes = notes || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'text',btrim(p_args->>'text'),'source_id',source.id,'created_at',lemma_life.research_time(at_time)))),
        phase = 'checking',updated_at = at_time
        where id = run.id returning * into run;
    when 'report_context', 'report' then
      if exists (select 1 from public.life_research_sources s cross join lateral unnest(s.visited_urls) u(url)
        where s.run_id = run.id and s.status = 'read'
          and lemma_life.research_target_allowed(run,u.url) is distinct from true) then
        return '{"ok":false,"code":"avoided"}';
      end if;
      if run.reader_ref is not null then
        if p_operation = 'report_context' then
          return result || jsonb_build_object('run',lemma_life.research_run_value(run,true));
        end if;
        return '{"ok":false,"code":"already_reported"}';
      end if;
      if exists (select 1 from public.life_research_sources s where s.run_id = run.id and s.fetched_at is null) then
        return '{"ok":false,"code":"source_pending"}';
      end if;
      if exists (select 1 from public.actions where txid = txid_current()) then
        raise exception 'Research publication requires a new journal transaction' using errcode = '22023';
      end if;
      if p_operation = 'report_context' then
        -- Evidence validation is read-only. All visible Reader changes happen
        -- together in the final, re-authorized report transaction.
        return result || jsonb_build_object('run',lemma_life.research_run_value(run,true));
      end if;
      if not lemma_life.research_string_list(p_args->'source_ids',80,36) then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      if (select count(distinct s.id) from public.life_research_sources s
        join jsonb_array_elements_text(p_args->'source_ids') as e(id) on s.id::text = e.id
        where s.run_id = run.id and s.status = 'read' and s.fetched_at is not null
          and lemma_life.research_target_allowed(run,s.url)) <> jsonb_array_length(p_args->'source_ids') then
        return '{"ok":false,"code":"source_unavailable"}';
      end if;
      if not public.reader_text(p_args->'title',1,120) or not public.reader_text(p_args->'markdown',1,262144) then
        return '{"ok":false,"code":"invalid_arguments"}';
      end if;
      title_arg := p_args->>'title';
      markdown_arg := p_args->>'markdown';
      path_id := lemma_life.research_shelf(p_owner_id);
      book_id := lemma_life.research_write_markdown(p_owner_id,path_id,title_arg,
        'research-report-' || run.id::text || '.md',markdown_arg,p_args->'sections');
      insert into public.life_research_reports(id,user_id,run_id,markdown)
        values (book_id,p_owner_id,run.id,markdown_arg);
      update public.life_research_runs set phase = 'writing',updated_at = at_time
        where id = run.id returning * into run;
      select a.no into strict action_no from public.actions a where a.txid = txid_current();
      result := result || jsonb_build_object('action_no',action_no);
    when 'finish' then
      if run.state <> 'done' then
        perform lemma_life.research_close_pending(run.id,at_time);
        update public.life_research_runs set state = 'done',stop_reason = null,updated_at = at_time
          where id = run.id returning * into run;
      end if;
  end case;
  return result || jsonb_build_object('run',lemma_life.research_run_value(run));
end
$$;
revoke all on function lemma_life.research_time(timestamptz),lemma_life.research_source_value(public.life_research_sources,boolean),
  lemma_life.research_run_value(public.life_research_runs,boolean),
  lemma_life.research_target_allowed(public.life_research_runs,text),
  lemma_life.research_close_pending(uuid,timestamptz),public.life_research_command(uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.life_research_command(uuid,text,jsonb) to service_role;

-- The existing owner-wide Stop advances the Life policy generation. Close
-- Research within that same transaction, including any outstanding permits.
create function lemma_life.research_global_stop()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with stopped as (
    update public.life_research_runs r set state = 'stopped',stop_reason = 'global_stop',updated_at = new.stopped_at
      where r.owner_id = new.user_id and (r.state in ('planned','running','paused')
        or (r.state = 'stopped' and r.stop_reason in ('page_budget','time_budget')))
      returning r.id
  ) update public.life_research_sources s set fetched_at = new.stopped_at
    from stopped where s.run_id = stopped.id and s.fetched_at is null;
  return null;
end
$$;
revoke all on function lemma_life.research_global_stop() from public, anon, authenticated, service_role;
create trigger research_global_stop after update of generation,stopped_at on public.life_policy
  for each row when (new.generation is distinct from old.generation and not new.enabled and new.stopped_at is not null)
  execute function lemma_life.research_global_stop();
