-- Apply the worker bound to eligible inputs. The existing owner snapshot is the complete detail source.
create function public.money_supply_level_page(p_job_id uuid,p_lease_id uuid,p_after uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  job public.money_jobs%rowtype;
  day date;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select * into job from public.money_jobs j where j.id=p_job_id and j.kind='insights'
    and j.status='running' and j.lease_id=p_lease_id and j.lease_until>pg_catalog.statement_timestamp();
  if job.id is null or job.idempotency_key<>'insights:'||lemma_money.watermark(job.user_id) then return '[]'; end if;
  day:=lemma_money.owner_day(job.user_id);

  return (select coalesce(pg_catalog.jsonb_agg(batch.input order by batch.id),'[]'::jsonb) from (
    select s.id, pg_catalog.jsonb_build_object(
    'id',s.id,'on',day,'version',s.version,'sourceId',latest.id,'sourceOn',latest.observed_on,'expiresOn',s.expires_on,
    'dailyRate',s.daily_rate,'lowAt',s.reorder_at,'events',history.events)
    as input from public.supply_items s
    join lateral (
      select o.id,o.observed_on from public.supply_observations o
      where o.user_id=job.user_id and o.item_id=s.id and o.observed_on between day-90 and day
      order by o.observed_at desc,o.id desc limit 1
    ) latest on true
    join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'on',o.observed_on,'quantity',o.quantity,
        'kind',coalesce(o.level_state,o.kind))
        order by o.observed_on,o.observed_at,o.id) as events,
        bool_or(o.kind='level') as has_level
      from (select * from public.supply_observations where user_id=job.user_id and item_id=s.id
        and observed_on between day-90 and day order by observed_on desc,observed_at desc,id desc limit 80) o
    ) history on history.has_level
    where s.user_id=job.user_id and not s.archived and s.reorder_at>0 and coalesce(s.expires_on,day)>=day
      and (p_after is null or s.id>p_after) and not exists(select 1 from public.money_supply_level_estimates e where e.user_id=job.user_id and e.item_id=s.id
      and e.item_version=s.version and e.source_id=latest.id and e.as_of_on=day)
    order by s.id limit 50) batch);
