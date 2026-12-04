-- Store readable request categories alongside the existing digests. Never copy
-- request text, identifiers, amounts, credentials or returned records into activity.
create function lemma_money.grant_activity_summary(p_tool text,p_payload jsonb,p_output jsonb) returns text
language sql immutable set search_path = '' as $$
  select (case when p_output ? 'error' or p_output->>'status' in ('rejected','conflict','needs_review') then 'Refused · ' else '' end) ||
    case p_tool
      when 'context' then 'Requested Money context' || coalesce((
        select ' · ' || pg_catalog.string_agg(facts.label,', ' order by facts.ordinal)
        from (values
          (1,'safeToSpend','safe-to-spend estimate'),(2,'reserve','reserve'),(3,'upcoming','bills'),
          (4,'envelopes','budgets'),(5,'policies','spending rules'),(6,'balances','account balances'),
          (7,'supplies','supplies'),(8,'holdings','investments'),(9,'goals','goals')
        ) facts(ordinal,fact_key,label) where (p_output->'facts') ? facts.fact_key
      ),'')
      when 'query' then 'Queried ' || case p_payload->>'resource'
        when 'entries' then 'posted entries' when 'obligations' then 'upcoming payments'
        when 'series' then 'recurring payments' when 'wishlist' then 'wishlist'
        when 'decisions' then 'saved decisions' when 'supplies' then 'supplies'
        when 'holdings' then 'investment holdings' when 'lots' then 'acquisition lots'
        when 'imports' then 'statement imports' else 'Money records' end
      when 'evaluate' then 'Compared options'
      when 'save_evaluation' then 'Saved a decision check'
      when 'decide' then case p_payload->>'action'
        when 'choose' then 'Selected a decision option' when 'outcome' then 'Recorded a decision outcome' else 'Changed a decision' end
      when 'record' then case p_payload#>>'{command,operation}'
        when 'create_manual' then 'Recorded spending' when 'observe' then 'Recorded a stock observation'
        when 'add_note' then 'Added a note to an entry' when 'add_tags' then 'Tagged an entry'
        when 'add' then 'Added a wishlist item' when 'answer_check' then 'Updated a wishlist item'
        when 'record_outcome' then 'Recorded a decision outcome' else 'Requested a Money change' end
      when 'propose' then case p_payload->>'kind'
        when 'categorise' then 'Proposed entry categories' when 'rule' then 'Proposed a spending rule'
        when 'envelope' then 'Proposed a budget' when 'series_confirm' then 'Proposed a recurring payment'
        when 'merge_counterparty' then 'Proposed merging merchant records' when 'goal' then 'Proposed an investment goal'
        when 'targets' then 'Proposed portfolio targets' when 'plan' then 'Proposed an investment plan'
        when 'supply_item' then 'Proposed a supply update' when 'reconcile_explain' then 'Proposed a balance correction'
        else 'Proposed a Money change for review' end
      else 'Checked connection status' end;
$$;
revoke all on function lemma_money.grant_activity_summary(text,jsonb,jsonb) from public, anon, authenticated, service_role;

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
    lemma_money.grant_activity_summary(p_tool,p_payload,output),
    row_total,greatest(0,(extract(epoch from pg_catalog.clock_timestamp()-started)*1000)::integer));
  update public.money_grants set last_used_at=pg_catalog.now() where id=grant_row.id;
  return coalesce(output,'{}')||'{"schemaVersion":1}'::jsonb;
end;
$$;
