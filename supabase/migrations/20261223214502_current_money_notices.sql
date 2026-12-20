-- Use the review queue eligibility before selecting the five overview notices.
create or replace function public.money_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  return lemma_money.overview(owner_id) || pg_catalog.jsonb_build_object(
    'categoryRules',lemma_money.category_rule_payload(owner_id,false),
    'entries',lemma_money.entries_page(owner_id,'{}',null,50) -> 'items',
    'categories',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'label',c.label_text,
      'essential',c.need='essential','key',c.key) order by c.label_text,c.id)
      from (select * from public.money_categories where user_id=owner_id and not archived order by label_text,id limit 100) c),'[]'::jsonb),
    'evidence',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'kind',
      case o.kind when 'statement_row' then 'statement' when 'card_row' then 'statement' when 'cas_txn' then 'cas' when 'cas_holding' then 'cas'
       when 'api_holding' then 'provider' when 'sms' then 'sms' when 'notification' then 'notification'
       when 'receipt' then 'receipt' when 'receipt_line' then 'receipt' else 'manual' end,
      'grade',o.grade,'asOf',o.observed_at,'label',coalesce(o.counterparty_text,o.kind),'accountId',o.account_id,'hash',o.raw_hash)
      order by o.observed_at desc,o.id desc)
      from (select * from public.money_observations where user_id=owner_id order by observed_at desc,id desc limit 50) o),'[]'::jsonb),
    'obligations',lemma_money.recent_rows(owner_id,'money_obligations','due_on,id'),
    'series',lemma_money.recent_rows(owner_id,'money_series','next_on,id'),
    'envelopes',lemma_money.envelopes(owner_id,lemma_money.owner_day(owner_id)),
    'policies',lemma_money.recent_rows(owner_id,'money_policies'),
    'reservations',lemma_money.recent_rows(owner_id,'money_reservations','due_on,id'),
    'wishlist',lemma_money.recent_rows(owner_id,'money_wishlist_items'),
    'supplies',lemma_money.supplies(owner_id),
    'shoppingList',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',l.id,'version',l.version,'supplyId',l.item_id,'title',i.label,'status',l.status,
      'quantity',l.quantity::text,'neededOn',l.needed_on) order by l.needed_on nulls last,l.created_at,l.id)
      from (select * from public.supply_list_items where user_id=owner_id order by needed_on nulls last,created_at,id limit 50) l
      join public.supply_items i on i.user_id=l.user_id and i.id=l.item_id),'[]'::jsonb),
    'holdings',lemma_money.holdings(owner_id),
    'investPlans',coalesce((select pg_catalog.jsonb_agg(lemma_money.plan_public(p) order by p.created_at desc,p.id desc)
      from (select * from public.invest_plans where user_id=owner_id order by created_at desc,id desc limit 50) p),'[]'::jsonb),
    'investTargets',(select pg_catalog.to_jsonb(t)-'user_id' from public.invest_targets t where t.user_id=owner_id),
    'goals',lemma_money.recent_rows(owner_id,'money_goals','priority desc,id'),
    'experiments',coalesce((select pg_catalog.jsonb_agg(lemma_money.money_experiment_json(e) order by e.created_at desc,e.id desc)
      from (select * from public.money_experiments where user_id=owner_id order by created_at desc,id desc limit 50) e),'[]'::jsonb),
    'decisions',coalesce((select pg_catalog.jsonb_agg(lemma_money.proof_json(d) order by d.created_at desc,d.id desc)
      from (select * from public.money_decisions where user_id=owner_id order by created_at desc,id desc limit 50) d),'[]'::jsonb),
    'proposals',lemma_money.recent_rows(owner_id,'money_proposals','created_at desc,id desc'),
    'connections',lemma_money.connections(owner_id),
    'payees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',p.id,'version',p.version,'label',p.label,'source',p.source) order by p.label,p.id)
      from (select * from public.money_payees where user_id=owner_id order by label,id limit 50) p),'[]'::jsonb),
    'imports',coalesce((select pg_catalog.jsonb_agg(lemma_money.import_json(owner_id,b,50) order by b.created_at desc,b.id desc)
      from (select * from public.money_import_batches where user_id=owner_id order by created_at desc,id desc limit 10) b),'[]'::jsonb),
    'notices',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r.id,'label',r.label,
      'detail',r.detail,'href',case when r.kind in ('reconcile_difference','parse_uncertain') then '/money/imports' else '/money/spend' end,'severity','warning') order by r.priority desc,r.id)
      from (select * from public.money_review_items where user_id=owner_id and
        (source_watermark is null or source_watermark=lemma_money.watermark(owner_id)) and
        (status='open' and (due_on is null or due_on<=lemma_money.owner_day(owner_id))
          or status='snoozed' and due_on<=lemma_money.owner_day(owner_id))
        order by priority desc,id limit 5) r),'[]'::jsonb));
end;
$$;
