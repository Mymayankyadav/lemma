-- The claim and the receipt carry the same attempt number. This extra marker
-- distinguishes numbered claims from claims made by a worker during rollout.
alter table public.notifications add column delivery_receipt_attempt integer;

create function public.notify_claim_delivery(p_user uuid, p_limit integer default 10)
returns setof jsonb language plpgsql security definer set search_path = '' as $$
declare
  notice record;
  attempt integer;
begin
  if current_setting('role', true) is distinct from 'service_role' then raise insufficient_privilege; end if;
  -- The wrapped claimant locks each returned row until this transaction ends.
  for notice in select * from public.money_claim_notices(p_user, p_limit) loop
    update public.notifications
      set delivery_receipt_attempt = delivery_attempts
      where user_id = p_user and id = notice.id
      returning delivery_attempts into strict attempt;
    return next to_jsonb(notice) || jsonb_build_object('delivery_attempt', attempt);
  end loop;
end;
$$;
revoke all on function public.notify_claim_delivery(uuid, integer) from public, anon, authenticated;
grant execute on function public.notify_claim_delivery(uuid, integer) to service_role;

create function public.notify_record_attempt(p_user uuid, p_id bigint, p_reason text, p_attempt integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_reason not in ('sent', 'no_device', 'push_error') then raise exception 'Invalid delivery result'; end if;
  update public.notifications set
    status = case when p_reason = 'sent' then 'sent' when delivery_attempts >= 8 then 'failed' else 'queued' end,
    sent_at = case when p_reason = 'sent' then now() else null end,
    reason = case when p_reason = 'sent' then null else p_reason end,
    due_at = case when p_reason = 'sent' then due_at
      else now() + make_interval(secs => least(3600, 30 * (2 ^ least(delivery_attempts, 7))::int)) end,
    delivery_claimed_at = null
  where user_id = p_user and id = p_id and status = 'queued' and delivery_claimed_at is not null
    and ((p_attempt = delivery_attempts and delivery_receipt_attempt = p_attempt)
      or (p_attempt is null and delivery_receipt_attempt is distinct from delivery_attempts));
end;
$$;
revoke all on function public.notify_record_attempt(uuid, bigint, text, integer) from public, anon, authenticated;
grant execute on function public.notify_record_attempt(uuid, bigint, text, integer) to service_role;

-- A result from a legacy worker can finish an unnumbered claim during rollout.
-- It cannot finish a newer numbered claim.
create or replace function public.notify_record(p_user uuid, p_id bigint, p_reason text)
returns void language sql security definer set search_path = '' as $$
  select public.notify_record_attempt(p_user, p_id, p_reason, null);
$$;
