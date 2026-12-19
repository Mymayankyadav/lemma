-- OS-L67. Both stores already bind the question at creation. The live
-- observation below only determines whether its carrier is still visible.
create or replace view lemma_life.drive_event_feed with (security_invoker=true) as
 select task_id,sequence,sender,recipients,kind,body,tab_ref,profile,created_at,expires,carrier,
 e.carrier_generation,e.carrier_version
 from lemma_life.drive_task_events e where expires>clock_timestamp()
 -- Keep Personal history in its own store, but never deliver an earlier
 -- document's question to a replacement tab reusing this short tab ref.
 and (e.carrier_generation is null or exists(
  select 1 from lemma_life.drive_tasks task join lemma_life.drive_task_transient tab
   on tab.task_id=task.id and tab.generation=task.generation and tab.category='tab'
  where task.id=e.task_id and task.generation=e.carrier_generation and lemma_life.drive_live_session(task)
   and tab.ref=e.tab_ref and tab.instance_id=e.carrier_tab and tab.payload->>'profile'='personal' and tab.expires>clock_timestamp()
   and (tab.payload->>'tab_version')::bigint=e.carrier_version))
 union all
 select x.task_id,x.ref::bigint,x.payload->>'sender',array(select jsonb_array_elements_text(x.payload->'recipients')),
 x.payload#>>'{body,kind}',x.payload->'body',x.tab_ref,'private',x.created_at,x.expires,x.payload->'carrier',
 x.generation,(x.payload->>'carrier_version')::bigint
 from lemma_life.drive_task_transient x join lemma_life.drive_tasks t on t.id=x.task_id
 where x.category='event' and x.expires>clock_timestamp() and x.generation=t.generation and lemma_life.drive_live_session(t)
 and exists(select 1 from lemma_life.drive_task_transient tab where tab.task_id=t.id and tab.category='tab'
  and tab.ref=x.tab_ref and tab.expires>clock_timestamp() and tab.payload->>'profile'='private'
  and (x.payload#>>'{body,kind}' not in ('question','answer')
   or x.payload->>'carrier_version'=tab.payload->>'tab_version'));

-- Extend only the signed Owner's question rows. Keep participant reads,
-- Companion envelopes and answers unchanged.
create or replace function public.drive_task_events_read(p_owner uuid,p_task text,p_client uuid,p_after bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_client is not null then
  actor:=lemma_life.drive_task_actor(t.id,p_client);
  -- Security receives cases only through the dedicated review channel.
  if actor.role='security' then return '[]'::jsonb; end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'task',t.ref,'sequence',sequence,'from',sender,'to',recipients,'kind',kind,'body',body,
  'tab_ref',tab_ref,'profile',profile,'transient',coalesce(profile='private',false),
  'created_at',created_at,'expires',expires,
  'carrier',case when p_client is null or kind='answer' then carrier end))
  -- Keep explicit nulls on tabless questions, even during a live Drive.
  || case when p_client is null and kind='question' then
    jsonb_build_object('generation',carrier_generation,'tab_version',carrier_version)
   else '{}'::jsonb end order by sequence),'[]'::jsonb)
 from (select * from lemma_life.drive_event_feed e where task_id=t.id and sequence>p_after
  and (p_client is not null or kind<>'question' or (
   exists(select 1 from lemma_life.drive_task_participants a where a.task_id=t.id and a.ref=e.sender and a.state='active')
   and not exists(select 1 from lemma_life.drive_event_feed answer where answer.task_id=t.id and answer.kind='answer'
    and answer.body->>'answer_to'=e.body->>'id')))
  and (p_client is null or actor.ref=any(recipients) or actor.ref=sender
   or (cardinality(recipients)=0 and actor.role<>'worker'))
  order by sequence limit 100) visible);
end
$$;
