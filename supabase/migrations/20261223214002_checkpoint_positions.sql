-- Calculate against the real value PostgreSQL will store. A named successor
-- can already tie the anchor in old data, so include code in the ordering.
create or replace function public.lemma_plan_position(owner uuid,project uuid,after_code text,moving uuid default null) returns real
language plpgsql security invoker set search_path = '' as $$
declare before_pos real; after_pos real; candidate real; attempt int;
begin
 for attempt in 1..2 loop
  after_pos := null;
  if after_code is null then
   select coalesce(max(position),0) into before_pos from public.checkpoints
    where user_id=owner and project_id=project and id is distinct from moving;
  else
   select position into before_pos from public.checkpoints
    where user_id=owner and project_id=project and code=after_code and id is distinct from moving;
   if not found then raise exception 'Unknown insertion point: %',after_code; end if;
   select position into after_pos from public.checkpoints
    where user_id=owner and project_id=project and id is distinct from moving
     and (position,code)>(before_pos,after_code) order by position,code limit 1;
  end if;
  if after_pos is null then
   candidate := before_pos::double precision + 10;
   if candidate > before_pos then return candidate; end if;
  else
   candidate := (before_pos::double precision + after_pos::double precision) / 2;
   if candidate > before_pos and candidate < after_pos
     and after_pos::double precision-before_pos::double precision >= 0.001 then
    return candidate;
   end if;
  end if;
  if attempt=2 then raise exception 'No distinct checkpoint position available'; end if;
  with ranks as (
   select id,(row_number() over(order by position,code)*10)::real as pos
   from public.checkpoints where user_id=owner and project_id=project
  )
  update public.checkpoints cp set position=ranks.pos from ranks
   where cp.id=ranks.id and cp.user_id=owner and cp.position is distinct from ranks.pos;
 end loop;
end $$;

