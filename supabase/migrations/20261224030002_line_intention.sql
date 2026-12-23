-- Changing the daily intention must not invalidate placements or reopen a closed plan.
create function public.day_intention_command(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  target_id uuid;
  op_id uuid;
  aim text := p#>>'{patch,intention}';
  header public.day_plans%rowtype;
  reply jsonb;
  action_no bigint;
begin
  if owner_id is null then raise exception 'First-party owner required' using errcode='42501'; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  target_id := lemma_life.line_change_target(p,'day_plans','intention',array['intention']);
  if jsonb_typeof(p#>'{patch,intention}') is distinct from 'string' or
      char_length(aim)>200 or aim !~ '[^[:space:]]' then
    raise exception 'Invalid intention' using errcode='22023';
  end if;
  op_id := (p->>'operationId')::uuid;
  reply := public.lemma_trusted_receipt_begin(owner_id,op_id,'day_plans',p);
  if reply is not null then return reply; end if;

  select * into header from public.day_plans where user_id=owner_id and id=target_id for update;
  if not found then raise exception 'Plan not found' using errcode='P0002'; end if;
  if header.status = 'closed' then raise exception 'This day is closed' using errcode='22023'; end if;
  if header.version <> (p->>'expectedVersion')::integer then
    reply := jsonb_build_object('status','conflict','currentVersion',header.version);
  else
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','day_intention_command',true);
    perform set_config('lemma.summary','Changed the intention',true);
    update public.day_plans set
      intention=aim,
      source='app', version=version+1, updated_at=clock_timestamp()
      where user_id=owner_id and id=target_id returning * into header;
    select no into strict action_no from public.actions where user_id=owner_id and txid=txid_current();
    reply := jsonb_build_object('status','ok','plan',to_jsonb(header)-'user_id','actionNo',action_no);
  end if;
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'day_plans',p,reply);
end $$;
revoke all on function public.day_intention_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.day_intention_command(jsonb) to authenticated;
