-- OS-L35: reader sharing is a book-scoped grant on the current study connector.
-- Credentials, claim leases and movement events have no direct client API.
create table public.reader_handoffs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null,
  grant_hash text not null check (grant_hash ~ '^[a-f0-9]{64}$'),
  connector_hash text not null check (connector_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  connected_at timestamptz,
  revoked_at timestamptz,
  section_id uuid,
  last_move_no bigint not null default 0,
  unique (user_id,id),
  unique (user_id,grant_hash),
  foreign key (user_id,source_id) references public.sources(user_id,id) on delete cascade
);
create index reader_handoffs_book on public.reader_handoffs(user_id,source_id,created_at desc);

create table public.reader_connector_claims (
  user_id uuid not null,
  turn_id uuid not null,
  handoff_id uuid not null,
  claim_id uuid not null,
  generation integer not null check (generation>0),
  expires_at timestamptz not null,
  primary key (user_id,turn_id),
  foreign key (user_id,turn_id) references public.reader_turns(user_id,id) on delete cascade,
  foreign key (user_id,handoff_id) references public.reader_handoffs(user_id,id) on delete cascade
);

create table public.reader_connector_moves (
  no bigint generated always as identity primary key,
  user_id uuid not null,
  handoff_id uuid not null,
  section_id uuid not null,
  layer text not null,
  foreign key (user_id,handoff_id) references public.reader_handoffs(user_id,id) on delete cascade,
  foreign key (user_id,section_id) references public.reader_sections(user_id,id) on delete cascade
);
create index reader_connector_moves_handoff on public.reader_connector_moves(user_id,handoff_id,no);

alter table public.reader_turns
  add column requested_at timestamptz not null default statement_timestamp(),
  add column request_kind text not null default 'question' check (request_kind in ('question','explain','example','visualise','quiz'));

-- Undo restores every current column from a journal snapshot. Snapshots written
-- before this migration lack these fields, so their explicit NULLs need the
-- same defaults as a new app question. Preserve metadata already in a snapshot.
create function public.reader_turn_restore_defaults() returns trigger
language plpgsql set search_path='' as $restore$
begin
  new.requested_at:=coalesce(new.requested_at,statement_timestamp());
  new.request_kind:=coalesce(new.request_kind,'question');
  return new;
end
$restore$;
create trigger reader_turn_restore_defaults before insert on public.reader_turns
  for each row execute function public.reader_turn_restore_defaults();

create index reader_turns_pending_order on public.reader_turns(user_id,source_id,requested_at,id)
  where state in ('waiting','claimed');

alter table public.reader_handoffs enable row level security;
alter table public.reader_connector_claims enable row level security;
alter table public.reader_connector_moves enable row level security;
revoke all on public.reader_handoffs,public.reader_connector_claims,public.reader_connector_moves from public,anon,authenticated;

create function public.reader_handoff_code(p_secret text,p_operation_id uuid) returns text
language plpgsql immutable strict set search_path='' as $code$
declare hex text;
begin
  hex:=encode(extensions.hmac(convert_to('lemma:reader-code:v1:'||p_operation_id,'UTF8'),
    convert_to(p_secret,'UTF8'),'sha256'),'hex');
  return upper(substr(hex,1,8)||'-'||substr(hex,9,8));
end
$code$;

create function public.reader_handoff_verifier(p_secret text,p_code text) returns text
language plpgsql immutable strict set search_path='' as $verifier$
begin
  return encode(sha256(convert_to(encode(extensions.hmac(convert_to('lemma:reader-connector:v1:'||upper(p_code),'UTF8'),
    convert_to(p_secret,'UTF8'),'sha256'),'hex'),'UTF8')),'hex');
end
$verifier$;

create function public.reader_connector_enabled(p_owner uuid) returns boolean
language sql stable set search_path='' as $enabled$
  select p_owner is not null and public.lemma_flag(p_owner,'reader') and not exists (
    select 1 from public.account_deletion_requests where user_id=p_owner
  )
$enabled$;

-- Serialize handoff commands independently of settings and domain rows. The
-- connector reconfirms the credential after domain work to match the source
-- deletion/telemetry lock order and roll back if rotation won the race.
create function public.reader_handoff_lock(p_owner uuid) returns void
language sql strict set search_path='' as $lock$
  select pg_advisory_xact_lock(hashtextextended('lemma:reader-handoff:v1:'||p_owner,0))
