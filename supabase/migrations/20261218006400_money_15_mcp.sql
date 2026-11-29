create function lemma_money.active_grant(p_hash text,p_oauth_owner uuid,p_oauth_client text)
returns public.money_grants language sql stable set search_path = '' as $$
  select g from public.money_grants g
  where g.revoked_at is null and g.expires_at>pg_catalog.now()
    and ((p_hash ~ '^[a-f0-9]{64}$' and p_oauth_owner is null and p_oauth_client is null and g.token_hash=p_hash)
      or (p_hash is null and g.user_id=p_oauth_owner and g.oauth_client_id=p_oauth_client))
  order by g.created_at desc,g.id desc limit 1;
$$;
revoke all on function lemma_money.active_grant(text,uuid,text) from public, anon, authenticated, service_role;

create function public.money_mcp_grant_active(p_token_hash text,p_oauth_owner uuid default null,p_oauth_client text default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  return (lemma_money.active_grant(p_token_hash,p_oauth_owner,p_oauth_client)).id is not null;
end;
$$;
revoke all on function public.money_mcp_grant_active(text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.money_mcp_grant_active(text,uuid,text) to service_role;

create function lemma_money.chat_name(p text) returns text
language sql immutable set search_path = '' as $$
  -- Generic database rows may contain pasted identifiers. Only short names
  -- made of ordinary characters survive, and sender IDs remain app-only.
  select case when p is null or length(p) not between 1 and 60 or p ~ '[0-9]{4,}|[@/\\:]|https?'
    or p ~ '[[:cntrl:]]' then null else p end;
$$;
revoke all on function lemma_money.chat_name(text) from public, anon, authenticated, service_role;

create function lemma_money.mcp_context(g public.money_grants,p_purpose text,p_include text[] default null,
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
      'grade',s.value->'grade','asOf',s.value->'observedOn','useBy',s.value->'expiresOn'))
      from pg_catalog.jsonb_array_elements(lemma_money.supplies(g.user_id)) s(value)
      where s.value->>'archived'='false' and lemma_money.chat_name(s.value->>'label') is not null
        and (p_purpose='meal' or s.value->>'id'=stage_supply_id::text)),'[]'));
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
revoke all on function lemma_money.mcp_context(public.money_grants,text,text[],text,text) from public, anon, authenticated, service_role;

