-- Keep each active checkpoint's last successful delivery even when unrelated notices
-- fill the fifty-key history. A repeat is keyed by its predecessor across tick days.
create index notify_behind_checkpoint_sent on public.notifications
  (user_id, split_part(key, ':', 2), split_part(key, ':', 3), sent_at desc)
  where kind = 'behind' and sent_at is not null;
create index notify_behind_checkpoint_created on public.notifications
  (user_id, split_part(key, ':', 2), split_part(key, ':', 3), created_at desc)
  where kind = 'behind';

-- money_notice_facts delegates to this function for all non-Money reminders.
create or replace function public.exam_notice_facts(p_user uuid,p_now timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
 with base as materialized (
   select public.notify_candidates(p_user,p_now) as facts where current_setting('role',true)='service_role'
 ), active_behind as (
   select item, 'behind:'||(item->>'slug')||':'||(item->>'code') as scope
   from base cross join lateral jsonb_array_elements(base.facts->'late') with ordinality as active(item,position)
   where active.position<=5
 ), recent as (
   select active.scope as key, behind.sent_at
   from active_behind active
   cross join lateral (
     select n.sent_at from public.notifications n
     where n.user_id=p_user and n.kind='behind' and n.sent_at<=p_now
       and split_part(n.key,':',1)='behind'
       and split_part(n.key,':',2)=item->>'slug' and split_part(n.key,':',3)=item->>'code'
     order by n.sent_at desc limit 1
   ) behind
   union all
   (select n.key,n.sent_at from public.notifications n
    where n.user_id=p_user and n.kind='rhythm' and n.sent_at between p_now-interval '72 hours' and p_now
    order by n.sent_at desc limit 1)
 ), occurrences as (
   select active.scope, jsonb_build_object('id',notice.id::text,'key',notice.key,
     'status',notice.status,'createdAt',notice.created_at) as value
   from active_behind active
   cross join lateral (
     select n.id,n.key,n.status,n.created_at from public.notifications n
     where n.user_id=p_user and n.kind='behind' and split_part(n.key,':',1)='behind'
       and split_part(n.key,':',2)=item->>'slug' and split_part(n.key,':',3)=item->>'code'
       and ((n.status='sent' and n.sent_at<=p_now)
         or (n.status in ('queued','failed') and n.created_at<=p_now))
     order by (n.status='queued') desc,
       case when n.status='sent' then n.sent_at else n.created_at end desc,n.id desc
     limit 1
   ) notice
   -- A later success retires the old failure; an outstanding queue row always
   -- retains its identity instead of creating parallel weekly attempts.
   where notice.status in ('queued','failed')
 )
 select jsonb_set(base.facts,'{history}',
   (base.facts->'history') || jsonb_build_object('lastByKey',
     (base.facts#>'{history,lastByKey}') || coalesce((select jsonb_object_agg(key,sent_at) from recent),'{}'::jsonb),
     'behindOccurrences',coalesce((select jsonb_object_agg(scope,value) from occurrences),'{}'::jsonb))
   || jsonb_strip_nulls(jsonb_build_object('dueLaterAt',(
     select n.action_at from public.notifications n
     where n.user_id=p_user and n.kind='due' and n.key='due:'||(base.facts->>'today')
       and n.sent_at<=p_now and n.action='later' and n.action_at<=p_now
   )))) || jsonb_build_object('exams',coalesce((
   select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'slug',p.slug,'startsAt',s.starts_at,'zone',s.time_zone,
     'minutes',s.duration_minutes) order by s.starts_at,s.id)
   from public.exam_sittings s join public.projects p on p.id=s.project_id and p.user_id=s.user_id
   join public.settings st on st.user_id=s.user_id
   where s.user_id=p_user and s.status='active' and p.status<>'archived' and not p.system
     and (st.notify->'kinds'->'examMorning'='true' or st.notify->'kinds'->'examFollowup'='true')
     and s.starts_at between p_now-interval '2 days' and p_now+interval '1 day'),'[]'::jsonb))
 from base;
$$;

