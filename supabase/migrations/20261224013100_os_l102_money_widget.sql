-- The OS-L75 owner/session grant is the only durable record. In particular,
-- financial observations and calculated values are never cached here.
create function public.money_widget_approve(p_scope jsonb, p_expires_at timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  granted uuid;
  days integer;
begin
  if owner_id is null or p_expires_at is null or p_expires_at<=clock_timestamp()
    or p_expires_at>clock_timestamp()+interval '60 seconds'
    or jsonb_typeof(p_scope) is distinct from 'object' then return null; end if;
  if not (p_scope ?& array['measure_id','unit','alias','start_on','end_on','zone','window','purpose','placement','binding'])
    or (select count(*) from jsonb_object_keys(p_scope))<>10
    or exists(select 1 from jsonb_each(p_scope) as f where jsonb_typeof(f.value)<>'string')
    or p_scope->>'purpose'<>'widget'
    or p_scope->>'placement' not in ('money','search','goal','run','tutor')
    or p_scope->>'measure_id' not in ('money.expense','money.available','money.portfolio','money.unrealised',
      'money.maturity','money.interest','money.estimate','money.stock','money.goal')
    or p_scope->>'unit' <> (case when p_scope->>'measure_id' in ('money.stock','money.goal')
      then 'count' else 'minor_inr' end)
    or p_scope->>'alias' !~ '^[A-Za-z][A-Za-z0-9_]{0,47}$'
    or p_scope->>'binding' !~ '^[a-f0-9]{64}$'
    or p_scope->>'window' not in ('day','week','rolling')
    or p_scope->>'start_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_scope->>'end_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not pg_input_is_valid(p_scope->>'start_on','date')
    or not pg_input_is_valid(p_scope->>'end_on','date')
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_scope->>'zone')
    then return null; end if;
  days := (p_scope->>'end_on')::date - (p_scope->>'start_on')::date;
  if days not between 1 and 31 or (p_scope->>'window'='day' and days<>1)
    or (p_scope->>'window'='week' and days<>7) then return null; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  delete from public.habit_measure_grants where user_id=owner_id and expires_at<=clock_timestamp();
  insert into public.habit_measure_grants(user_id,session_id,scope,expires_at)
    values(owner_id,(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid,p_scope,p_expires_at)
    returning id into granted;
  return granted;
end
$$;

-- Check on both sides of an asynchronous trusted projection. Expense already
-- has an owner aggregate in L75, including splits and posted reversals.
create function public.money_widget_read(p_grant uuid, p_scope jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  masked boolean;
begin
  if owner_id is null or p_scope->>'purpose' is distinct from 'widget'
    or p_scope->>'placement' not in ('money','search','goal','run','tutor')
    or exists(select 1 from public.account_deletion_requests where user_id=owner_id)
    then return jsonb_build_object('coverage','denied'); end if;
  perform 1 from public.habit_measure_grants
    where id=p_grant and user_id=owner_id and scope=p_scope and expires_at>clock_timestamp()
      and session_id::text=current_setting('request.jwt.claims')::jsonb->>'session_id'
    for share;
  if not found then return jsonb_build_object('coverage','denied'); end if;
  select blur_amounts into masked from public.money_settings where user_id=owner_id;
  if masked is distinct from false then return jsonb_build_object('coverage','hidden'); end if;
  if p_scope->>'measure_id'='money.expense' then return public.habit_read_measure(p_grant,p_scope); end if;
  if p_scope->>'measure_id' in ('money.available','money.portfolio','money.unrealised',
      'money.maturity','money.interest','money.estimate','money.stock','money.goal')
    then return jsonb_build_object('coverage','approved'); end if;
  return jsonb_build_object('coverage','denied');
end
$$;
revoke all on function public.money_widget_approve(jsonb,timestamptz), public.money_widget_read(uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.money_widget_approve(jsonb,timestamptz), public.money_widget_read(uuid,jsonb)
  to authenticated;