end;
$$;
revoke all on function public.money_supply_level_page(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_level_page(uuid,uuid,uuid) to service_role;

create or replace function public.money_supply_level_inputs(p_job_id uuid,p_lease_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select public.money_supply_level_page(p_job_id,p_lease_id,null);
$$;

create or replace function lemma_money.supplies(p_owner uuid) returns jsonb
language sql stable set search_path='' as $$
  with owner_day as (select lemma_money.owner_day(p_owner) as day)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'version',s.version,
    'label',s.label,'itemClass',s.item_class,'area',s.area,'unit',s.unit,
    'quantity',case when o.state is not null then '' else coalesce(o.quantity,0)::text end,
    'observedOn',coalesce(o.observed_on,s.created_at::date),
    'estimatedQuantity',case when s.expires_on<d.day or o.state='out' and e.item_id is null and changes.events=0 then '0'
      when e.item_id is not null then e.quantity::text when o.state is not null then '' else t.estimated::text end,
    'dailyRate',s.daily_rate,'reorderAt',s.reorder_at,'expiresOn',s.expires_on,'archived',s.archived,
    'status',case when o.id is null then 'check' when s.expires_on<d.day then 'out'
      when d.day-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'check'
      when o.state is not null and e.item_id is null and changes.events>0 then 'check'
      when o.state is not null and (e.item_id is null or o.observed_on=d.day and changes.events=0) then o.state
      when coalesce(e.quantity,t.estimated)<=0 then 'out'
      when coalesce(e.quantity,t.estimated)<=s.reorder_at then 'low' else 'enough' end,
    'grade',case when o.id is null then 'missing'
      when d.day-o.observed_on>case when s.expires_on is null then 60 else 14 end then 'stale'
      when o.state is not null and e.item_id is not null then 'estimated'
      when o.state is not null and (o.state<>'out' or changes.events>0) and coalesce(s.expires_on,d.day)>=d.day then 'missing'
      when o.observed_on=d.day and changes.events=0 then 'reported'
      else 'estimated' end)
    || case when o.state is not null then pg_catalog.jsonb_build_object('levelState',o.state) else '{}'::jsonb end
    || case when e.item_id is not null then pg_catalog.jsonb_build_object('levelEstimate',
      pg_catalog.jsonb_build_object('low',e.low,'high',e.high,'runout',e.runout)) else '{}'::jsonb end
    order by s.archived,s.area,s.label,s.id),'[]'::jsonb)
  from (select * from public.supply_items where user_id=p_owner) s
  cross join owner_day d
  left join lateral (
    select o.*,o.level_state as state
    from public.supply_observations o where user_id=p_owner and item_id=s.id
      and kind in ('count','level') and observed_on<=d.day
    order by observed_on desc,observed_at desc,id desc limit 1
  ) o on true
  left join lateral (
    select id from public.supply_observations where user_id=p_owner and item_id=s.id and observed_on between d.day-90 and d.day
    order by observed_at desc,id desc limit 1
  ) latest on true
  left join public.money_supply_level_estimates e on e.user_id=p_owner and e.item_id=s.id and not s.archived
    and e.as_of_on=d.day and e.item_version=s.version and e.source_id=latest.id and coalesce(s.expires_on,d.day)>=d.day
  left join lateral (
    select coalesce(sum(case event.kind when 'purchase' then event.quantity else -event.quantity end),0) as units,
      count(*) as events
    from public.supply_observations event where event.user_id=p_owner and event.item_id=s.id
      and event.kind in ('purchase','use','waste') and event.observed_on<=d.day
      and (o.id is null or (event.observed_on,event.observed_at,event.id)>(o.observed_on,o.observed_at,o.id))
  ) changes on true
  left join lateral (
    select case when o.id is not null then greatest(0,o.quantity+changes.units-s.daily_rate*(d.day-o.observed_on))
      else greatest(0,changes.units) end estimated
  ) t on true;
$$;

-- Keep the existing scoped connector bound while owner and calculation readers use complete inventory.
create or replace function lemma_money.mcp_context(g public.money_grants,p_purpose text,p_include text[] default null,
  p_category_key text default null,p_item_class text default null) returns jsonb
language plpgsql set search_path = '' as $$
declare
  facts jsonb:='{}';
  row public.money_snapshots%rowtype;
  cash jsonb;
  owner_day date:=lemma_money.owner_day(g.user_id);
  scopes text[]:=g.scopes;
  requested text[]:=coalesce(p_include,array['envelopes','obligations','supplies','policies','holdings','goals','tax']);
  field_name text;
  redaction text:='chat_basic';
  stage_category_id uuid;
  stage_supply_id uuid;
  stock_candidates uuid[];
