-- Dismissal keeps attachment claims intact. The same locked command protects
-- cleanup from deleting a capture reopened since the notebook was read.
create function public.quick_capture_status(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_life.first_party_owner();
  target_id uuid;
  op_id uuid;
  change text:=p#>>'{patch,change}';
  request jsonb;
  reply jsonb;
  row_before public.quick_captures%rowtype;
begin
  if owner_id is null then raise exception 'First-party owner required' using errcode='42501'; end if;
  perform lemma_life.drive_owner_writable(owner_id);
  target_id:=lemma_life.line_change_target(p,'quick_captures','status',array['change']);
  if change is null or change not in ('dismiss','reopen','purge') then
    raise exception 'Invalid change' using errcode='22023';
  end if;
  op_id:=(p->>'operationId')::uuid;
  request:=p||jsonb_build_object('session',current_setting('request.jwt.claims')::jsonb->>'session_id');
  reply:=public.lemma_trusted_receipt_begin(owner_id,op_id,'quick_captures',request);
  if reply is not null then return reply; end if;

  select * into row_before from public.quick_captures where id=target_id and user_id=owner_id for update;
  if not found then raise exception 'Note not found' using errcode='P0002'; end if;
  if row_before.version<>(p->>'expectedVersion')::integer or
    row_before.status<>(case when change='dismiss' then 'open' else 'dismissed' end) then
    reply:='{"status":"conflict"}';
  elsif change='purge' then
    if row_before.resolved_at>=statement_timestamp()-interval '720 hours' then
      reply:='{"status":"kept"}';
    else
      -- Preserve the existing storage-removal handoff and retry path.
      reply:=public.quick_capture_discard(target_id)||'{"status":"ok"}'::jsonb;
    end if;
  else
    update public.quick_captures
       set status=case when change='dismiss' then 'dismissed' else 'open' end,
           resolved_at=case when change='dismiss' then statement_timestamp() else null end,
           outcome=null,version=version+1,updated_at=statement_timestamp()
     where user_id=owner_id and id=target_id
     returning jsonb_build_object('status','ok','record',jsonb_build_object(
       'id',id,'version',version,'status',status,'resolvedAt',resolved_at)) into reply;
  end if;
  return public.lemma_trusted_receipt_finish(owner_id,op_id,'quick_captures',request,reply);
end $$;
revoke all on function public.quick_capture_status(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.quick_capture_status(jsonb) to authenticated;