create or replace function public.mcp_commit(p_user uuid,p_tool text,p_source text,p_summary text,p_commands jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb; tbl text; vals jsonb; cols text; sets text; result jsonb; affected int; a bigint; fn text; d jsonb; replay_id uuid; replay_request jsonb; previous jsonb; receipt jsonb; scope jsonb;
 move_id uuid; move_project uuid; first_position real; move_position real;
begin
 if p_user is null or not exists(select 1 from public.settings where user_id=p_user) then raise exception 'Owner not found'; end if;
 if jsonb_typeof(p_commands)<>'array' or jsonb_array_length(p_commands)>150 then raise exception 'Invalid command batch'; end if;
 -- Stable operation IDs are explicit for intentional repeated observations. Old
 -- clients get a deterministic payload identity, making a lost-ack retry safe.
 if p_tool='save_progress' then
  if jsonb_array_length(p_commands)<>1 or p_commands->0->>'op'<>'rpc' or p_commands->0->>'fn'<>'save_progress' then raise exception 'Invalid progress batch'; end if;
  replay_request:=(p_commands->0->'args')-'operation_id';
  replay_id:=coalesce((p_commands->0->'args'->>'operation_id')::uuid,md5('mcp_save_progress:'||replay_request::text)::uuid);
  previous:=public.lemma_trusted_receipt_begin(p_user,replay_id,'mcp_save_progress',replay_request);
  if previous is not null then
   if previous->>'status'='conflict' then raise exception 'Operation ID reused with different or unverified progress'; end if;
   return previous;
  end if;
 end if;
 perform set_config('lemma.source',p_source,true); perform set_config('lemma.tool',p_tool,true); perform set_config('lemma.summary',left(p_summary,200),true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'role','service_role')::text,true);
 -- A compound edit can first CAS the checkpoint and replace its edges. Take the
 -- project lock before either operation, while its CAS still sees the original version.
 if p_commands @> '[{"op":"rpc","fn":"reorder_checkpoint_after"}]'::jsonb then
  perform p.id from public.projects p where p.user_id=p_user and p.id in (
   select cp.project_id from jsonb_array_elements(p_commands) cmd
   join public.checkpoints cp on cp.user_id=p_user and cp.id=(cmd->'args'->>'id')::uuid
   where cmd->>'op'='rpc' and cmd->>'fn'='reorder_checkpoint_after'
  ) order by p.id for update of p;
 end if;
 for c in select jsonb_array_elements(p_commands) loop
  if c->>'op'='rpc' then
   fn:=c->>'fn'; vals:=c->'args';
   case fn
    when 'approve_proposal','reject_proposal' then
     if not exists(select 1 from public.proposals where id=(vals->>'p_id')::uuid and user_id=p_user) then raise exception 'Proposal not found'; end if;
     if fn='approve_proposal' then result:=public.approve_proposal((vals->>'p_id')::uuid); else perform public.reject_proposal((vals->>'p_id')::uuid); end if;
    when 'save_progress' then
     if (vals->>'p_user_id')::uuid is distinct from p_user then raise exception 'Owner mismatch'; end if;
     result:=public.save_progress(p_user,(vals->>'p_project_id')::uuid,(vals->>'p_session_id')::uuid,(vals->'p_payload')-'diagnostics');
     for d in select jsonb_array_elements(coalesce(vals->'p_payload'->'diagnostics','[]')) loop
      insert into public.diagnostics(user_id,project_id,session_id,kind,topic,evidence,severity,status)
      values(p_user,(vals->>'p_project_id')::uuid,(vals->>'p_session_id')::uuid,d->>'kind',d->>'topic',d->>'evidence',coalesce((d->>'severity')::smallint,1),case when (d->>'confirmed')::boolean then 'confirmed' else 'open' end)
      on conflict(project_id,kind,lower(topic)) do update set evidence=excluded.evidence,severity=excluded.severity,times=public.diagnostics.times+1,last_seen_at=now(),session_id=excluded.session_id,status=case when (d->>'confirmed')::boolean then 'confirmed' else public.diagnostics.status end;
     end loop;
    when 'reorder_checkpoint_after' then
     if p_tool is distinct from 'edit' or not (vals ? 'after')
       or jsonb_typeof(vals->'after') not in ('string','null') then
      raise exception 'Invalid checkpoint move';
     end if;
     move_id := (vals->>'id')::uuid;
     select project_id into strict move_project from public.checkpoints
      where user_id=p_user and id=move_id for update;
     if vals->>'after' is not null then
      move_position := public.lemma_plan_position(p_user,move_project,vals->>'after',move_id);
     else
      -- Null means front in MCP; plan proposals use null for append.
      select min(position) into first_position from public.checkpoints
       where user_id=p_user and project_id=move_project and id<>move_id;
      move_position := coalesce(first_position,10)::double precision - 10;
      if move_position >= first_position then
       -- Even subtracting ten can round back to a large-magnitude float4.
       with ranks as (
        select id,(row_number() over(order by position,code)*10)::real as pos
        from public.checkpoints where user_id=p_user and project_id=move_project and id<>move_id
       )
       update public.checkpoints cp set position=ranks.pos from ranks
        where cp.id=ranks.id and cp.user_id=p_user and cp.position is distinct from ranks.pos;
       move_position := 0;
      end if;
     end if;
     update public.checkpoints set position=move_position where user_id=p_user and id=move_id;
    when 'reconcile_cards' then
     if not exists(select 1 from public.notes where id=(vals->>'p_note')::uuid and user_id=p_user) then raise exception 'Note not found'; end if;
     perform public.lemma_reconcile_cards(p_user,(vals->>'p_note')::uuid);
    when 'record_review' then
     if not exists(select 1 from public.cards where id=(vals->>'p_card')::uuid and user_id=p_user and reps=(vals->'expected'->>'reps')::int and due=(vals->'expected'->>'due')::timestamptz) then raise exception 'Card changed; review again'; end if;
     result:=to_jsonb(public.record_review((vals->>'p_card')::uuid,(vals->>'p_rating')::int,vals->>'p_confidence',coalesce((vals->>'p_duration_ms')::int,0),vals->'p_next'));
    when 'undo_action' then result:=public.undo_action(p_user,(vals->>'p_no')::bigint,coalesce((vals->>'p_force')::boolean,false));
    else raise exception 'RPC not allowed';
   end case;
  else
   tbl:=c->>'table';
   if tbl<>all(array['settings','subjects','projects','sources','source_pages','concepts','concept_links','checkpoints','checkpoint_prereqs','checkpoint_concepts','styles','sessions','session_events','misconceptions','notes','cards','reviews','card_comments','proposals','diagnostics']) then raise exception 'Table not allowed'; end if;
   vals:=coalesce(c->'values','{}');
   if c->>'op'='insert' then
    vals:=vals||jsonb_build_object('user_id',p_user);
    select string_agg(format('%I',key),',') into cols from jsonb_object_keys(vals) key;
    execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I,$1)',tbl,cols) using vals;
   elsif c->>'op' in ('update','delete') then
    if c->'where' is null or c->'where'='{}'::jsonb then raise exception 'A row key is required'; end if;
    if vals ?| array['user_id','id','no','created_at','connector_secret'] then raise exception 'Immutable field'; end if;
    if c->>'op'='delete' then
     if p_tool='delete' then
      if jsonb_array_length(p_commands)<>1 or c->>'expectedScope' is null then raise exception 'Deletion requires its preview token'; end if;
      scope:=public.n239_mcp_delete_scope(p_user,tbl,c->'where',true);
      if scope->>'token' is distinct from c->>'expectedScope' then raise exception 'Deletion scope changed; preview and confirm again' using errcode='40001'; end if;
     end if;
     execute format('delete from public.%I t where t.user_id=$1 and to_jsonb(t) @> $2',tbl) using p_user,c->'where';
    else
     select string_agg(format('%1$I=r.%1$I',key),',') into sets from jsonb_object_keys(vals) key;
     execute format('update public.%1$I t set %2$s from jsonb_populate_record(null::public.%1$I,$1) r where t.user_id=$2 and to_jsonb(t) @> $3 and to_jsonb(t) @> $4',tbl,sets) using vals,p_user,c->'where',coalesce(c->'expected','{}');
    end if;
    get diagnostics affected=row_count;
    if affected=0 and coalesce((c->>'required')::boolean,true) then raise exception 'Row changed or not found; retry'; end if;
   else raise exception 'Operation not allowed'; end if;
  end if;
 end loop;
 if exists(with recursive walk as (
   select checkpoint_id,prereq_id,array[checkpoint_id,prereq_id] path,false cycle from public.checkpoint_prereqs where user_id=p_user
   union all select w.checkpoint_id,e.prereq_id,w.path||e.prereq_id,e.prereq_id=any(w.path)
   from walk w join public.checkpoint_prereqs e on e.checkpoint_id=w.prereq_id and e.user_id=p_user where not w.cycle
 ) select 1 from walk where cycle) then raise exception 'Checkpoint prerequisites must not contain a cycle'; end if;
 update public.settings set connector_last_seen_at=now(),connector_last_client=case when p_source in ('claude','chatgpt','other') then p_source else connector_last_client end where user_id=p_user;
 select no into a from public.actions where txid=txid_current() and user_id=p_user;
 -- The generic project hard delete can cascade into both surviving and
 -- deleted observations. Undo supports exact link inverses, but cannot
 -- restore that larger graph. Preserve the pre-BUG1759 rollback for it.
 if p_tool='delete' and tbl='projects' and exists(
  select 1 from public.action_changes j
  cross join lateral public.bug1759_link_delta(j.table_name,j.old,j.new) delta
  where j.action_no=a and j.table_name='evidence' and j.op='update' and delta.parent_op='delete'
 ) then
  raise exception 'Project deletion would detach legacy evidence and cannot be undone';
 end if;
 receipt:=jsonb_build_object('action',a,'result',result,'created',(select coalesce(jsonb_agg(jsonb_build_object('table',table_name,'no',new->'no','code',new->'code','slug',new->'slug')),'[]') from public.action_changes where action_no=a and op='insert'));
 if replay_id is not null then
  return public.lemma_trusted_receipt_finish(p_user,replay_id,'mcp_save_progress',replay_request,receipt);
 end if;
 return receipt;
end $$;
