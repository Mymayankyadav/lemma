-- The scheduler is inert until the owner installs the matching worker secret
-- in Vault and Edge. Study's existing worker and credentials are independent.
create function public.money_worker_kick(p_action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  secret text;
  endpoint text:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/money-worker';
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('forecast','insights','preferences','enqueue','close','amfi','handoffs') then
    raise exception 'Unknown Money worker action' using errcode='22023';
  end if;
  if pg_catalog.to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or pg_catalog.to_regclass('vault.decrypted_secrets') is null then return false; end if;
  if p_action in ('forecast','insights') and not exists(
    select 1 from public.money_jobs j where j.kind=p_action and j.not_before<=pg_catalog.now()
      and (j.status='queued' or j.status='running' and j.lease_until<=pg_catalog.now())
      and j.attempts<j.max_attempts
  ) then return false; end if;
  if p_action='handoffs' and not exists(
    select 1 from public.money_executions e where e.status in ('prepared','handed_off','observed')
  ) then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name=$1 order by created_at desc limit 1'
    into secret using 'money_engine_worker_secret';
  if secret is null or char_length(secret)<32 then return false; end if;
  if p_action='amfi' then
    endpoint:='https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/mcp/money-sync/prices/amfi';
  end if;
  perform net.http_post(url:=endpoint||case p_action when 'forecast' then '' when 'amfi' then '' when 'enqueue' then '?enqueue=daily'
      else '?action='||p_action end,headers:=pg_catalog.jsonb_build_object('Content-Type','application/json','x-money-worker',secret),
    body:='{}'::jsonb,timeout_milliseconds:=15000);
  return true;
end;
$$;
revoke all on function public.money_worker_kick(text) from public, anon, authenticated, service_role;
grant execute on function public.money_worker_kick(text) to service_role;

do $money_worker_schedule$
begin
  if pg_catalog.to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lemma-money-forecast-slice','* * * * *',
      'set local role service_role; select public.money_worker_kick(''forecast'');');
    perform cron.schedule('lemma-money-insights-slice','*/5 * * * *',
      'set local role service_role; select public.money_worker_kick(''insights'');');
    perform cron.schedule('lemma-money-handoff-reconciliation','*/5 * * * *',
      'set local role service_role; select public.money_worker_kick(''handoffs'');');
    perform cron.schedule('lemma-money-preferences-slice','*/10 * * * *',
      'set local role service_role; select public.money_worker_kick(''preferences'');');
    perform cron.schedule('lemma-money-daily-enqueue','0 21 * * *',
      'set local role service_role; select public.money_worker_kick(''enqueue'');');
    perform cron.schedule('lemma-money-amfi-close','0 18 * * *',
      'set local role service_role; select public.money_worker_kick(''amfi'');');
    perform cron.schedule('lemma-money-calibration-close','30 22 * * *',
      'set local role service_role; select public.money_worker_kick(''close'');');
  end if;
end
$money_worker_schedule$;