begin
  if not scopes && array['money.context.basic','money.context.balances','money.context.supplies','money.context.investments'] then
    raise exception 'This connection cannot read Money context' using errcode='42501';
  end if;
  if p_category_key is not null and p_purpose in ('purchase','meal','transport') then
    select c.id into stage_category_id from public.money_categories c where c.user_id=g.user_id
      and c.key=p_category_key and not c.archived;
  end if;
  if 'supplies'=any(requested) and 'money.context.supplies'=any(scopes) and p_purpose='purchase'
    and p_item_class ~ '^[a-z][a-z0-9_.-]{0,79}$' then
    select array_agg(c.id) into stock_candidates from (
      select id from public.supply_items where user_id=g.user_id and item_class=p_item_class and not archived limit 2
    ) c;
    if cardinality(stock_candidates)=1 then stage_supply_id:=stock_candidates[1]; end if;
  end if;
  if 'money.context.basic'=any(scopes) then
    cash:=lemma_money.safe_to_spend(g.user_id);
    if cash is not null then facts:=facts||pg_catalog.jsonb_build_object('safeToSpend',cash||'{"basis":["cashflow-baseline"]}'); end if;
    if p_purpose in ('purchase','investment','review','general') then
      facts:=facts||pg_catalog.jsonb_build_object('reserve',lemma_money.fact(
        (lemma_money.settings(g.user_id)->>'reserveMinor')::numeric,'reported',pg_catalog.now(),array['money-settings']));
    end if;
    if 'obligations'=any(requested) and p_purpose in ('purchase','investment','review','general') then
      facts:=facts||pg_catalog.jsonb_build_object('upcoming',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'label',initcap(replace(o.kind,'_',' ')),'dueOn',o.due_on,'amountMinor',o.amount_minor,'grade',o.grade,
        'asOf',o.updated_at,'autopay',o.autopay) order by o.due_on,o.id)
        from (select * from public.money_obligations where user_id=g.user_id and status='scheduled'
          and due_on between owner_day and owner_day+case when p_purpose in ('investment','review') then 30 else 7 end
          order by due_on,id limit 12) o),'[]'));
    end if;
    if 'envelopes'=any(requested) and p_purpose in ('purchase','meal','transport','review') then
      facts:=facts||pg_catalog.jsonb_build_object('envelopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'name',lemma_money.chat_name(e.value->>'label'),'limitMinor',e.value->'budgetMinor',
        'spentMinor',e.value->'spentMinor','hard',e.value->'hard','grade','derived','asOf',pg_catalog.now()))
        from pg_catalog.jsonb_array_elements(lemma_money.envelopes(g.user_id,owner_day)) e(value)
        left join public.money_categories c on c.user_id=g.user_id and c.id::text=e.value->>'categoryId'
        where p_purpose='review' or e.value->>'categoryId' is null or e.value->>'categoryId'=stage_category_id::text
          or p_purpose='meal' and c.key like 'food.%' or p_purpose='transport' and c.key like 'transport.%'),'[]'));
    end if;
    if 'policies'=any(requested) and p_purpose in ('purchase','meal','transport','review') then
      facts:=facts||pg_catalog.jsonb_build_object('policies',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind',m.kind,'hardness',m.effect,'limitMinor',m.limit_minor,'days',m.days,'asOf',m.updated_at) order by m.kind,m.id)
        from (select * from public.money_policies where user_id=g.user_id and enabled
          and (p_purpose='review' or category_id is null)
          and (p_purpose not in ('meal','transport')
            or p_purpose='meal' and kind in ('time_window','purchase_cap')
            or p_purpose='transport' and kind in ('transport_risk','spend_control','purchase_cap'))
          order by kind,id limit 20) m),'[]'));
    end if;
  end if;

  if 'money.context.balances'=any(scopes) and p_purpose in ('investment','review') then
    redaction:='chat_balances';
    facts:=facts||pg_catalog.jsonb_build_object('balances',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'label',initcap(replace(a.kind,'_',' '))||case when a.mask is not null then ' ••'||a.mask else '' end,
      'balance',lemma_money.account_balance(g.user_id,a,owner_day)-'balanceMinor') order by a.kind,a.id)
      from (select * from public.money_accounts where user_id=g.user_id and status='active' order by kind,id limit 50) a),'[]'));
  end if;
  if 'supplies'=any(requested) and 'money.context.supplies'=any(scopes) and
    (p_purpose='meal' or p_purpose='purchase' and stage_supply_id is not null) then
    facts:=facts||pg_catalog.jsonb_build_object('supplies',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'item',lemma_money.chat_name(s.value->>'label'),'quantity',s.value->'estimatedQuantity',
      'grade',s.value->'grade','asOf',s.value->'observedOn','useBy',s.value->'expiresOn') order by s.ordinality)
      from (select stock.value,stock.ordinality
        from pg_catalog.jsonb_array_elements(lemma_money.supplies(g.user_id)) with ordinality stock(value,ordinality)
        where stock.value->>'archived'='false' and lemma_money.chat_name(stock.value->>'label') is not null
          and (p_purpose='meal' or stock.value->>'id'=stage_supply_id::text)
        order by stock.ordinality limit 50) s),'[]'));
  end if;
  if 'money.context.investments'=any(scopes) and p_purpose in ('investment','review') then
    redaction:='chat_invest';
    if 'holdings'=any(requested) then
      facts:=facts||pg_catalog.jsonb_build_object('holdings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind',h.kind,'assetClass',h.asset_class,'valueMinor',h.value_minor,'grade',h.grade,'asOf',h.as_of)
        order by h.kind,h.asset_class,h.value_minor desc)
        from (select * from public.invest_holdings where user_id=g.user_id order by value_minor desc,id limit 50) h),'[]'));
    end if;
    if 'goals'=any(requested) then
      facts:=facts||pg_catalog.jsonb_build_object('goals',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'name',lemma_money.chat_name(t.label),'targetMinor',t.target_minor,'targetOn',t.target_on,
        'probability',t.probability,'grade',case when t.probability is null then 'reported' else 'estimated' end,'asOf',t.updated_at)
        order by t.priority desc,t.id)
        from (select * from public.money_goals where user_id=g.user_id order by priority desc,id limit 25) t),'[]'));
    end if;
  end if;
  select array_agg(key order by key) into requested from pg_catalog.jsonb_object_keys(facts) keys(key);
  insert into public.money_snapshots(user_id,purpose,watermark,content,field_set,redaction,grant_id,expires_at)
  values(g.user_id,p_purpose,lemma_money.watermark(g.user_id),facts||pg_catalog.jsonb_strip_nulls(
    pg_catalog.jsonb_build_object('_categoryId',stage_category_id,'_supplyId',stage_supply_id)),
    coalesce(requested,'{}'),redaction,g.id,
    least(g.expires_at,pg_catalog.now()+interval '15 minutes')) returning * into row;
  return pg_catalog.jsonb_build_object('snapshotId',row.id,'asOf',row.as_of,'watermark',row.watermark,'expiresAt',row.expires_at,
    'purpose',p_purpose,'facts',facts,'coverage',(select pg_catalog.jsonb_build_object('accounts',count(*))
      from public.money_accounts where user_id=g.user_id and status='active'),
    'untrusted',pg_catalog.jsonb_build_array('facts.envelopes[].name','facts.supplies[].item','facts.goals[].name'),
    'omitted',pg_catalog.jsonb_build_array('account identifiers','references','raw evidence','out-of-scope fields'));