$lock$;

create function public.reader_connector_secret(p_owner uuid,p_hash text,p_confirm boolean default false) returns text
language plpgsql set search_path='' as $secret$
declare secret text;
begin
  if current_setting('role',true) is distinct from 'service_role' or not public.reader_connector_enabled(p_owner) then
    raise exception 'Reader unavailable' using errcode='42501';
  end if;
  if p_confirm then
    select s.connector_secret into secret from public.settings s
      where s.user_id=p_owner and encode(sha256(convert_to(s.connector_secret,'UTF8')),'hex')=p_hash for share;
  else
    perform public.reader_handoff_lock(p_owner);
    select s.connector_secret into secret from public.settings s
      where s.user_id=p_owner and encode(sha256(convert_to(s.connector_secret,'UTF8')),'hex')=p_hash;
  end if;
  if not found or not public.reader_connector_enabled(p_owner) then
    raise exception 'Reader unavailable' using errcode='42501';
  end if;
  return secret;
end
$secret$;

create function public.reader_active_handoff(p_owner uuid,p_secret text,p_code text) returns public.reader_handoffs
language plpgsql set search_path='' as $active$
declare handoff public.reader_handoffs%rowtype;
begin
  if p_code is null or p_code !~* '^[a-f0-9]{8}-[a-f0-9]{8}$' then
    raise exception 'Reader handoff unavailable' using errcode='42501';
  end if;
  select h.* into handoff from public.reader_handoffs h
    join public.sources s on (s.user_id,s.id)=(h.user_id,h.source_id)
    join public.projects p on (p.user_id,p.id)=(s.user_id,s.project_id)
    where h.user_id=p_owner and h.grant_hash=public.reader_handoff_verifier(p_secret,p_code)
      and p.status<>'archived' and not p.system;
  if not found or handoff.revoked_at is not null or handoff.expires_at<=clock_timestamp() then
    raise exception 'Reader handoff unavailable' using errcode='42501';
  end if;
  return handoff;
end
$active$;

create function public.reader_handoff_state(p_handoff public.reader_handoffs) returns jsonb
language sql stable set search_path='' as $state$
  select jsonb_build_object('id',p_handoff.id,'sourceId',p_handoff.source_id,
    'state',case when p_handoff.revoked_at is not null then 'stopped'
      when p_handoff.expires_at<=statement_timestamp() then 'expired'
      when p_handoff.connected_at is null then 'waiting' else 'listening' end,
    'sectionId',p_handoff.section_id,'expiresAt',p_handoff.expires_at)
$state$;

