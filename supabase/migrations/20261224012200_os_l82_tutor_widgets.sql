-- OS-L82. A reply carries at most one proposed reference, never calculation input or code.
create table public.tutor_reply_widgets (
  user_id uuid not null references auth.users(id) on delete cascade,
  checkpoint_id uuid not null,
  thread_id uuid not null,
  turn_id uuid primary key,
  generation integer not null check(generation>0),
  message_id uuid not null,
  widget_id text not null,
  revision integer not null check(revision>0),
  digest text not null,
  placement text not null default 'tutor' check(placement='tutor'),
  slot text generated always as (checkpoint_id::text) stored,
  fallback text not null check(length(fallback) between 1 and 2000 and fallback ~ '[^[:space:]]'
    and replace(fallback,chr(10),'') !~ '[[:cntrl:]]'),
  unique(user_id,message_id),
  foreign key(user_id,checkpoint_id) references public.checkpoints(user_id,id) on delete cascade,
  foreign key(user_id,thread_id) references public.tutor_threads(user_id,id) on delete cascade,
  foreign key(user_id,turn_id) references public.tutor_turns(user_id,id) on delete cascade,
  foreign key(user_id,message_id) references public.tutor_replies(user_id,id) on delete cascade,
  foreign key(user_id,widget_id,revision) references public.widget_packages(user_id,widget_id,revision) on delete cascade,
  foreign key(user_id,widget_id,digest,placement,slot)
    references public.widget_grants(user_id,widget_id,digest,placement,slot) on delete cascade
);
alter table public.tutor_reply_widgets enable row level security;
revoke all on public.tutor_reply_widgets from public,anon,authenticated,service_role;
create trigger lemma_account_delete_write_guard before insert or update or delete on public.tutor_reply_widgets
  for each row execute function public.lemma_block_account_deletion_writes();
insert into lemma_export_private.additional_tables(table_name) values ('tutor_reply_widgets');

create function lemma_life.tutor_widget_delete()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.tutor_reply_widgets w where w.user_id=new.user_id and w.turn_id=new.turn_id
    and ((new.kind='question' and w.turn_id=new.message_id) or (new.kind='reply' and w.message_id=new.message_id));
  return new;
end $$;
revoke all on function lemma_life.tutor_widget_delete() from public,anon,authenticated,service_role;
create trigger tutor_widget_delete after insert on public.tutor_message_deletions
  for each row when (new.kind in ('question','reply')) execute function lemma_life.tutor_widget_delete();