create function lemma_money.mcp_entries(p_owner uuid,p_purpose text,p jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
<<local_state>>
declare
  date_from date:=lemma_money.civil_date(p,'from');
  date_to date:=lemma_money.civil_date(p,'to');
  row_limit integer:=coalesce(lemma_money.minor(p,'limit',false),20);
  grouping text:=coalesce(p->>'groupBy','none');
  filters jsonb:=coalesce(p->'filters','{}');
  records jsonb;
  output jsonb;
  merchant text;
  grade text;
  category text;
  categories text[];
  contains_merchant text;
  min_minor bigint;
  max_minor bigint;
begin
  perform lemma_money.only_keys(p,array['resource','from','to','filters','groupBy','limit','cursor','purpose'],'query');
  perform lemma_money.only_keys(filters,array['categoryKey','categoryKeys','counterparty','grade',
    'text','minMinor','maxMinor','status'],'query filters');
  merchant:=lower(lemma_money.text_value(filters,'counterparty',120));
  grade:=lemma_money.text_value(filters,'grade',20);
  category:=lemma_money.text_value(filters,'categoryKey',80);
  categories:=case when filters ? 'categoryKeys' then lemma_money.string_array(filters,'categoryKeys',20)
    when category is not null then array[category] end;
  contains_merchant:=lower(lemma_money.text_value(filters,'text',120));
  min_minor:=lemma_money.minor(filters,'minMinor',false);
  max_minor:=lemma_money.minor(filters,'maxMinor',false);
  if (filters ? 'status' and filters->>'status'<>'posted') or min_minor<0 or max_minor<0 or min_minor>max_minor then
    raise exception 'Chat queries use posted facts and nonnegative amount bounds' using errcode='22023';
  end if;
  if date_from is null or date_to is null or date_to-date_from not between 0 and 399
    or row_limit not between 1 and 50 or grouping not in ('none','day','week','month','category','counterparty') then
    raise exception 'Query requires dates within 400 days and at most 50 rows' using errcode='22023';
  end if;
  if p_purpose not in ('review','general') and (p_purpose<>'purchase' or date_to-date_from>89 or cardinality(categories) is distinct from 1) then
    raise exception 'This purpose can read only similar purchases within 90 days' using errcode='42501';
  end if;
  if grouping='none' then
    records:=lemma_money.entries_page(p_owner,pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'fromOn',date_from,'toOn',date_to,'merchantName',merchant,'merchantText',contains_merchant,
      'kind',case when p_purpose='purchase' then 'expense' end,'categoryKeys',categories,'postedOnly',true,
      'minMinor',min_minor,'maxMinor',max_minor,'grade',grade)),p->>'cursor',row_limit);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('entryNo',r.value->'entryNo','valueOn',r.value->'valueOn',
      'amountMinor',abs((r.value->>'amountMinor')::numeric),'direction',case when (r.value->>'amountMinor')::numeric<0 then 'debit' else 'credit' end,
      'merchant',lemma_money.chat_name(r.value->>'merchantText'),'categoryKey',k.key,'grade',r.value->'grade','asOf',r.value->'createdAt')
      order by r.n),'[]') into output
    from pg_catalog.jsonb_array_elements(records->'items') with ordinality r(value,n)
    left join public.money_categories k on k.user_id=p_owner and k.id::text=r.value->>'categoryId';
    return pg_catalog.jsonb_build_object('resource','entries','items',output,'nextCursor',records->'nextCursor',
      'totals',records->'totals','untrusted',array['items[].merchant']);
  end if;
  if p->>'cursor' is not null then raise exception 'Aggregates do not use a cursor' using errcode='22023'; end if;
  with filtered as materialized (
    select e.value_on,e.grade,lemma_money.chat_name(e.merchant_text) as merchant,
      k.amount_minor,coalesce(x.splits,'[]') as splits
    from public.money_entries e
    join lateral (select j.amount_minor from public.money_postings j where j.user_id=e.user_id and j.entry_id=e.id
      and j.account_id is not null order by j.amount_minor,j.id limit 1) k on true
    left join public.money_classifications x on x.user_id=e.user_id and x.entry_id=e.id
    where e.user_id=p_owner and e.value_on between date_from and date_to and e.posted_at is not null
      and e.kind not in ('opening','transfer','invest_buy','invest_sell')
      and (local_state.grade is null or e.grade=local_state.grade)
      and (local_state.merchant is null or lower(lemma_money.chat_name(e.merchant_text))=local_state.merchant)
      and (contains_merchant is null or strpos(lower(lemma_money.chat_name(e.merchant_text)),contains_merchant)>0)
      and (min_minor is null or abs(k.amount_minor)>=min_minor)
      and (max_minor is null or abs(k.amount_minor)<=max_minor)
      and (categories is null or exists(select 1 from pg_catalog.jsonb_array_elements(x.splits) s(value)
        join public.money_categories c on c.user_id=p_owner and c.id::text=s.value->>'categoryId' and c.key=any(categories)))
      and (p_purpose<>'purchase' or e.kind in ('purchase','fee'))
  ), rows as (
    select f.value_on,f.grade,f.merchant,null::text key,f.amount_minor::numeric from filtered f where grouping<>'category'
    union all
    select f.value_on,f.grade,f.merchant,c.key,-(s.value->>'amountBaseMinor')::numeric
      from filtered f cross join lateral pg_catalog.jsonb_array_elements(f.splits) s(value)
      join public.money_categories c on c.user_id=p_owner and c.id::text=s.value->>'categoryId'
      where grouping='category' and (categories is null or c.key=any(categories))
  ), grouped as (
    select case grouping when 'category' then coalesce(key,'uncategorised')
      when 'counterparty' then coalesce(rows.merchant,'Other')
      else pg_catalog.date_trunc(grouping,value_on::timestamp)::date::text end as key,
      count(*) as count,coalesce(sum(-least(amount_minor,0)),0) debit,
      coalesce(sum(greatest(amount_minor,0)),0) credit,avg((rows.grade='confirmed')::integer) confirmed
    from rows group by 1 order by 1 desc limit row_limit
  )
  select pg_catalog.jsonb_build_object('resource','entries','range',pg_catalog.jsonb_build_object('from',date_from,'to',date_to),
    'groups',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key',key,'debitMinor',debit,
      'creditMinor',credit,'count',count,'confirmedShare',confirmed) order by key desc) from grouped),'[]'),
    'totals',(select pg_catalog.jsonb_build_object('count',count(*),'debitMinor',coalesce(sum(-least(amount_minor,0)),0),
      'creditMinor',coalesce(sum(greatest(amount_minor,0)),0)) from filtered),
    'untrusted',case when grouping='counterparty' then array['groups[].key'] else array[]::text[] end)
  into output;
  return output;
end;
$$;
revoke all on function lemma_money.mcp_entries(uuid,text,jsonb) from public, anon, authenticated, service_role;

create function public.money_mcp_call(p_token_hash text,p_oauth_owner uuid,p_oauth_client text,p_tool text,p_payload jsonb)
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
          'grade',s.value->'grade','asOf',s.value->'observedOn')) from
          pg_catalog.jsonb_array_elements(lemma_money.supplies(grant_row.user_id)) s(value)
          where s.value->>'archived'='false' and lemma_money.chat_name(s.value->>'label') is not null),'[]'),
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
    case when output ? 'error' then 'Request refused' else 'Returned '||replace(p_tool,'_',' ') end,
    row_total,greatest(0,(extract(epoch from pg_catalog.clock_timestamp()-started)*1000)::integer));
  update public.money_grants set last_used_at=pg_catalog.now() where id=grant_row.id;
  return coalesce(output,'{}')||'{"schemaVersion":1}'::jsonb;
end;
$$;
revoke all on function public.money_mcp_call(text,uuid,text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_mcp_call(text,uuid,text,text,jsonb) to service_role;