-- OS-L36 calls this RPC as the signed-in app. It never sends the connector
-- secret or a verifier. A start replay regenerates the code only for its grant.
create function public.reader_handoff_command(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $app$
declare
  owner_id uuid:=auth.uid();
  operation text:=p->>'operation';
  op_id uuid;
  book_id uuid;
  handoff_id uuid;
  secret text;
  code text;
  result jsonb;
  handoff public.reader_handoffs%rowtype;
begin
  if current_setting('role',true) is distinct from 'authenticated' or owner_id is null then
    raise exception 'Reader unavailable' using errcode='42501';
  end if;
  if jsonb_typeof(p) is distinct from 'object' or coalesce(operation,'') not in ('start','status','stop') then
    raise exception 'Use start, status or stop' using errcode='22023';
  end if;
  if operation<>'stop' and not public.reader_connector_enabled(owner_id) then
    raise exception 'Reader unavailable' using errcode='42501';
  end if;
  if operation<>'status' then perform public.reader_handoff_lock(owner_id); end if;
  if operation='start' then
    book_id:=(p->>'sourceId')::uuid;
    if not exists(select 1 from public.reader_sections s join public.sources b on b.user_id=s.user_id and b.id=s.source_id
        join public.projects project on project.user_id=b.user_id and project.id=b.project_id
        where s.user_id=owner_id and s.source_id=book_id and s.active and project.status<>'archived' and not project.system) then
      raise exception 'Reader book unavailable' using errcode='42501';
    end if;
    select s.connector_secret into secret from public.settings s where s.user_id=owner_id;
    if secret is null or secret !~* '^[a-f0-9]{48}$' then
      raise exception 'Set up the study connector before sharing a book' using errcode='22023';
    end if;
  else
    handoff_id:=(p->>'id')::uuid;
    select * into handoff from public.reader_handoffs h where h.user_id=owner_id and h.id=handoff_id;
    if not found then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
    if operation='status' then
      if not exists(select 1 from public.settings s where s.user_id=owner_id
        and encode(sha256(convert_to(s.connector_secret,'UTF8')),'hex')=handoff.connector_hash) then
        handoff.revoked_at:=clock_timestamp();
      end if;
      return public.reader_handoff_state(handoff);
    end if;
  end if;
  op_id:=(p->>'operationId')::uuid;
  result:=public.lemma_trusted_receipt_begin(owner_id,op_id,'reader_handoffs',p);
  if result is not null then
    if operation='start' and result->>'status' is distinct from 'conflict' then
      code:=public.reader_handoff_code(secret,op_id);
      select * into handoff from public.reader_handoffs h where h.user_id=owner_id and h.id=(result->>'id')::uuid;
      if not found or handoff.grant_hash is distinct from public.reader_handoff_verifier(secret,code) then
        raise exception 'Reader handoff unavailable' using errcode='42501';
      end if;
      perform 1 from public.settings s where s.user_id=owner_id and s.connector_secret=secret for share;
      if not found then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
      return case when handoff.revoked_at is null and handoff.expires_at>clock_timestamp()
        then result||jsonb_build_object('code',code) else public.reader_handoff_state(handoff) end;
    end if;
    return result;
  end if;
  if operation='start' then
    perform 1 from public.sources s where (s.user_id,s.id)=(owner_id,book_id) for key share;
    if not found then raise exception 'Reader book unavailable' using errcode='42501'; end if;
    code:=public.reader_handoff_code(secret,op_id);
    update public.reader_handoffs h set revoked_at=clock_timestamp() where h.user_id=owner_id
      and h.source_id=book_id and h.revoked_at is null and h.expires_at>clock_timestamp();
    insert into public.reader_handoffs(user_id,source_id,grant_hash,connector_hash,expires_at,section_id)
      values(owner_id,book_id,public.reader_handoff_verifier(secret,code),encode(sha256(convert_to(secret,'UTF8')),'hex'),
        clock_timestamp()+interval '10 minutes',
        (select r.section_id from public.reader_positions r where r.user_id=owner_id and r.source_id=book_id))
      returning * into handoff;
    perform 1 from public.settings s where s.user_id=owner_id and s.connector_secret=secret for share;
    if not found then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
  elsif handoff.revoked_at is null then
    update public.reader_handoffs h set revoked_at=clock_timestamp() where h.id=handoff.id returning * into handoff;
    if not found then raise exception 'Reader handoff unavailable' using errcode='42501'; end if;
  end if;
  result:=public.lemma_trusted_receipt_finish(owner_id,op_id,'reader_handoffs',p,public.reader_handoff_state(handoff));
  return case when operation='start' then result||jsonb_build_object('code',code) else result end;
end
$app$;

-- Moving within the same section or scrolling an anchor does not wake the chat.
create function public.reader_connector_record_move() returns trigger
language plpgsql security definer set search_path='' as $move$
begin
  if new.section_id is null or (tg_op='UPDATE' and new.section_id is not distinct from old.section_id) then
    return new;
  end if;
  insert into public.reader_connector_moves(user_id,handoff_id,section_id,layer)
    select h.user_id,h.id,new.section_id,new.layer from public.reader_handoffs h
    where h.user_id=new.user_id and h.source_id=new.source_id and h.revoked_at is null
      and h.expires_at>clock_timestamp();
  return new;
end
$move$;
create trigger reader_connector_move after insert or update on public.reader_positions
  for each row execute function public.reader_connector_record_move();

revoke all on function public.reader_handoff_code(text,uuid),public.reader_handoff_verifier(text,text),
  public.reader_connector_enabled(uuid),public.reader_handoff_lock(uuid),public.reader_connector_secret(uuid,text,boolean),
  public.reader_active_handoff(uuid,text,text),public.reader_handoff_state(public.reader_handoffs),
  public.reader_connector_record_move(),public.reader_turn_restore_defaults() from public,anon,authenticated,service_role;
revoke all on function public.reader_handoff_command(jsonb) from public,anon,service_role;
grant execute on function public.reader_handoff_command(jsonb) to authenticated;