create function lemma_life.tutor_widgets_enabled(actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select lemma_life.widget_enabled(actor)
    and exists(select from public.settings where user_id=actor and flags->'tutorWidgets'='true'::jsonb)
$$;
revoke all on function lemma_life.tutor_widgets_enabled(uuid) from public,anon,authenticated,service_role;

-- The two authenticated writers keep their original lease, generation and receipt rules.
-- Lock exactly as tutor_apply and tutor_delete_messages do. A duplicate can only read its
-- receipt, never retrofit an attachment onto an existing reply or a recovered draft.
create function public.tutor_widget_command(p_command jsonb,p_widget jsonb,p_token_hash text default null,
  p_owner uuid default null,p_connector_hash text default null,p_grant_operation_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target uuid:=(p_command->>'turnId')::uuid;
  actor uuid;
  checkpoint uuid;
  thread uuid;
  pending boolean:=false;
  result jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role'
    or p_command->>'operation' is distinct from 'reply'
    or not ((p_token_hash is not null and p_owner is null and p_connector_hash is null and p_grant_operation_id is null)
      or (p_token_hash is null and p_owner is not null and p_connector_hash is not null and p_grant_operation_id is not null))
    then raise exception 'Restricted tutor transport' using errcode='42501'; end if;
  select t.user_id,h.checkpoint_id,h.id into actor,checkpoint,thread
    from public.tutor_turns t join public.tutor_threads h on h.user_id=t.user_id and h.id=t.thread_id
    where t.id=target and (p_owner is null or t.user_id=p_owner)
      and not exists(select from public.exam_tutor_turns x where x.id=target);
  if found then
    perform pg_advisory_xact_lock(hashtextextended(actor::text||':tutor:'||checkpoint::text,0));
    pending:=exists(select from public.tutor_turns t where t.user_id=actor and t.thread_id=thread
      and t.id=target and t.status='pending');
  end if;

  if p_token_hash is not null then
    result:=public.tutor_grant_command(p_token_hash,p_command);
  else
    result:=public.tutor_connector_command(p_owner,p_connector_hash,p_grant_operation_id,p_command);
  end if;
  if not pending or result->>'status' is distinct from 'completed' then return result; end if;

  -- Only the optional insertion is recoverable. Authorization or reply errors above
  -- must propagate. An invalid candidate never changes text or the normal receipt.
  begin
    if not lemma_life.tutor_widgets_enabled(actor) or jsonb_typeof(p_widget) is distinct from 'object'
      or jsonb_typeof(p_widget->'id') is distinct from 'string'
      or jsonb_typeof(p_widget->'digest') is distinct from 'string'
      or jsonb_typeof(p_widget->'revision') is distinct from 'number'
      or jsonb_typeof(p_widget->'fallback') is distinct from 'string'
      or (p_widget-array['id','revision','digest','fallback'])<>'{}'::jsonb
      or length(p_widget->>'fallback')+regexp_count(p_widget->>'fallback',U&'[\+010000-\+10FFFF]')>2000
      then return result; end if;
    insert into public.tutor_reply_widgets(user_id,checkpoint_id,thread_id,turn_id,generation,message_id,
      widget_id,revision,digest,fallback)
      select actor,checkpoint,thread,t.id,t.generation,r.id,p.widget_id,p.revision,p.digest,p_widget->>'fallback'
      from public.tutor_turns t
      join public.tutor_replies r on r.user_id=t.user_id and r.turn_id=t.id and r.provenance='connector'
      join public.tutor_attempts a on a.user_id=t.user_id and a.turn_id=t.id and a.generation=t.generation
      join public.widget_grants g on g.user_id=t.user_id and g.placement='tutor' and g.slot=checkpoint::text
      join public.widget_packages p on p.user_id=g.user_id and p.widget_id=g.widget_id and p.digest=g.digest
      join auth.sessions s on s.id=g.session_id and s.user_id=g.user_id
      where t.id=target and t.thread_id=thread and t.user_id=actor and t.status='completed'
        and r.id=(result->>'messageId')::uuid and r.id=(p_command->>'messageId')::uuid
        and t.id=(result->>'turnId')::uuid and t.generation=(p_command->>'generation')::integer
        and a.id=(p_command->>'claimId')::uuid and a.finished_at is not null and a.reason='reply'
        and strpos(r.body,p_widget->>'fallback')>0
        and not exists(select from public.exam_sittings x join public.tutor_threads h
          on h.user_id=x.user_id and h.project_id=x.project_id
          where h.id=thread and h.user_id=actor and x.status='active')
        and not exists(select from public.tutor_message_deletions d where d.user_id=actor
          and d.turn_id=target and d.kind in ('question','reply'))
        and p.widget_id=p_widget->>'id' and p.digest=p_widget->>'digest'
        and p_widget->'revision'=to_jsonb(p.revision)
        and s.oauth_client_id is null and (s.not_after is null or s.not_after>clock_timestamp())
        and g.revoked_at is null and g.expires_ms>extract(epoch from clock_timestamp())*1000
        and g.digest=lemma_life.widget_pin(actor,g.widget_id,g.placement,g.slot)
        and g.signature=lemma_life.widget_sign(g);
  exception when others then
    return result;
  end;
  return result;
end $$;
revoke all on function public.tutor_widget_command(jsonb,jsonb,text,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.tutor_widget_command(jsonb,jsonb,text,uuid,text,uuid) to service_role;

-- A separate read leaves the historical transcript and offline text cache unchanged.
-- Every read rechecks durable membership, original version, pin and owner session.
create function public.tutor_widget_refs(p_checkpoint uuid,p_thread uuid,p_turns uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=lemma_life.first_party_owner();
begin
  if actor is null or not lemma_life.tutor_widgets_enabled(actor) or cardinality(p_turns) not between 1 and 100
    then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('turnId',w.turn_id,'messageId',w.message_id,
      'widgetRef',jsonb_build_object('id',w.widget_id,'revision',w.revision,'digest',w.digest,'fallback',w.fallback))
      order by t.sequence),'[]')
    from public.tutor_reply_widgets w
    join public.tutor_threads h on (h.user_id,h.id,h.checkpoint_id)=(w.user_id,w.thread_id,w.checkpoint_id)
    join public.tutor_turns t on (t.user_id,t.thread_id,t.id,t.generation)=(w.user_id,h.id,w.turn_id,w.generation)
    join public.tutor_replies r on (r.user_id,r.turn_id,r.id)=(w.user_id,t.id,w.message_id)
    join public.widget_packages p on (p.user_id,p.widget_id,p.revision,p.digest)=(w.user_id,w.widget_id,w.revision,w.digest)
    join public.widget_grants g on (g.user_id,g.widget_id,g.digest,g.placement,g.slot)=
      (w.user_id,w.widget_id,w.digest,w.placement,w.slot)
    where (w.user_id,w.checkpoint_id,w.thread_id)=(actor,p_checkpoint,p_thread) and w.turn_id=any(p_turns)
      and not exists(select from public.exam_sittings x where x.user_id=actor and x.project_id=h.project_id and x.status='active')
      and t.status='completed' and r.provenance='connector' and strpos(r.body,w.fallback)>0
      and not exists(select from public.tutor_message_deletions d where d.user_id=w.user_id
        and d.turn_id=w.turn_id and d.kind in ('question','reply'))
      and lemma_life.widget_pin(actor,w.widget_id,w.placement,w.slot)=w.digest
      and lemma_life.widget_live(g));
end $$;
revoke all on function public.tutor_widget_refs(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.tutor_widget_refs(uuid,uuid,uuid[]) to authenticated;
