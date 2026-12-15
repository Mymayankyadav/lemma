-- Bind an inert field proposal to an active tab and admitted version. Never
-- accept profile, destination, recipient or a storage path from the caller.
create function public.drive_chat_use_binding(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
 p_version text,p_tab text,p_field text,p_frame text default 'top') returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; binding jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 if actor.role not in ('main','workspace') or p_frame is null or length(p_frame)>128 then return null; end if;
 -- Canonical URL equality is checked before this service-only RPC. Refuse
 -- paths, credentials and non-HTTPS origins at the database boundary too.
 if p_frame<>'top' and (p_frame!~'^https://([a-z0-9.-]+|\[[0-9a-f:]+\])(:[0-9]{1,5})?$'
   or p_frame~':(443|0[0-9]+)$'
   or substring(p_frame from ':([0-9]{1,5})$')::integer>65535) then return null; end if;
 select jsonb_build_object('tab_ref',x.ref,'profile',x.payload->'profile','tab_version',x.payload->'tab_version',
   'site',x.payload->'site','frame',p_frame,'field',p_field,'recipient','pending',
   'file_ref',f.ref,'file_version',v.version,'generation',t.generation) into binding
 from lemma_life.drive_task_transient x
 join lemma_life.drive_task_file_versions v on v.task_id=t.id and v.ref=p_version
 join lemma_life.drive_task_files f on f.task_id=t.id and f.id=v.file_id
 where x.task_id=t.id and x.generation=t.generation and x.category='tab' and x.ref=p_tab
  and x.expires>clock_timestamp() and v.admitted is not null and x.current_tab
  and char_length(p_field) between 1 and 128;
 -- Do not copy a previous operation's target or recipient into a new use.
 -- drive_task_request stamps the new opaque recipient before hashing.
 -- The exact field name or fallback id is an inert proposal. The phone
 -- must classify this exact request revision before it becomes actionable.
 if binding is null or lemma_life.drive_proposal_live(t,actor.ref,binding) is not true then return null; end if;
 return binding;
end
$$;
revoke all on function public.drive_chat_use_binding(uuid,uuid,text,integer,integer,text,text,text,text) from public,anon,authenticated;
grant execute on function public.drive_chat_use_binding(uuid,uuid,text,integer,integer,text,text,text,text) to service_role;

-- A workspace manager admits staged bytes. A reviewer checks an already
-- admitted version under a read grant. Neither stage is an owner decision.
create table lemma_life.drive_file_checks (
 version_id uuid not null references lemma_life.drive_task_file_versions(id) on delete cascade,
 stage text not null check(stage in ('admission','review')),
 generation integer not null, actor uuid not null references lemma_life.drive_task_participants(id) on delete cascade,
 decision text not null check(decision in ('accept','reject')), created_at timestamptz not null default clock_timestamp(),
 primary key(version_id,stage,generation)
);
revoke insert, update, delete, truncate on lemma_life.drive_file_checks from anon, authenticated;
alter table lemma_life.drive_file_checks enable row level security;

create function public.drive_chat_file_check(p_owner uuid,p_client uuid,p_task text,p_generation integer,p_epoch integer,
 p_ref text,p_revision integer,p_digest text,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; assigned text;
 item lemma_life.drive_task_file_versions; file_ref text; prior lemma_life.drive_file_checks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
 assigned:=case actor.role when 'workspace' then 'admission' when 'reviewer' then 'review' end;
 if assigned is null or (p_decision is not null and p_decision not in ('accept','reject'))
  or num_nonnulls(p_ref,p_revision,p_digest,p_decision) not in (0,4) then raise exception 'No assigned file check' using errcode='42501'; end if;
 select v.* into item from lemma_life.drive_task_file_versions v
 join lemma_life.drive_task_files f on f.id=v.file_id and f.task_id=t.id
 join lemma_life.drive_task_participants author on author.id=v.offered_by and author.task_id=t.id
 left join lemma_life.drive_file_checks chk on chk.version_id=v.id and chk.stage=assigned and chk.generation=t.generation
 where v.task_id=t.id and v.deleted is null and v.cleanup_claim is null and v.expires>clock_timestamp()
  and author.state='active' and author.id<>actor.id
  and (p_ref is null or (v.ref,v.version,v.sha256)=(p_ref,p_revision,p_digest))
  and (chk.actor is null or (chk.actor=actor.id and chk.decision=p_decision))
  and ((assigned='admission' and v.generation=t.generation and v.admitted is null
    and exists(select 1 from storage.objects o where o.bucket_id='drive-workspace' and o.name=v.staging_path
      and o.metadata->>'size'=v.size::text and o.metadata->>'mimetype'=v.mime))
   or (assigned='review' and v.admitted is not null and f.state='admitted'
    and lemma_life.drive_file_scope_live(t,actor.id,v.id,'read')))
 order by v.staged,v.ref limit 1 for update of v;
 if not found then return null; end if;
 select ref into strict file_ref from lemma_life.drive_task_files where id=item.file_id and task_id=t.id;
 if p_decision is not null then
  insert into lemma_life.drive_file_checks(version_id,stage,generation,actor,decision)
   values(item.id,assigned,t.generation,actor.id,p_decision) on conflict do nothing;
  select * into strict prior from lemma_life.drive_file_checks
   where version_id=item.id and stage=assigned and generation=t.generation;
  if prior.actor<>actor.id or prior.decision<>p_decision then return null; end if;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('stage',assigned,'ref',item.ref,'revision',item.version,
  'file',file_ref,'digest',item.sha256,'decision',p_decision));
end
$$;
revoke all on function public.drive_chat_file_check(uuid,uuid,text,integer,integer,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.drive_chat_file_check(uuid,uuid,text,integer,integer,text,integer,text,text) to service_role;
