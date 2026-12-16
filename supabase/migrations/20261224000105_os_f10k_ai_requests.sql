-- OS-F11 (Part K): the AI request sidecar, policy-based auto-approval, one decide(), undo and the
-- connector gateway for the scheduled AI task. Additive only: the kind CHECKs of proposals,
-- life_proposals and money_proposals are never altered. The new kinds (spending, clarify, tag, watch)
-- live in public.ai_requests; the Inbox view (migration 106) unions it with the existing sources.
create table public.ai_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  family text not null check (family in ('study','money','life')),
  kind text not null check (kind in ('spending','clarify','tag','watch')),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  reason text not null default '' check (char_length(reason) <= 600),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 65536),
  origin_item_ref text check (origin_item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  run_id uuid,
  confidence numeric check (confidence between 0 and 1),
  created_by_client text check (created_by_client in ('claude','chatgpt','other')),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by text check (decided_by in ('owner','ai_on_request') or decided_by ~ '^policy:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  decided_at timestamptz,
  answer jsonb check (jsonb_typeof(answer) = 'object'),
  expires_at timestamptz not null default statement_timestamp() + interval '30 days',
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,id),
  foreign key (user_id,run_id) references public.ai_runs(user_id,run_id) on delete set null (run_id),
  check ((kind = 'spending' and family = 'money') or (kind in ('tag','watch') and family = 'life') or kind = 'clarify'),
  check ((status = 'pending') = (decided_at is null)),
  check (decided_by is null or status <> 'pending')
);
create index ai_requests_owner_inbox on public.ai_requests(user_id,status,created_at desc,id);
create index ai_requests_origin on public.ai_requests(user_id,origin_item_ref) where origin_item_ref is not null;

-- What an applied request created, so that it can be undone for seven days. request_id is the
-- family-qualified Inbox id: ai:<id> for the sidecar, life:<id> for a life task request.
create table public.ai_request_effects (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null check (request_id ~ '^(ai|life):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  effect jsonb not null check (jsonb_typeof(effect) = 'object'),
  undo_until timestamptz,
  undone_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,request_id)
);

-- Idempotency of propose(): the same key and the same input return the same request.
create table public.ai_propose_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  request_id text not null,
  digest bytea not null check (octet_length(digest) = 32),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id,idempotency_key)
);

alter table public.ai_requests enable row level security;
revoke insert, update, delete, truncate on public.ai_requests from anon, authenticated;
grant select on public.ai_requests to authenticated;
create policy ai_requests_owner_read on public.ai_requests for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_request_effects enable row level security;
revoke insert, update, delete, truncate on public.ai_request_effects from anon, authenticated;
grant select on public.ai_request_effects to authenticated;
create policy ai_request_effects_owner_read on public.ai_request_effects for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));

alter table public.ai_propose_receipts enable row level security;
revoke insert, update, delete, truncate on public.ai_propose_receipts from anon, authenticated;
revoke select on public.ai_propose_receipts from anon, authenticated;

do $ai_requests$
begin
  if to_regprocedure('public.lemma_block_account_deletion_writes()') is not null then
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_requests
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_request_effects
      for each row execute function public.lemma_block_account_deletion_writes();
    create trigger lemma_account_delete_write_guard before insert or update or delete on public.ai_propose_receipts
      for each row execute function public.lemma_block_account_deletion_writes();
  end if;
end
$ai_requests$;

-- ---------------------------------------------------------------------------------------------
-- Write-time exclusions. These hold whatever a policy row says, for requests and for policies.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_never_auto(p_family text,p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_family in ('access','browser')
    or p_kind ~ '(^|[^a-z])(send|reply|email|message|forward|publish|pay|payment|payout|transfer|move_money|invest|trade|execute|delete|remove|erase|share|grant|access|browser|step|permission)([^a-z]|$)'
$$;
revoke all on function lemma_life.ai_never_auto(text,text) from public,anon,authenticated,service_role;

-- Match whole merchant names, ignoring case and runs of whitespace. Account UUIDs
-- come from the spending draft or from the ledger's own postings for categorisation.
create function lemma_life.ai_merchant_key(p_name text)
returns text language sql immutable strict set search_path = '' as $$
  select lower(btrim(regexp_replace(p_name,'[[:space:]]+',' ','g')))
$$;
revoke all on function lemma_life.ai_merchant_key(text) from public,anon,authenticated,service_role;

-- ai_lock_intake_run already holds the settings row lock until the decision commits.
create function lemma_life.ai_money_excluded(p_owner uuid,p_merchant text,p_accounts uuid[])
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.ai_processing_settings s where s.user_id=p_owner and (
      s.excluded_account_ids && p_accounts or
      lemma_life.ai_merchant_key(p_merchant) = any(s.excluded_merchants)
    )
  )
$$;
revoke all on function lemma_life.ai_money_excluded(uuid,text,uuid[]) from public,anon,authenticated,service_role;