-- Match the default study time in Settings and in the reminder planner.
create or replace function public.notify_act(
  p_user uuid, p_notification bigint, p_action text, p_extra jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $act$
declare
  notice public.notifications%rowtype;
  result jsonb := '{}'::jsonb;
  ids uuid[];
  hold_scope text;
  hold_until timestamptz;
  owner_zone text;
  owner_rollover integer;
  study_time text;
  action_number bigint;
  undo_action_text text;
  confirm_id bigint;
begin
  if p_user is null or p_notification is null or p_action is null
    or p_action not in ('open','dismiss','later','not_today','approve_cards','undo')
    or p_extra is null or jsonb_typeof(p_extra)<>'object' then
    raise exception 'bad_action';
  end if;

  -- This update is the atomic idempotency claim and serializes concurrent taps.
  update public.notifications set action=p_action,action_at=now(),
    opened_at=case when p_action='open' then now() else opened_at end
    where id=p_notification and user_id=p_user and action is null
    returning * into notice;
  if not found then return jsonb_build_object('status','already_done'); end if;

  if (p_action='approve_cards' and notice.kind<>'tutor')
    or (p_action='undo' and notice.kind<>'confirm') then
    raise exception 'bad_action';
  end if;

  if p_action in ('later','not_today') then
    hold_scope:=coalesce(nullif(p_extra->>'scope',''),notice.kind);
    if length(hold_scope)>120 or length(hold_scope)=0 then raise exception 'bad_action'; end if;
    if p_action='later' then
      hold_until:=now()+case when notice.kind='tutor' then interval '3 hours'
        else interval '2 hours' end;
    elsif notice.kind='rhythm' then
      hold_until:=now()+interval '3 days';
    else
      select time_zone,rollover_hour,coalesce(notify->>'studyTime','09:00')
        into owner_zone,owner_rollover,study_time
        from public.settings where user_id=p_user;
      if not found then raise exception 'bad_action'; end if;
      if study_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then study_time:='09:00'; end if;
      hold_until:=public.notify_next_study_at(
        now(),coalesce(owner_zone,'UTC'),coalesce(owner_rollover,4),study_time::time
      );
    end if;
    insert into public.notify_holds(user_id,scope,"until")
      values(p_user,hold_scope,hold_until)
      on conflict(user_id,scope) do update set "until"=excluded."until";
    result:=jsonb_build_object('hold',hold_scope,'until',hold_until);
  elsif p_action='approve_cards' then
    if jsonb_typeof(p_extra->'ids') is distinct from 'array'
      or jsonb_array_length(p_extra->'ids')>50
      or exists(select 1 from jsonb_array_elements(p_extra->'ids') as item(value)
        where jsonb_typeof(item.value)<>'string'
          or (item.value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'bad_action';
    end if;
    select coalesce(array_agg(value::uuid),'{}'::uuid[]) into ids
      from jsonb_array_elements_text(p_extra->'ids') as items(value);
    result:=public.approve_card_proposals(p_user,ids);
    action_number:=(result->>'action')::bigint;
    if action_number is not null then
      insert into public.notifications(
        user_id,kind,key,project_id,title,body,url,facts,due_at,status,sent_at
      ) values (
        p_user,'confirm','confirm:'||p_notification::text,notice.project_id,
        case when jsonb_array_length(result->'skipped')=0
          then 'Approved '||jsonb_array_length(result->'approved')||' cards'
          else 'Approved '||jsonb_array_length(result->'approved')||' of '||
            (jsonb_array_length(result->'approved')+jsonb_array_length(result->'skipped'))||' cards' end,
        'Undo is in the app, or here for 48 hours.','#/review',
        jsonb_build_object('action',action_number,'approved',result->'approved','skipped',result->'skipped'),
        now(),'sent',now()
      ) returning id into confirm_id;
      result:=result || jsonb_build_object('confirmId',confirm_id);
    end if;
  elsif p_action='undo' then
    undo_action_text:=p_extra->>'action';
    -- Reject malformed/oversized token claims before any bigint cast. A
    -- rejected action must roll back the notification's single-use claim.
    if undo_action_text is null or undo_action_text !~ '^[0-9]{1,19}$' then
      raise exception 'bad_action';
    end if;
    if undo_action_text::numeric>9223372036854775807::numeric
      or undo_action_text::numeric is distinct from (notice.facts->>'action')::numeric then
      raise exception 'bad_action';
    end if;
    perform pg_catalog.set_config('lemma.source','system',true);
    result:=public.undo_action(p_user,undo_action_text::bigint,false);
  end if;
  return jsonb_build_object('status','done','kind',notice.kind) || result;
end $act$;