end;
$$;

create or replace function public.money_mcp_call(p_token_hash text,p_oauth_owner uuid,p_oauth_client text,p_tool text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<mcp_state>>
declare
  grant_row public.money_grants%rowtype;
  snapshot public.money_snapshots%rowtype;
  proposal public.money_proposals%rowtype;
  decision public.money_decisions%rowtype;
  purpose text:=p_payload->>'purpose';
  output jsonb;
  context jsonb;
  draft jsonb;
  cmd jsonb;
  requested text[];
  needed_scope text;
  ref uuid;
  row_total integer:=0;
  started timestamptz:=pg_catalog.clock_timestamp();
  client text:=case when p_payload->>'client' in ('claude','chatgpt') then p_payload->>'client' else 'other' end;
  request_kind text;
  operation_name text;
  resource_name text;
  error_code text;
  grant_use_count bigint;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  if pg_catalog.jsonb_typeof(p_payload) is distinct from 'object' or pg_catalog.octet_length(p_payload::text)>30000
      or p_tool is null or p_tool not in ('context','query','evaluate','save_evaluation','decide','record','propose','status') then
    raise exception 'Invalid Money tool request' using errcode='22023';
  end if;
  grant_row:=lemma_money.active_grant(p_token_hash,p_oauth_owner,p_oauth_client);
  if grant_row.id is null then return '{"error":{"code":"scope_denied","message":"Money connection expired or was revoked."}}'; end if;
  -- Same lock order as owner app commands, including connection revocation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||grant_row.user_id,0));
  select * into grant_row from public.money_grants g where g.id=grant_row.id and g.revoked_at is null and g.expires_at>pg_catalog.now() for update;
  if grant_row.id is null then return '{"error":{"code":"scope_denied","message":"Money connection expired or was revoked."}}'; end if;
  select count(*) into grant_use_count from public.money_grant_uses where grant_id=grant_row.id
    and created_at>pg_catalog.now()-interval '1 day';
  if grant_use_count>=600 or (select count(*) from public.money_grant_uses where grant_id=grant_row.id
    and created_at>pg_catalog.now()-interval '1 minute')>=60 then
    return '{"error":{"code":"rate_limited","message":"Money connection call limit reached."}}';
  end if;
  if p_tool='status' then purpose:=coalesce(purpose,grant_row.purposes[1]); end if;

  begin
    if purpose is null or not (purpose=any(grant_row.purposes)) then
      raise exception 'This purpose was not granted' using errcode='P4103';
    end if;
    needed_scope:=case p_tool when 'query' then case p_payload->>'resource'
      when 'entries' then 'money.query.entries' when 'holdings' then 'money.context.investments'
      when 'lots' then 'money.context.investments' when 'supplies' then 'money.context.supplies'
      when 'imports' then 'money.query.entries' else 'money.context.basic' end
      when 'evaluate' then 'money.evaluate' when 'save_evaluation' then 'money.evaluate'
      when 'decide' then 'money.record' when 'record' then 'money.record' when 'propose' then 'money.propose' end;
    if needed_scope is not null and not (needed_scope=any(grant_row.scopes)) then
      raise exception 'This action needs an additional Money connection scope' using errcode='42501';
    end if;

    if p_tool='context' then
      perform lemma_money.only_keys(p_payload,array['purpose','include','horizon','client','categoryKey','itemClass'],'tool');
      if p_payload ? 'include' then requested:=lemma_money.string_array(p_payload,'include',7); end if;
      output:=lemma_money.mcp_context(grant_row,purpose,requested,
        lemma_money.text_value(p_payload,'categoryKey',80),lemma_money.text_value(p_payload,'itemClass',80));
    elsif p_tool='status' then
      perform lemma_money.only_keys(p_payload,array['purpose'],'tool');
      output:=pg_catalog.jsonb_build_object('grant',pg_catalog.jsonb_build_object('scopes',grant_row.scopes,
        'purposes',grant_row.purposes,'expiresAt',grant_row.expires_at),'engine',
        pg_catalog.jsonb_build_object('served',coalesce(lemma_money.forecast(grant_row.user_id)->>'engine','simple'),
          'calibration',lemma_money.forecast(grant_row.user_id)->'calibration'),
        'pending',pg_catalog.jsonb_build_object('proposals',(select count(*) from public.money_proposals
          where user_id=grant_row.user_id and grant_id=grant_row.id and status='pending' and expires_at>pg_catalog.now())));
    elsif p_tool='query' then
      if p_payload->>'resource'='entries' then
        output:=lemma_money.mcp_entries(grant_row.user_id,purpose,p_payload);
      elsif p_payload->>'resource'='holdings' and purpose in ('review','investment') then
        output:=pg_catalog.jsonb_build_object('resource',p_payload->>'resource','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('kind',h.kind,'assetClass',h.asset_class,'valueMinor',h.value_minor,'grade',h.grade,'asOf',h.as_of)
          order by h.value_minor desc,h.id) from (select * from public.invest_holdings where user_id=grant_row.user_id
          order by value_minor desc,id limit least(50,greatest(1,coalesce((p_payload->>'limit')::integer,20)))) h),'[]'));
      elsif p_payload->>'resource'='lots' and purpose in ('review','investment') then
        output:=pg_catalog.jsonb_build_object('resource','lots','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('kind',r.kind,'assetClass',r.asset_class,'acquiredOn',r.acquired_on,
            'units',r.quantity_open::text,'costMinor',r.cost_minor,'grade','derived','asOf',r.created_at)
          order by r.acquired_on,r.fifo_seq) from (
            select l.*,h.kind,h.asset_class from public.invest_lots l join public.invest_holdings h on h.user_id=l.user_id and h.id=l.holding_id
            where l.user_id=grant_row.user_id and l.quantity_open>0 order by l.acquired_on,l.fifo_seq limit 50
          ) r),'[]'));
      elsif p_payload->>'resource'='series' and purpose in ('review','general') then
        output:=pg_catalog.jsonb_build_object('resource','series','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('label',lemma_money.chat_name(r.label),'kind',r.kind,'amountMinor',r.amount_minor,
            'cadence',r.cadence,'nextOn',r.next_on,'status',r.status,'asOf',r.updated_at) order by r.next_on,r.id)
          from (select * from public.money_series where user_id=grant_row.user_id and status in ('active','proposed')
            order by next_on,id limit 50) r),'[]'),'untrusted',array['items[].label']);
      elsif p_payload->>'resource'='wishlist' and purpose in ('purchase','review','general') then
        output:=pg_catalog.jsonb_build_object('resource','wishlist','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('label',lemma_money.chat_name(r.title),'amountMinor',r.amount_minor,
            'status',r.status,'checkOn',r.check_on,'grade','reported','asOf',r.updated_at) order by r.check_on,r.id)
          from (select * from public.money_wishlist_items where user_id=grant_row.user_id and status in ('waiting','ready')
            order by check_on,id limit 50) r),'[]'),'untrusted',array['items[].label']);
      elsif p_payload->>'resource'='decisions' then
        output:=pg_catalog.jsonb_build_object('resource','decisions','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('decisionId',r.id,'code','#'||r.decision_no,'version',r.version,'kind',r.kind,
            'title',lemma_money.chat_name(r.title),'amountMinor',r.amount_minor,'status',r.status,
            'verdict',r.proof->'verdict','grade',r.proof->'grade','asOf',r.created_at) order by r.created_at desc,r.id)
          from (select d.* from public.money_decisions d join public.money_snapshots q on q.user_id=d.user_id and q.id=d.snapshot_id
            where d.user_id=grant_row.user_id and q.grant_id=grant_row.id and q.purpose=mcp_state.purpose
            order by d.created_at desc,d.id limit 50) r),'[]'),'untrusted',array['items[].title']);
      elsif p_payload->>'resource'='supplies' and purpose='meal' then
        output:=pg_catalog.jsonb_build_object('resource','supplies','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('item',lemma_money.chat_name(s.value->>'label'),'quantity',s.value->'estimatedQuantity',
          'grade',s.value->'grade','asOf',s.value->'observedOn') order by s.ordinality) from
          (select stock.value,stock.ordinality
            from pg_catalog.jsonb_array_elements(lemma_money.supplies(grant_row.user_id)) with ordinality stock(value,ordinality)
            where stock.value->>'archived'='false' and lemma_money.chat_name(stock.value->>'label') is not null
            order by stock.ordinality limit 50) s),'[]'),
          'untrusted',array['items[].item']);
      elsif p_payload->>'resource'='obligations' and purpose in ('review','investment','general','purchase') then
        output:=pg_catalog.jsonb_build_object('resource','obligations','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('kind',o.kind,'label',initcap(replace(o.kind,'_',' ')),
          'dueOn',o.due_on,'amountMinor',o.amount_minor,'grade',o.grade,'asOf',o.updated_at) order by o.due_on,o.id)
          from (select * from public.money_obligations where user_id=grant_row.user_id and status='scheduled'
            and due_on between lemma_money.owner_day(grant_row.user_id) and lemma_money.owner_day(grant_row.user_id)+
              case when purpose in ('investment','review') then 30 else 7 end order by due_on,id limit 50) o),'[]'));
      elsif p_payload->>'resource'='imports' and purpose in ('review','general') then
        output:=pg_catalog.jsonb_build_object('resource','imports','items',coalesce((select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('no','I-'||i.import_no,'status',i.status,'fromOn',i.from_on,'toOn',i.to_on,'grade',i.grade)
          order by i.created_at desc,i.id) from (select * from public.money_import_batches where user_id=grant_row.user_id
            order by created_at desc,id limit 50) i),'[]'));
      else raise exception 'This resource is unavailable for this purpose' using errcode='P4103'; end if;
      row_total:=least(50,pg_catalog.jsonb_array_length(coalesce(output->'items',output->'groups','[]')));
    elsif p_tool in ('evaluate','save_evaluation') then
      if not ('money.context.basic'=any(grant_row.scopes)) then raise exception 'Evaluation needs basic context' using errcode='42501'; end if;
      ref:=(p_payload->>'snapshotId')::uuid;
      select * into snapshot from public.money_snapshots s where s.user_id=grant_row.user_id and s.id=ref
        and s.grant_id=grant_row.id and s.purpose=mcp_state.purpose and s.expires_at>pg_catalog.now();
      if snapshot.id is null or snapshot.watermark<>lemma_money.watermark(grant_row.user_id) then
        raise exception 'Refresh the Money context snapshot' using errcode='P4102';
      end if;
      draft:=p_payload->'request';
      request_kind:=draft->>'kind';
      if (case when request_kind in ('debt_vs_invest','investment') then 'investment'
        when request_kind='subscription' then 'general' else request_kind end) is distinct from purpose then
        raise exception 'Evaluation must match its snapshot purpose' using errcode='P4103';
      end if;
      context:=lemma_money.evaluation_context(grant_row.user_id,(draft - array['accountId','categoryId','supplyId'])
        || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('categoryId',snapshot.content->'_categoryId',
          'supplyId',snapshot.content->'_supplyId')),true)|| pg_catalog.jsonb_build_object('expiresAt',snapshot.expires_at);
      if p_tool='evaluate' then
        output:=context;
      else
        output:=lemma_money.save_evaluation(grant_row.user_id,draft,context,p_payload->'proof',grant_row.id,snapshot.id);
      end if;
    elsif p_tool='propose' then
      ref:=(p_payload->>'operationId')::uuid;
      draft:=p_payload-array['operationId','purpose','client'];
      select * into proposal from public.money_proposals q where q.user_id=grant_row.user_id and q.id=ref;
      if proposal.id is null then
        proposal:=lemma_money.create_proposal(grant_row.user_id,ref,draft,grant_row.id,client);
      elsif proposal.grant_id is distinct from grant_row.id or proposal.kind is distinct from draft->>'kind'
        or proposal.patch is distinct from draft->'payload' or proposal.reason is distinct from
          coalesce(lemma_money.text_value(draft,'rationale',600),'') then
        raise exception 'operationId reused with different proposal' using errcode='22023';
      end if;
      output:=pg_catalog.jsonb_build_object('proposalNo','M-'||proposal.proposal_no,'status',proposal.status,
        'inboxUrl','/proposals');
    elsif p_tool='record' then
      cmd:=p_payload->'command';
      resource_name:=cmd->>'resource';
      operation_name:=cmd->>'operation';
      if coalesce(not ((resource_name='money_entries' and operation_name='create_manual')
        or (resource_name in ('money_classifications','money_entries') and operation_name in ('add_note','add_tags'))
        or (resource_name='supply_observations' and operation_name='observe' and 'money.context.supplies'=any(grant_row.scopes))
        or (resource_name in ('money_wishlist','money_wishlist_items') and operation_name in ('add','answer_check'))
        or (resource_name='money_decisions' and operation_name='record_outcome')),true) then
        raise exception 'This Money write needs approval in Lemma' using errcode='42501';
      end if;
      if (resource_name in ('money_wishlist','money_wishlist_items') and purpose not in ('purchase','general','review'))
        or (resource_name='supply_observations' and purpose not in ('purchase','meal','review'))
        or (resource_name in ('money_entries','money_classifications') and purpose='investment') then
        raise exception 'This write is outside the connection purpose' using errcode='P4103';
      end if;
      if resource_name='money_decisions' and not exists(
        select 1 from public.money_decisions d join public.money_snapshots s on s.user_id=d.user_id and s.id=d.snapshot_id
        where d.user_id=grant_row.user_id and d.id=(cmd#>>'{target,id}')::uuid and s.grant_id=grant_row.id and s.purpose=mcp_state.purpose
      ) then raise exception 'This decision is unavailable to the connection' using errcode='42501'; end if;
      if resource_name='money_entries' and operation_name='create_manual' and
        (cmd#>'{patch,occurredAt}' is not null or cmd#>'{patch,valueOn}' is not null and
         lemma_money.civil_date(cmd->'patch','valueOn')<>lemma_money.owner_day(grant_row.user_id)) then
        raise exception 'Chat records only spending you report for today' using errcode='42501';
      end if;
      output:=lemma_money.command(grant_row.user_id,cmd,'mcp_money',client);
    else
      ref:=(p_payload->>'decisionId')::uuid;
      select d.* into decision from public.money_decisions d
        join public.money_snapshots s on s.user_id=d.user_id and s.id=d.snapshot_id
        where d.user_id=grant_row.user_id and d.id=ref and s.grant_id=grant_row.id and s.purpose=mcp_state.purpose;
      if decision.id is null then raise exception 'This decision is unavailable to the connection' using errcode='42501'; end if;
      operation_name:=case p_payload->>'action' when 'choose' then 'choose' when 'outcome' then 'record_outcome' end;
      cmd:=pg_catalog.jsonb_build_object('operationId',p_payload->'operationId','schemaVersion',1,
        'resource','money_decisions','operation',operation_name,'target',pg_catalog.jsonb_build_object('id',ref),
        'expectedVersion',p_payload->'expectedVersion','patch',case when operation_name='choose' then
          pg_catalog.jsonb_build_object('chosenKey',p_payload->'chosenKey') else pg_catalog.jsonb_build_object('outcome',p_payload->'outcome') end);
      output:=lemma_money.command(grant_row.user_id,cmd,'mcp_money',client);
    end if;
  exception when data_exception or integrity_constraint_violation or no_data_found or insufficient_privilege
    or sqlstate 'P4102' or sqlstate 'P4103' then
    get stacked diagnostics error_code=returned_sqlstate;
    output:=pg_catalog.jsonb_build_object('error',pg_catalog.jsonb_build_object(
      'code',case error_code when 'P4102' then 'snapshot_stale' when 'P4103' then 'purpose_denied'
        when '42501' then 'scope_denied' else 'validation_failed' end,
      'message',case error_code when 'P4102' then 'Refresh the Money context snapshot.'
        when 'P4103' then 'This purpose or resource is outside the connection.'
        when '42501' then 'This action needs a matching scope or approval in Lemma.'
        else 'The Money request is invalid or the record is unavailable.' end));
  end;

  insert into public.money_grant_uses(user_id,grant_id,tool,purpose,arguments_sha256,result_sha256,summary,row_count,elapsed_ms)
  values(grant_row.user_id,grant_row.id,'money_'||p_tool,case when purpose=any(grant_row.purposes) then purpose end,
    lemma_money.digest(p_payload::text),lemma_money.digest(coalesce(output,'null')::text),
    lemma_money.grant_activity_summary(p_tool,p_payload,output),
    row_total,greatest(0,(extract(epoch from pg_catalog.clock_timestamp()-started)*1000)::integer));
  update public.money_grants set last_used_at=pg_catalog.now() where id=grant_row.id;
  return coalesce(output,'{}')||'{"schemaVersion":1}'::jsonb;
end;
$$;