-- Only these kinds can be undone, so only these can ever be applied without the owner.
create function lemma_life.ai_auto_capable(p_family text,p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select (p_family,p_kind) in (('life','tag'),('life','watch'),('life','task'),('money','spending'))
    and not lemma_life.ai_never_auto(p_family,p_kind)
$$;
revoke all on function lemma_life.ai_auto_capable(text,text) from public,anon,authenticated,service_role;

create function lemma_life.approval_policy_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Access and browser rows are already refused by the table's own CHECK (23514); this guard adds the kinds.
  if new.mode in ('auto','auto_and_tell') and new.family not in ('access','browser') and lemma_life.ai_never_auto(new.family,new.kind) then
    raise exception 'This kind is never applied automatically' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function lemma_life.approval_policy_guard() from public,anon,authenticated,service_role;
create trigger approval_policy_guard before insert or update on public.approval_policies
  for each row execute function lemma_life.approval_policy_guard();

-- ---------------------------------------------------------------------------------------------
-- Payload validation. Every key is closed; the connector never stores mail bodies.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_check_payload(p_kind text,p_payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  allowed text[];
  opt jsonb;
  ids text[] := '{}';
  field text;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload) > 20000 then
    raise exception 'Payload must be an object of at most 20 KB' using errcode = '22023';
  end if;
  allowed := case p_kind
    when 'task' then array['title','body','due_date']
    when 'tag' then array['name','description','color','ai_applies','watch']
    when 'watch' then array['title','criteria','tag_ids','status']
    when 'spending' then array['amount_minor','currency','value_on','merchant','account_id','method','evidence']
    when 'clarify' then array['question','options','allow_text'] end;
  if allowed is null then raise exception 'Unsupported request kind' using errcode = '22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_payload) k where k <> all(allowed)) then
    raise exception 'Unknown payload field' using errcode = '22023';
  end if;
  foreach field in array case p_kind when 'task' then array['title'] when 'tag' then array['name']
    when 'watch' then array['title','criteria'] when 'spending' then array['amount_minor','value_on','merchant']
    else array['question','options'] end loop
    if not p_payload ? field then raise exception 'Missing payload field %',field using errcode = '22023'; end if;
  end loop;
  if p_kind = 'task' then
    if jsonb_typeof(p_payload->'title') is distinct from 'string' or char_length(btrim(p_payload->>'title')) not between 1 and 240
      or (p_payload ? 'body' and (jsonb_typeof(p_payload->'body') is distinct from 'string' or char_length(p_payload->>'body') > 2000))
      or (p_payload ? 'due_date' and (jsonb_typeof(p_payload->'due_date') is distinct from 'string'
        or p_payload->>'due_date' !~ '^\d{4}-\d{2}-\d{2}$' or (p_payload->>'due_date')::date is null)) then
      raise exception 'Invalid task' using errcode = '22023';
    end if;
  elsif p_kind = 'tag' then
    if jsonb_typeof(p_payload->'name') is distinct from 'string' or char_length(btrim(p_payload->>'name')) not between 1 and 80
      or (p_payload ? 'description' and (jsonb_typeof(p_payload->'description') is distinct from 'string' or char_length(p_payload->>'description') > 1000))
      or (p_payload ? 'color' and (jsonb_typeof(p_payload->'color') is distinct from 'string' or char_length(btrim(p_payload->>'color')) not between 1 and 32))
      or (p_payload ? 'ai_applies' and jsonb_typeof(p_payload->'ai_applies') is distinct from 'boolean')
      or (p_payload ? 'watch' and jsonb_typeof(p_payload->'watch') is distinct from 'boolean') then
      raise exception 'Invalid tag' using errcode = '22023';
    end if;
  elsif p_kind = 'watch' then
    if jsonb_typeof(p_payload->'title') is distinct from 'string' or char_length(btrim(p_payload->>'title')) not between 1 and 200
      or jsonb_typeof(p_payload->'criteria') is distinct from 'string' or char_length(btrim(p_payload->>'criteria')) not between 1 and 2000
      or (p_payload ? 'status' and (jsonb_typeof(p_payload->'status') is distinct from 'string' or char_length(p_payload->>'status') > 200))
      or (p_payload ? 'tag_ids' and (jsonb_typeof(p_payload->'tag_ids') is distinct from 'array' or jsonb_array_length(p_payload->'tag_ids') > 50
        or exists(select 1 from jsonb_array_elements(p_payload->'tag_ids') t
          where jsonb_typeof(t) is distinct from 'string' or (t #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))) then
      raise exception 'Invalid watch' using errcode = '22023';
    end if;
  elsif p_kind = 'spending' then
    if jsonb_typeof(p_payload->'amount_minor') is distinct from 'number' or (p_payload->>'amount_minor') !~ '^[1-9][0-9]{0,11}$'
      or jsonb_typeof(p_payload->'value_on') is distinct from 'string' or p_payload->>'value_on' !~ '^\d{4}-\d{2}-\d{2}$'
      or (p_payload->>'value_on')::date is null
      or jsonb_typeof(p_payload->'merchant') is distinct from 'string' or char_length(btrim(p_payload->>'merchant')) not between 1 and 120
      or (p_payload ? 'currency' and p_payload->>'currency' is distinct from 'INR')
      or (p_payload ? 'method' and coalesce(p_payload->>'method','') <> all(array['upi','card','netbanking','cash','nach','cheque','wallet','imps','neft','rtgs','other']))
      or (p_payload ? 'account_id' and (jsonb_typeof(p_payload->'account_id') is distinct from 'string'
        or p_payload->>'account_id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
      or (p_payload ? 'evidence' and (jsonb_typeof(p_payload->'evidence') is distinct from 'object'
        or (p_payload->'evidence') - array['kind','fields'] <> '{}'::jsonb
        or coalesce(p_payload#>>'{evidence,kind}','') <> all(array['receipt','bank_message'])
        or jsonb_typeof(p_payload#>'{evidence,fields}') is distinct from 'array'
        or exists(select 1 from jsonb_array_elements(p_payload#>'{evidence,fields}') f
          where not (f in ('"amount"'::jsonb,'"date"'::jsonb,'"merchant"'::jsonb))))) then
      raise exception 'Invalid spending' using errcode = '22023';
    end if;
  else
    if jsonb_typeof(p_payload->'question') is distinct from 'string' or char_length(btrim(p_payload->>'question')) not between 1 and 200
      or jsonb_typeof(p_payload->'options') is distinct from 'array' or jsonb_array_length(p_payload->'options') not between 2 and 5
      or (p_payload ? 'allow_text' and jsonb_typeof(p_payload->'allow_text') is distinct from 'boolean') then
      raise exception 'Invalid question' using errcode = '22023';
    end if;
    for opt in select value from jsonb_array_elements(p_payload->'options') loop
      if jsonb_typeof(opt) is distinct from 'object' or opt - array['id','label'] <> '{}'::jsonb
        or jsonb_typeof(opt->'id') is distinct from 'string' or char_length(opt->>'id') not between 1 and 64
        or jsonb_typeof(opt->'label') is distinct from 'string' or char_length(btrim(opt->>'label')) not between 1 and 40
        or (opt->>'id') = any(ids) then
        raise exception 'Invalid question option' using errcode = '22023';
      end if;
      ids := ids || (opt->>'id');
    end loop;
  end if;
  return p_payload;
end
$$;
revoke all on function lemma_life.ai_check_payload(text,jsonb) from public,anon,authenticated,service_role;

create function lemma_life.ai_request_title(p_kind text,p_payload jsonb)
returns text language sql immutable set search_path = '' as $$
  select left(btrim(case p_kind
    when 'task' then p_payload->>'title'
    when 'tag' then 'New tag: ' || (p_payload->>'name')
    when 'watch' then 'Watch: ' || (p_payload->>'title')
    when 'spending' then (p_payload->>'merchant') || ' · ₹' || to_char(((p_payload->>'amount_minor')::numeric)/100,'FM999999990.00')
    else p_payload->>'question' end),240)
$$;
revoke all on function lemma_life.ai_request_title(text,jsonb) from public,anon,authenticated,service_role;

create function lemma_life.ai_origin_exists(p_owner uuid,p_ref text)
returns boolean language sql stable set search_path = '' as $$
  select case split_part(p_ref,':',1)
    when 'mail' then exists(select 1 from public.life_mail_messages m where m.user_id = p_owner and m.id::text = split_part(p_ref,':',2))
    when 'capture' then exists(select 1 from public.quick_captures c where c.user_id = p_owner and c.id::text = split_part(p_ref,':',2))
    when 'activity' then exists(select 1 from public.life_activity_items a where a.user_id = p_owner and a.id::text = split_part(p_ref,':',2))
    else false end
$$;
revoke all on function lemma_life.ai_origin_exists(uuid,text) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- Policies: the most specific unexpired policy (tag, then origin) decides.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_matching_policy(p_owner uuid,p_family text,p_kind text,p_origin_ref text)
returns public.approval_policies language sql stable set search_path = '' as $$
  select p.* from public.approval_policies p
  where p.user_id = p_owner and p.family = p_family and p.kind = p_kind
    and (p.expires_at is null or p.expires_at > clock_timestamp())
    and (p.origin = '*' or p.origin = split_part(coalesce(p_origin_ref,''),':',1))
    and (p.tag_id is null or exists(select 1 from public.ai_item_tags t
      where (t.user_id,t.item_ref,t.tag_id) = (p_owner,p_origin_ref,p.tag_id) and not t.removed))
  order by (p.tag_id is not null) desc,(p.origin <> '*') desc,p.created_at desc,p.id
  limit 1
$$;
revoke all on function lemma_life.ai_matching_policy(uuid,text,text,text) from public,anon,authenticated,service_role;

-- The policy that may apply a request now, or null: confidence at least 0.9, an undoable kind,
-- no exclusion, an auto policy inside its daily cap and, for spending, one receipt or bank
-- message which gives the amount, the date and the merchant.
create function lemma_life.ai_policy_for(p_owner uuid,p_family text,p_kind text,p_origin_ref text,
  p_confidence numeric,p_payload jsonb)
returns uuid language plpgsql stable set search_path = '' as $$
declare
  policy public.approval_policies;
  used integer;
  day_start timestamptz := date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC';
begin
  if p_confidence is null or p_confidence < 0.9 or lemma_life.ai_never_auto(p_family,p_kind)
    or not lemma_life.ai_auto_capable(p_family,p_kind) then return null; end if;
  if p_kind = 'spending' and (p_origin_ref is null
    or coalesce(p_payload#>>'{evidence,kind}','') <> all(array['receipt','bank_message'])
    or not coalesce(p_payload#>'{evidence,fields}' @> '["amount","date","merchant"]'::jsonb,false)
    or not p_payload ? 'account_id') then
    return null;
  end if;
  policy := lemma_life.ai_matching_policy(p_owner,p_family,p_kind,p_origin_ref);
  if policy.id is null or policy.mode not in ('auto','auto_and_tell') then return null; end if;
  if policy.daily_cap is not null then
    select (select count(*) from public.ai_requests r where r.user_id = p_owner and r.decided_by = 'policy:' || policy.id
        and r.decided_at >= day_start)
      + (select count(*) from public.life_proposals l where l.user_id = p_owner and l.decided_by = 'policy:' || policy.id
        and l.decided_at >= day_start)
      into used;
    if used >= policy.daily_cap then return null; end if;
  end if;
  return policy.id;
end
$$;
revoke all on function lemma_life.ai_policy_for(uuid,text,text,text,numeric,jsonb) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- Applying a request. Every effect is bookkeeping or a record the owner can undo.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_apply(p_owner uuid,p_kind text,p_payload jsonb,p_origin_ref text,p_client text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
  tag_list uuid[];
  created_tag jsonb;
begin
  if p_kind = 'tag' then
    insert into public.ai_tags(user_id,id,name,description,color,ai_applies,watch,created_by)
      values (p_owner,new_id,btrim(p_payload->>'name'),coalesce(p_payload->>'description',''),coalesce(p_payload->>'color','grey'),
        coalesce((p_payload->>'ai_applies')::boolean,true),coalesce((p_payload->>'watch')::boolean,false),'ai_suggested_and_approved')
      returning to_jsonb(ai_tags) - 'created_at' into created_tag;
    return jsonb_build_object('created','tag','id',new_id,'tag',created_tag);
  elsif p_kind = 'watch' then
    select coalesce(array_agg(t.value::uuid),'{}') into tag_list from jsonb_array_elements_text(coalesce(p_payload->'tag_ids','[]')) t;
    if (select count(*) from (select g.id from public.ai_tags g
      where g.user_id = p_owner and g.id = any(tag_list) order by g.id for key share) locked_tags) <> cardinality(tag_list) then
      raise exception 'A watch can use only your tags' using errcode = '22023';
    end if;
    insert into public.ai_watches(user_id,id,title,criteria,tag_ids,status,linked_item_refs)
      values (p_owner,new_id,btrim(p_payload->>'title'),btrim(p_payload->>'criteria'),tag_list,coalesce(p_payload->>'status',''),
        case when p_origin_ref is null then '{}' else array[p_origin_ref] end);
    return jsonb_build_object('created','watch','id',new_id);
  elsif p_kind = 'task' then
    insert into public.tasks(id,user_id,title,body,due_kind,due_date)
      values (new_id,p_owner,btrim(p_payload->>'title'),coalesce(p_payload->>'body',''),
        case when p_payload ? 'due_date' then 'date' else 'none' end,(p_payload->>'due_date')::date);
    return jsonb_build_object('created','task','id',new_id);
  elsif p_kind = 'spending' then
    if not p_payload ? 'account_id' then raise exception 'Choose the account for this spending' using errcode = '22023'; end if;
    -- Bookkeeping only: the ledger records an expense that already happened. Nothing is paid or moved.
    perform lemma_money.create_entry(p_owner,new_id,jsonb_strip_nulls(jsonb_build_object(
      'accountId',p_payload->>'account_id','valueOn',p_payload->>'value_on','amountMinor',-((p_payload->>'amount_minor')::bigint),
      'currency','INR','merchantText',btrim(p_payload->>'merchant'),'method',p_payload->>'method',
      'noteText',case when p_origin_ref is null then 'Recorded by the AI' else 'Recorded by the AI from ' || split_part(p_origin_ref,':',1) end)),
      'app',p_client,'reported');
    return jsonb_build_object('created','money_entry','id',new_id);
  end if;
  raise exception 'This kind has nothing to apply' using errcode = '22023';
end
$$;
revoke all on function lemma_life.ai_apply(uuid,text,jsonb,text,text) from public,anon,authenticated,service_role;

create function lemma_life.ai_undo_effect(p_owner uuid,p_effect jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  tag public.ai_tags;
begin
  case p_effect->>'created'
    when 'tag' then
      -- Lock before checking dependencies. The FKs take key-share locks for
      -- assignments and policies. Both array-based watch writers do likewise.
      select * into tag from public.ai_tags t
        where (t.user_id,t.id) = (p_owner,(p_effect->>'id')::uuid)
          and t.rule_kind is null and t.created_by='ai_suggested_and_approved' for update;
      if not found or (to_jsonb(tag) - 'created_at') is distinct from p_effect->'tag'
        or exists(select 1 from public.ai_watches w where w.user_id=p_owner and tag.id=any(w.tag_ids))
        or exists(select 1 from public.ai_item_tags i where (i.user_id,i.tag_id)=(p_owner,tag.id))
        or exists(select 1 from public.approval_policies p where (p.user_id,p.tag_id)=(p_owner,tag.id)) then
        raise exception 'The tag has changed or is in use' using errcode='22023';
      end if;
      delete from public.ai_tags t where (t.user_id,t.id) = (p_owner,tag.id);
    when 'watch' then update public.ai_watches set active = false where (user_id,id) = (p_owner,(p_effect->>'id')::uuid);
    when 'task' then update public.tasks set status = 'cancelled',version = version + 1,updated_at = now()
      where (user_id,id) = (p_owner,(p_effect->>'id')::uuid) and status in ('backlog','in_progress');
    when 'money_entry' then
      perform lemma_money.reverse_entry(p_owner,(p_effect->>'id')::uuid,'The AI-recorded spending was undone','app',null);
    else null;
  end case;
end
$$;
revoke all on function lemma_life.ai_undo_effect(uuid,jsonb) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- The one decision core for AI-made requests (sidecar and life task rows). Callers set provenance.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_decide_own(p_owner uuid,p_request_id text,p_decision text,p_edits jsonb,p_decided_by text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  prefix text := split_part(p_request_id,':',1);
  rid uuid := split_part(p_request_id,':',2)::uuid;
  req public.ai_requests;
  task public.life_proposals;
  v_kind text;
  v_family text;
  v_payload jsonb;
  v_origin text;
  v_run uuid;
  v_client text;
  v_status text;
  effective jsonb;
  effect jsonb;
  allowed text[];
  choice jsonb;
  undo_at timestamptz := case when p_decided_by = 'owner' then null else clock_timestamp() + interval '7 days' end;
begin
  if p_decision not in ('approve','reject') or (p_edits is not null and jsonb_typeof(p_edits) is distinct from 'object') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  if prefix = 'ai' then
    select * into req from public.ai_requests where (user_id,id) = (p_owner,rid) for update;
    if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
    v_kind := req.kind; v_family := req.family; v_payload := req.payload; v_origin := req.origin_item_ref;
    v_run := req.run_id; v_client := req.created_by_client; v_status := req.status;
    if v_status = 'pending' and req.expires_at <= clock_timestamp() then raise exception 'Request has expired' using errcode = '22023'; end if;
  elsif prefix = 'life' then
    select * into task from public.life_proposals where (user_id,id,kind) = (p_owner,rid,'task') for update;
    if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
    v_kind := 'task'; v_family := 'life'; v_payload := task.payload - 'reason'; v_origin := task.origin_item_ref;
    v_run := task.run_id; v_status := task.status;
  else
    raise exception 'Not an AI request' using errcode = '22023';
  end if;
  if v_status <> 'pending' then raise exception 'Request is already decided' using errcode = '22023'; end if;
  if v_client is null and v_run is not null then
    select r.client into v_client from public.ai_runs r where (r.user_id,r.run_id) = (p_owner,v_run);
  end if;
  if p_decision = 'approve' then
    if lemma_life.ai_never_auto(v_family,v_kind)
      or (p_decided_by <> 'owner' and (not lemma_life.ai_auto_capable(v_family,v_kind) or v_kind = 'clarify')) then
      raise exception 'This request needs the owner' using errcode = '42501';
    end if;
    if v_kind = 'clarify' then
      if p_edits is null or (p_edits - array['choice_id','text']) <> '{}'::jsonb or (p_edits ? 'choice_id') = (p_edits ? 'text') then
        raise exception 'Answer with a choice or text' using errcode = '22023';
      end if;
      if p_edits ? 'choice_id' then
        select o.value into choice from jsonb_array_elements(v_payload->'options') o where o.value->>'id' = p_edits->>'choice_id';
        if choice is null then raise exception 'Unknown choice' using errcode = '22023'; end if;
        effect := jsonb_build_object('choice_id',choice->>'id','label',choice->>'label');
      else
        if coalesce((v_payload->>'allow_text')::boolean,false) is not true or jsonb_typeof(p_edits->'text') is distinct from 'string'
          or char_length(btrim(p_edits->>'text')) not between 1 and 500 then
          raise exception 'This question takes a choice' using errcode = '22023';
        end if;
        effect := jsonb_build_object('text',btrim(p_edits->>'text'));
      end if;
      update public.ai_requests set status = 'approved',decided_by = p_decided_by,decided_at = clock_timestamp(),answer = effect
        where (user_id,id) = (p_owner,rid);
      return jsonb_build_object('request_id',p_request_id,'status','approved','decided_by',p_decided_by,'answer',effect);
    end if;
    allowed := case v_kind when 'task' then array['title','body','due_date'] when 'tag' then array['name','description','color','ai_applies','watch']
      when 'watch' then array['title','criteria','status','tag_ids'] else array['account_id','value_on','merchant','amount_minor','method'] end;
    if p_edits is not null and exists(select 1 from jsonb_object_keys(p_edits) k where k <> all(allowed)) then
      raise exception 'These fields cannot be edited' using errcode = '22023';
    end if;
    effective := lemma_life.ai_check_payload(v_kind,v_payload || coalesce(p_edits,'{}'::jsonb));
    -- Policy approval and chat approval both pass here. Re-read the owner's
    -- choices even for an earlier pending request. Manual review stays available.
    if v_kind='spending' and p_decided_by is distinct from 'owner' and
       lemma_life.ai_money_excluded(p_owner,effective->>'merchant',array[(effective->>'account_id')::uuid]) then
      raise exception 'This spending needs owner review' using errcode='42501';
    end if;
    effect := lemma_life.ai_apply(p_owner,v_kind,effective,v_origin,coalesce(v_client,'other'));
    insert into public.ai_request_effects(user_id,request_id,effect,undo_until) values (p_owner,p_request_id,effect,undo_at)
      on conflict (user_id,request_id) do nothing;
  end if;
  if prefix = 'ai' then
    update public.ai_requests set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
      decided_by = p_decided_by,decided_at = clock_timestamp() where (user_id,id) = (p_owner,rid);
  else
    update public.life_proposals set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
      decided_by = p_decided_by,decided_at = clock_timestamp() where (user_id,id) = (p_owner,rid);
  end if;
  return jsonb_build_object('request_id',p_request_id,'status',case p_decision when 'approve' then 'approved' else 'rejected' end,
    'decided_by',p_decided_by,'undo_until',undo_at);
end
$$;
revoke all on function lemma_life.ai_decide_own(uuid,text,text,jsonb,text) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- propose(): the one write path for requests from the scheduled AI task.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_propose_core(p_owner uuid,p_run_id uuid,p_kind text,p_family text,p_payload jsonb,
  p_origin_ref text,p_reason text,p_confidence numeric,p_key text,p_oauth_client uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  r public.ai_runs;
  v_family text := case p_kind when 'spending' then 'money' when 'clarify' then coalesce(p_family,'life') else 'life' end;
  v_digest bytea;
  receipt public.ai_propose_receipts;
  new_id uuid := gen_random_uuid();
  v_request text;
  policy uuid;
  decided jsonb;
  v_status text := 'pending';
begin
  if p_kind is null or p_key is null or char_length(p_key) not between 1 and 128 or char_length(coalesce(p_reason,'')) > 600
    or (p_confidence is not null and p_confidence not between 0 and 1) or v_family not in ('study','money','life')
    or (p_origin_ref is not null and p_origin_ref !~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if lemma_life.ai_never_auto(v_family,p_kind) then
    raise exception 'The AI cannot request this: sending, paying, moving money, deleting, sharing or access' using errcode = '42501';
  end if;
  r := lemma_life.ai_lock_intake_run(p_owner,p_run_id,p_oauth_client);
  perform lemma_life.ai_check_payload(p_kind,p_payload);
  v_digest := sha256(convert_to(jsonb_build_object('kind',p_kind,'family',v_family,'payload',p_payload,'origin',p_origin_ref,
    'reason',p_reason,'confidence',p_confidence,'run',p_run_id)::text,'UTF8'));
  select * into receipt from public.ai_propose_receipts where (user_id,idempotency_key) = (p_owner,p_key);
  if found then
    if receipt.digest is distinct from v_digest then raise exception 'Idempotency key already used with different input' using errcode = '22023'; end if;
    return jsonb_build_object('request_id',receipt.request_id,'status',
      coalesce((select q.status from public.ai_requests q where receipt.request_id = 'ai:' || q.id and q.user_id = p_owner),
        (select l.status from public.life_proposals l where receipt.request_id = 'life:' || l.id and l.user_id = p_owner),'pending'),
      'replayed',true);
  end if;
  if p_origin_ref is not null and not lemma_life.ai_origin_exists(p_owner,p_origin_ref) then
    raise exception 'Unknown origin item' using errcode = '22023';
  end if;
  perform set_config('lemma.source',r.client,true);
  perform set_config('lemma.tool','propose',true);
  perform set_config('lemma.summary','Propose an AI request',true);
  if p_kind = 'task' then
    insert into public.life_proposals(user_id,id,kind,title,payload,origin_item_ref,run_id,confidence)
      values (p_owner,new_id,'task',lemma_life.ai_request_title(p_kind,p_payload),p_payload || jsonb_build_object('reason',coalesce(p_reason,'')),
        p_origin_ref,p_run_id,p_confidence);
    v_request := 'life:' || new_id;
  else
    insert into public.ai_requests(user_id,id,family,kind,title,reason,payload,origin_item_ref,run_id,confidence,created_by_client)
      values (p_owner,new_id,v_family,p_kind,lemma_life.ai_request_title(p_kind,p_payload),coalesce(p_reason,''),p_payload,
        p_origin_ref,p_run_id,p_confidence,r.client);
    v_request := 'ai:' || new_id;
  end if;
  insert into public.ai_propose_receipts(user_id,idempotency_key,request_id,digest) values (p_owner,p_key,v_request,v_digest);
  if split_part(p_origin_ref,':',1) = 'capture' then
    update public.quick_captures set proposal_ids = proposal_ids || new_id
      where (user_id,id) = (p_owner,split_part(p_origin_ref,':',2)::uuid) and not new_id = any(proposal_ids) and cardinality(proposal_ids) < 100;
  end if;
  policy := lemma_life.ai_policy_for(p_owner,v_family,p_kind,p_origin_ref,p_confidence,p_payload);
  if policy is not null then
    begin
      decided := lemma_life.ai_decide_own(p_owner,v_request,'approve',null,'policy:' || policy);
      v_status := 'approved';
    exception when others then
      -- A rule that cannot apply (for example a duplicate tag name) leaves the request for the owner.
      v_status := 'pending';
    end;
  end if;
  return jsonb_build_object('request_id',v_request,'status',v_status) ||
    case when v_status = 'approved' then jsonb_build_object('decided_by','policy:' || policy,'undo_until',decided->'undo_until') else '{}'::jsonb end;
end
$$;
revoke all on function lemma_life.ai_propose_core(uuid,uuid,text,text,jsonb,text,text,numeric,text,uuid) from public,anon,authenticated,service_role;

create function public.ai_propose(p_owner uuid,p_run_id uuid,p_kind text,p_payload jsonb,p_origin_item_ref text,
  p_reason text,p_confidence numeric,p_idempotency_key text,p_oauth_client uuid default null,p_family text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','propose',true);
    perform set_config('lemma.summary','Propose an AI request',true);
    raise exception 'Trusted dispatcher required' using errcode = '42501';
  end if;
  return lemma_life.ai_propose_core(p_owner,p_run_id,p_kind,p_family,p_payload,p_origin_item_ref,p_reason,p_confidence,
    p_idempotency_key,p_oauth_client);
end
$$;
revoke all on function public.ai_propose(uuid,uuid,text,jsonb,text,text,numeric,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.ai_propose(uuid,uuid,text,jsonb,text,text,numeric,text,uuid,text) to service_role;

-- tags.suggest: a new tag is only ever a request of kind tag.
create function public.ai_tags_suggest(p_owner uuid,p_run_id uuid,p_name text,p_description text,p_color text,
  p_reason text,p_confidence numeric,p_idempotency_key text,p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','tags.suggest',true);
    perform set_config('lemma.summary','Suggest an AI tag',true);
    raise exception 'Trusted dispatcher required' using errcode = '42501';
  end if;
  return lemma_life.ai_propose_core(p_owner,p_run_id,'tag',null,
    jsonb_strip_nulls(jsonb_build_object('name',p_name,'description',p_description,'color',p_color)),
    null,p_reason,p_confidence,p_idempotency_key,p_oauth_client);
end
$$;
revoke all on function public.ai_tags_suggest(uuid,uuid,text,text,text,text,numeric,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_tags_suggest(uuid,uuid,text,text,text,text,numeric,text,uuid) to service_role;

-- "Just do it" in chat: the AI approves its own pending request, recorded as ai_on_request, inside the same exclusions.
create function public.ai_decide_on_request(p_owner uuid,p_run_id uuid,p_request_id text,p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_runs;
  until_at timestamptz;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','decide',true);
    perform set_config('lemma.summary','Approve an AI request on request',true);
    raise exception 'Trusted dispatcher required' using errcode = '42501';
  end if;
  if p_request_id is null or p_request_id !~ '^(ai|life|money):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'Invalid request id' using errcode = '22023';
  end if;
  r := lemma_life.ai_lock_intake_run(p_owner,p_run_id,p_oauth_client);
  perform set_config('lemma.source',r.client,true);
  perform set_config('lemma.tool','decide',true);
  perform set_config('lemma.summary','Approve an AI request on request',true);
  -- The category helper locks this run's own proposal and rechecks its separate Money grant.
  if split_part(p_request_id,':',1)='money' then
    until_at := lemma_life.ai_apply_category(r,split_part(p_request_id,':',2)::uuid,'ai_on_request');
    return jsonb_build_object('request_id',p_request_id,'status','approved','decided_by','ai_on_request','undo_until',until_at);
  end if;
  -- Only a request this run made. The owner's other requests stay the owner's.
  if not exists(select 1 from public.ai_requests q where p_request_id = 'ai:' || q.id and (q.user_id,q.run_id) = (p_owner,p_run_id))
    and not exists(select 1 from public.life_proposals l where p_request_id = 'life:' || l.id and (l.user_id,l.run_id) = (p_owner,p_run_id)) then
    raise exception 'Not a request of this run' using errcode = '42501';
  end if;
  return lemma_life.ai_decide_own(p_owner,p_request_id,'approve',null,'ai_on_request');
end
$$;
revoke all on function public.ai_decide_on_request(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_decide_on_request(uuid,uuid,text,uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- decide(): the owner's one decision, routed by the family in the request id. Each target keeps its
-- own checks. Access and browser requests are never decided here: they keep their fingerprint and
-- device rules.
-- ---------------------------------------------------------------------------------------------
create function public.approval_decide(p_request_id text,p_decision text,p_edits jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  prefix text := split_part(coalesce(p_request_id,''),':',1);
  rid uuid;
  money public.money_proposals;
  life public.life_proposals;
  result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','approval_decide',true);
    perform set_config('lemma.summary','Decide an Inbox request',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  if p_request_id is null or p_decision is null or p_decision not in ('approve','reject')
    or p_request_id !~ '^(study|money|life|ai|access|browser):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  if prefix in ('access','browser') then
    raise exception 'Access and browser requests are decided on their own screens' using errcode = '42501';
  end if;
  rid := split_part(p_request_id,':',2)::uuid;
  if prefix = 'ai' then
    return lemma_life.ai_decide_own(u,p_request_id,p_decision,p_edits,'owner');
  elsif prefix = 'life' then
    select * into life from public.life_proposals where (user_id,id) = (u,rid);
    if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
    if life.kind = 'task' then return lemma_life.ai_decide_own(u,p_request_id,p_decision,p_edits,'owner'); end if;
    if life.kind in ('collection','capture') then
      if p_edits is not null or life.status<>'pending' then
        raise exception 'Expected an unedited pending Life request' using errcode='22023';
      end if;
      if life.kind='capture' then
        if p_decision<>'reject' then raise exception 'A capture can only be discarded' using errcode='22023'; end if;
        if not public.life_discard_capture(rid) then raise exception 'Capture unavailable' using errcode='P0002'; end if;
      else
        -- Save validates the full collection schema and writes the rows atomically.
        select * into life from public.life_proposals where (user_id,id,kind,status)=(u,rid,'collection','pending') for update;
        if not found then raise exception 'Collection already decided' using errcode='22023'; end if;
        if p_decision='approve' then
          perform public.life_save_collection(rid);
          update public.life_proposals set decided_by='owner' where (user_id,id)=(u,rid);
        else
          update public.life_proposals set status='rejected',decided_at=clock_timestamp(),decided_by='owner'
            where (user_id,id)=(u,rid);
        end if;
      end if;
      return jsonb_build_object('request_id',p_request_id,'status',case p_decision when 'approve' then 'approved' else 'rejected' end,
        'decided_by','owner');
    end if;
    if life.kind = 'memory' then
      perform public.life_decide_memory_proposal(rid,p_decision = 'approve',p_edits->>'title',p_edits->>'body');
      update public.life_proposals set decided_by = 'owner' where (user_id,id) = (u,rid) and decided_by is null;
      return jsonb_build_object('request_id',p_request_id,'status',case p_decision when 'approve' then 'approved' else 'rejected' end,'decided_by','owner');
    end if;
    raise exception 'Decide this kind of request in Life' using errcode = '22023';
  elsif prefix = 'study' then
    if not exists(select 1 from public.proposals where (user_id,id) = (u,rid)) then
      raise exception 'Request not found' using errcode = 'P0002';
    end if;
    if p_decision = 'approve' then result := public.approve_proposal(rid,p_edits); else perform public.reject_proposal(rid); end if;
    update public.proposals set decided_by = 'owner' where (user_id,id) = (u,rid) and decided_by is null;
    return jsonb_build_object('request_id',p_request_id,'status',case p_decision when 'approve' then 'approved' else 'rejected' end,
      'decided_by','owner','result',result);
  else
    select * into money from public.money_proposals where (user_id,id) = (u,rid);
    if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
    result := lemma_money.command(u,jsonb_build_object('operationId',gen_random_uuid(),'schemaVersion',1,
      'resource','money_proposals','operation',case p_decision when 'approve' then 'approve' else 'reject' end,
      'target',jsonb_build_object('id',rid),'expectedVersion',money.version,
      'patch',coalesce(p_edits,'{}'::jsonb)),'app',null);
    if result->>'status' is distinct from 'applied' then
      raise exception 'Money decision was not applied' using errcode='22023';
    end if;
    update public.money_proposals set decided_by = 'owner' where (user_id,id) = (u,rid) and decided_by is null;
    return jsonb_build_object('request_id',p_request_id,'status',case p_decision when 'approve' then 'approved' else 'rejected' end,
      'decided_by','owner');
  end if;
end
$$;
revoke all on function public.approval_decide(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.approval_decide(text,text,jsonb) to authenticated;

-- Undo within seven days of an AI or rule decision.
create function public.approval_undo(p_request_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  fx public.ai_request_effects;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','approval_undo',true);
    perform set_config('lemma.summary','Undo an AI-applied request',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  select * into fx from public.ai_request_effects e where (e.user_id,e.request_id) = (u,p_request_id) for update;
  if not found or fx.undo_until is null then raise exception 'Nothing to undo' using errcode = 'P0002'; end if;
  if fx.undone_at is not null then raise exception 'Already undone' using errcode = '22023'; end if;
  if fx.undo_until <= clock_timestamp() then raise exception 'The undo window has passed' using errcode = '22023'; end if;
  perform lemma_life.ai_undo_effect(u,fx.effect);
  update public.ai_request_effects e set undone_at = clock_timestamp() where (e.user_id,e.request_id) = (u,p_request_id);
  return jsonb_build_object('request_id',p_request_id,'undone',true);
end
$$;
revoke all on function public.approval_undo(text) from public,anon,authenticated,service_role;
grant execute on function public.approval_undo(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- First-party writers for Settings › AI (Part L). Policy writes pass the write-time exclusions.
-- ---------------------------------------------------------------------------------------------
create function public.ai_set_money_exclusions(p_merchants text[],p_account_ids uuid[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  merchants text[];
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','ai_set_money_exclusions',true);
    perform set_config('lemma.summary','Change Money approval exclusions',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode='42501';
  end if;
  if p_merchants is null or p_account_ids is null or cardinality(p_merchants)>100
    or cardinality(p_account_ids)>100 or array_ndims(p_merchants)>1 or array_ndims(p_account_ids)>1
    or exists(select 1 from unnest(p_merchants) m
       where m is null or char_length(m)>120 or lemma_life.ai_merchant_key(m)='') then
    raise exception 'Invalid Money approval exclusions' using errcode='22023';
  end if;
  if exists(select 1 from unnest(p_account_ids) i
    where not exists(select 1 from public.money_accounts a where a.user_id=u and a.id=i)) then
    raise exception 'Money account unavailable' using errcode='22023';
  end if;
  merchants := array(select distinct lemma_life.ai_merchant_key(m) from unnest(p_merchants) m order by 1);
  insert into public.ai_processing_settings(user_id,excluded_merchants,excluded_account_ids)
    values(u,merchants,array(select distinct i from unnest(p_account_ids) i order by i))
    on conflict(user_id) do update set excluded_merchants=excluded.excluded_merchants,
      excluded_account_ids=excluded.excluded_account_ids,updated_at=statement_timestamp();
  return true;
end
$$;
revoke all on function public.ai_set_money_exclusions(text[],uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.ai_set_money_exclusions(text[],uuid[]) to authenticated;

create function public.ai_set_policy(p_family text,p_kind text,p_origin text,p_mode text,p_daily_cap integer default null,
  p_expires_at timestamptz default null,p_tag_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  policy_id uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','ai_set_policy',true);
    perform set_config('lemma.summary','Change an approval rule',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  insert into public.approval_policies(user_id,family,kind,origin,tag_id,mode,daily_cap,expires_at,created_from)
    values (u,p_family,p_kind,coalesce(p_origin,'*'),p_tag_id,p_mode,p_daily_cap,p_expires_at,'settings')
    on conflict (user_id,family,kind,origin,tag_id) do update set mode = excluded.mode,daily_cap = excluded.daily_cap,
      expires_at = excluded.expires_at
    returning id into policy_id;
  return policy_id;
end
$$;
revoke all on function public.ai_set_policy(text,text,text,text,integer,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_set_policy(text,text,text,text,integer,timestamptz,uuid) to authenticated;

create function public.ai_upsert_tag(p_id uuid,p_name text,p_description text,p_color text,p_ai_applies boolean,p_watch boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  tag_id uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','ai_upsert_tag',true);
    perform set_config('lemma.summary','Edit an AI tag',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.ai_tags(user_id,name,description,color,ai_applies,watch)
      values (u,p_name,coalesce(p_description,''),coalesce(p_color,'grey'),coalesce(p_ai_applies,true),coalesce(p_watch,false))
      returning id into tag_id;
  else
    update public.ai_tags t set name = p_name,description = coalesce(p_description,t.description),color = coalesce(p_color,t.color),
      ai_applies = coalesce(p_ai_applies,t.ai_applies),watch = coalesce(p_watch,t.watch)
      where (t.user_id,t.id) = (u,p_id) returning t.id into tag_id;
    if tag_id is null then raise exception 'Tag not found' using errcode = 'P0002'; end if;
  end if;
  return tag_id;
end
$$;
revoke all on function public.ai_upsert_tag(uuid,text,text,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ai_upsert_tag(uuid,text,text,text,boolean,boolean) to authenticated;

create function public.ai_upsert_watch(p_id uuid,p_title text,p_criteria text,p_tag_ids uuid[],p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := lemma_life.first_party_owner();
  watch_id uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','ai_upsert_watch',true);
    perform set_config('lemma.summary','Edit an AI watch',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_tag_ids,'{}')) > 0
    and (select count(*) from (select g.id from public.ai_tags g
      where g.user_id = u and g.id = any(p_tag_ids) order by g.id for key share) locked_tags) <> cardinality(p_tag_ids) then
    raise exception 'A watch can use only your tags' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.ai_watches(user_id,title,criteria,tag_ids,active)
      values (u,p_title,p_criteria,coalesce(p_tag_ids,'{}'),coalesce(p_active,true)) returning id into watch_id;
  else
    update public.ai_watches w set title = p_title,criteria = p_criteria,tag_ids = coalesce(p_tag_ids,w.tag_ids),active = coalesce(p_active,w.active)
      where (w.user_id,w.id) = (u,p_id) returning w.id into watch_id;
    if watch_id is null then raise exception 'Watch not found' using errcode = 'P0002'; end if;
  end if;
  return watch_id;
end
$$;
revoke all on function public.ai_upsert_watch(uuid,text,text,uuid[],boolean) from public,anon,authenticated,service_role;
grant execute on function public.ai_upsert_watch(uuid,text,text,uuid[],boolean) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- The connector gateway: admission, one transaction per call, grant and audit, like Research.
-- Off unless settings.flags.aiIntake is true.
-- ---------------------------------------------------------------------------------------------
create function lemma_life.ai_intake_enabled(p_owner uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.settings s where s.user_id = p_owner and s.flags->'aiIntake' = 'true'::jsonb)
    and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner)
$$;
revoke all on function lemma_life.ai_intake_enabled(uuid) from public,anon,authenticated,service_role;

create function lemma_life.ai_operation_scope(p_operation text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_operation in ('runs_start','intake_next') then 'life.items.read'
    when p_operation in ('intake_annotate','watches_update','tags_suggest','propose','runs_finish','decide') then 'life.propose'
  end
$$;
revoke all on function lemma_life.ai_operation_scope(text) from public,anon,authenticated,service_role;

create function public.life_ai_record_denial(p_owner uuid,p_oauth_client uuid,p_request_key uuid,p_operation text,p_outcome text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare audit_client_id uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'AI intake gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or lemma_life.ai_operation_scope(p_operation) is null
    or coalesce(p_outcome,'') not in ('denied','expired','invalid_arguments','refused','failed') then
    raise exception 'Invalid AI intake audit outcome' using errcode = '22023';
  end if;
  select c.id into audit_client_id from public.life_clients c where (c.user_id,c.oauth_client_id) = (p_owner,p_oauth_client) for key share;
  if not found then return '{"recorded":false}'; end if;
  with appended as (
    insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
      values (p_owner,p_request_key,audit_client_id,null,lemma_life.ai_operation_scope(p_operation),'denied')
      on conflict (user_id,request_key) do nothing returning user_id,request_key
  ) insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome)
    select user_id,request_key,'ai_intake',p_operation,p_outcome from appended;
  return '{"recorded":true}';
end
$$;

create function public.life_ai_admit(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_valid_arguments boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  calls_used integer;
  outcome text := 'allowed';
  scope_name text := lemma_life.ai_operation_scope(p_operation);
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'AI intake gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or p_valid_arguments is null or (p_valid_arguments and scope_name is null)
    or (p_operation is not null and scope_name is null) then
    raise exception 'Invalid AI intake admission' using errcode = '22023';
  end if;
  perform 1 from public.life_policy p where p.user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' or not lemma_life.ai_intake_enabled(p_owner)
    or (p_valid_arguments and lemma_life.mcp_grant(actor,scope_name,p_auth_session) is null) then
    outcome := 'denied';
  else
    insert into lemma_life.mcp_rate_windows as w(user_id,client_id,window_start,calls)
      values (actor.user_id,actor.id,date_trunc('minute',clock_timestamp(),'UTC'),1)
      on conflict (user_id,client_id) do update set window_start = greatest(w.window_start,excluded.window_start),
        calls = case when w.window_start < excluded.window_start then 1 else w.calls + 1 end
      where w.window_start < excluded.window_start or w.calls < 120
      returning calls into calls_used;
    if calls_used is null then outcome := 'rate_limited';
    elsif not p_valid_arguments then outcome := 'invalid_arguments'; end if;
  end if;
  if outcome <> 'allowed' then
    if actor.id is null then
      perform public.life_ai_record_denial(p_owner,p_oauth_client,p_request_key,coalesce(p_operation,'propose'),'denied');
    else
      perform lemma_life.mcp_receipt(actor,p_request_key,coalesce(scope_name,'life.propose'),null,'ai_intake',p_operation,outcome);
    end if;
  end if;
  return jsonb_build_object('outcome',outcome);
end
$$;

create function public.life_ai_mcp(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  policy_enabled boolean;
  scope_name text := lemma_life.ai_operation_scope(p_operation);
  grant_id uuid;
  result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'AI intake gateway required' using errcode = '42501';
  end if;
  if p_request_key is null or scope_name is null or jsonb_typeof(p_args) is distinct from 'object' then
    raise exception 'Invalid AI intake call' using errcode = '22023';
  end if;
  select p.enabled into policy_enabled from public.life_policy p where p.user_id = p_owner for share;
  select * into actor from lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  grant_id := lemma_life.mcp_grant(actor,scope_name,p_auth_session);
  if actor.status is distinct from 'active' or policy_enabled is distinct from true
    or not lemma_life.ai_intake_enabled(p_owner) or grant_id is null then
    perform public.life_ai_record_denial(p_owner,p_oauth_client,p_request_key,p_operation,'denied');
    return '{"ok":false,"code":"denied"}';
  end if;
  begin
    case p_operation
      when 'runs_start' then
        result := public.ai_runs_start(p_owner,p_args->>'client',p_args->>'trigger',p_oauth_client);
      when 'intake_next' then
        result := jsonb_build_object('items',public.ai_intake_next(p_owner,(p_args->>'run_id')::uuid,(p_args->>'limit')::integer,
          array(select jsonb_array_elements_text(p_args->'kinds')),p_oauth_client));
      when 'intake_annotate' then
        result := public.ai_intake_annotate(p_owner,(p_args->>'run_id')::uuid,(p_args->>'lease_id')::uuid,p_args->>'item_ref',
          coalesce(p_args->'tags','[]'::jsonb),p_args->>'summary',p_args->>'state',p_oauth_client);
      when 'watches_update' then
        result := public.ai_watches_update(p_owner,(p_args->>'run_id')::uuid,(p_args->>'watch_id')::uuid,p_args->>'status',
          array(select jsonb_array_elements_text(coalesce(p_args->'linked_item_refs','[]'))),
          (p_args->>'next_check_hint')::timestamptz,p_oauth_client);
      when 'tags_suggest' then
        result := public.ai_tags_suggest(p_owner,(p_args->>'run_id')::uuid,p_args->>'name',p_args->>'description',p_args->>'color',
          p_args->>'reason',(p_args->>'confidence')::numeric,p_args->>'idempotency_key',p_oauth_client);
      when 'propose' then
        result := public.ai_propose(p_owner,(p_args->>'run_id')::uuid,p_args->>'kind',p_args->'payload',p_args->>'origin_item_ref',
          p_args->>'reason',(p_args->>'confidence')::numeric,p_args->>'idempotency_key',p_oauth_client,p_args->>'family');
      when 'runs_finish' then
        result := public.ai_runs_finish(p_owner,(p_args->>'run_id')::uuid,p_args->>'cursor',p_args->'counts',p_args->>'status',
          p_args->>'error',p_oauth_client);
      when 'decide' then
        result := public.ai_decide_on_request(p_owner,(p_args->>'run_id')::uuid,p_args->>'request_id',p_oauth_client);
      else
        raise exception 'Unknown AI intake operation' using errcode = '22023';
    end case;
  exception when others then
    perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,'ai_intake',p_operation,'refused');
    return jsonb_build_object('ok',false,'code','refused','reason',left(sqlerrm,200));
  end;
  perform lemma_life.mcp_receipt(actor,p_request_key,scope_name,grant_id,'ai_intake',p_operation,'served');
  return jsonb_build_object('ok',true,'value',result);
end
$$;
revoke all on function public.life_ai_record_denial(uuid,uuid,uuid,text,text),
  public.life_ai_admit(uuid,uuid,uuid,bigint,uuid,text,boolean),
  public.life_ai_mcp(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.life_ai_record_denial(uuid,uuid,uuid,text,text),
  public.life_ai_admit(uuid,uuid,uuid,bigint,uuid,text,boolean),
  public.life_ai_mcp(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;
