-- OS-F11 (Part M, core side): the additive SQL carrier for Claude's questions and the owner's reply.
-- The existing view-step CHECKs (life_browser_events.kind, cobrowse_call_steps.kinds,
-- cobrowse_view_receipts.step_kind, life_device_commands.kind) are closed and are not altered here.
-- A question is therefore registered in its own table, and the owner's reply carries answer_to and the
-- thread's tabs inside the existing owner_message event payload.
set search_path = lemma_life, pg_catalog;
create table cobrowse_owner_questions (
  user_id uuid not null,
  session_id uuid not null,
  id uuid not null,
  attachment_version bigint not null check (attachment_version > 0),
  question text not null check (char_length(question) between 1 and 200),
  choices jsonb not null default '[]' check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) <= 3),
  allow_text boolean not null default false,
  tab_ref text check (char_length(tab_ref) between 1 and 128),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending','answered','no_answer')),
  answer_event_id uuid,
  primary key (user_id,session_id,id),
  foreign key (user_id,session_id) references public.life_browser_sessions(user_id,id) on delete cascade,
  check (expires_at > created_at and expires_at <= created_at + interval '30 minutes'),
  check (jsonb_array_length(choices) > 0 or allow_text),
  check ((state = 'answered') = (answer_event_id is not null))
);
-- One question at a time for an attachment: the chat asks, then waits.
create unique index cobrowse_owner_questions_one_pending on cobrowse_owner_questions(user_id,session_id,attachment_version)
  where state = 'pending';
revoke insert, update, delete, truncate on table cobrowse_owner_questions from anon, authenticated;
revoke all on table cobrowse_owner_questions from public,anon,authenticated,service_role;
reset search_path;

-- The thread's tab list: at most 20 {tab_ref,title,origin,active}, one active, unique refs, HTTPS origins only.
create function lemma_life.cobrowse_valid_tabs(p_tabs jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_tabs) = 'array' and jsonb_array_length(p_tabs) <= 20
    and not exists (
      select 1 from jsonb_array_elements(p_tabs) t
      where jsonb_typeof(t) is distinct from 'object' or t - array['tab_ref','title','origin','active'] <> '{}'::jsonb
        or jsonb_typeof(t->'tab_ref') is distinct from 'string' or char_length(t->>'tab_ref') not between 1 and 128
        or jsonb_typeof(t->'title') is distinct from 'string' or char_length(t->>'title') > 200
        or jsonb_typeof(t->'origin') is distinct from 'string' or (t->>'origin') !~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:[1-9][0-9]{0,4})?$'
        or jsonb_typeof(t->'active') is distinct from 'boolean')
    and (select count(distinct t->>'tab_ref') from jsonb_array_elements(p_tabs) t) = jsonb_array_length(p_tabs)
    and (select count(*) from jsonb_array_elements(p_tabs) t where t->'active' = 'true'::jsonb) <= 1
$$;
revoke all on function lemma_life.cobrowse_valid_tabs(jsonb) from public,anon,authenticated,service_role;

-- Authorize one question through the attached Watch or Live chat and record its identity, session,
-- attachment, deadline and answer state in one transaction.
create function public.life_cobrowse_open_question(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_session uuid,p_id uuid,p_question text,p_choices jsonb,p_allow_text boolean,p_expires_in integer,
  p_tab_ref text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  now_at timestamptz := clock_timestamp();
  blocked text;
begin
  perform lemma_life.cobrowse_provenance('mcp','browser_act','Ask the owner one question');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if p_session is null or p_request_key is null or p_id is null or p_allow_text is null
    or char_length(p_question) not between 1 and 200 or jsonb_typeof(p_choices) is distinct from 'array'
    or jsonb_array_length(p_choices) > 3 or (jsonb_array_length(p_choices) = 0 and not p_allow_text)
    or p_expires_in is null or p_expires_in not between 1 and 1800
    or (p_tab_ref is not null and char_length(p_tab_ref) not between 1 and 128)
    or exists (select 1 from jsonb_array_elements(p_choices) c
      where jsonb_typeof(c) is distinct from 'object' or c - array['id','label'] <> '{}'::jsonb
        or jsonb_typeof(c->'id') is distinct from 'string' or char_length(c->>'id') not between 1 and 64
        or jsonb_typeof(c->'label') is distinct from 'string' or char_length(c->>'label') not between 1 and 40)
    or (select count(distinct c->>'id') from jsonb_array_elements(p_choices) c) <> jsonb_array_length(p_choices)
    or (select count(distinct c->>'label') from jsonb_array_elements(p_choices) c) <> jsonb_array_length(p_choices) then
    raise exception 'Invalid owner question' using errcode = '22023';
  end if;
  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session);
  end if;
  if binding.session_id is null then blocked := 'denied';
  elsif exists (select 1 from lemma_life.cobrowse_owner_questions q where (q.user_id,q.session_id,q.attachment_version,q.state)
    = (p_owner,p_session,binding.attachment_version,'pending') and q.expires_at > now_at) then blocked := 'refused';
  end if;
  if blocked is not null then
    if actor.id is not null then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,coalesce(binding.scope,'life.browser'),binding.grant_id,'browser_act','act',blocked,p_session);
    end if;
    return jsonb_build_object('code',blocked);
  end if;
  -- An ignored question past its deadline is closed before the next one is asked.
  update lemma_life.cobrowse_owner_questions q set state = 'no_answer'
    where (q.user_id,q.session_id,q.attachment_version,q.state) = (p_owner,p_session,binding.attachment_version,'pending');
  insert into lemma_life.cobrowse_owner_questions(user_id,session_id,id,attachment_version,question,choices,allow_text,tab_ref,created_at,expires_at)
    values (p_owner,p_session,p_id,binding.attachment_version,p_question,p_choices,p_allow_text,p_tab_ref,now_at,
      now_at + p_expires_in * interval '1 second');
  perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_act','act','done',p_session);
  return jsonb_build_object('value',jsonb_build_object('question_id',p_id,'state','pending','expires_in',p_expires_in));
end
$$;
revoke all on function public.life_cobrowse_open_question(uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,jsonb,boolean,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_open_question(uuid,uuid,uuid,bigint,uuid,uuid,uuid,text,jsonb,boolean,integer,text) to service_role;

-- Replaces function: public.life_cobrowse_record_owner_message (same signature). The signed message keeps
-- its text and capture_ids and may carry answer_to (the id of this attachment's pending question, answered
-- by a choice label or, when allowed, by text) and tabs (the thread's tab list). A late, replayed,
-- mismatched or out-of-choice answer is refused and changes nothing.
create or replace function public.life_cobrowse_record_owner_message(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_id uuid,p_payload jsonb,p_result_sha256 bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ref text;
  previous_digest bytea;
  question lemma_life.cobrowse_owner_questions;
begin
  perform lemma_life.cobrowse_provenance('phone','owner_message','Send message to attached chat');
  if current_setting('role',true) is distinct from 'service_role' or p_attachment_version is null
    or p_id is null or octet_length(p_result_sha256) is distinct from 32 then return false; end if;

  perform 1 from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where (d.generation,d.attachment_version,d.key_id) = (p_generation,p_attachment_version,p_key);
  if not found then return false; end if;

  if not exists (
    select 1 from lemma_life.browser_bindings b
    join public.life_clients c on (c.user_id,c.id) = (b.user_id,b.client_id)
    join auth.sessions a on (a.user_id,a.oauth_client_id) = (c.user_id,c.oauth_client_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,p_session,p_attachment_version)
      and (a.not_after is null or a.not_after > clock_timestamp())
      and (lemma_life.cobrowse_attached_binding(p_owner,c.id,c.oauth_client_id,a.id,p_session)).attachment_version = p_attachment_version
  ) then return false; end if;

  if jsonb_typeof(p_payload) is distinct from 'object'
    or p_payload - array['text','capture_ids','answer_to','tabs'] <> '{}'::jsonb
    or jsonb_typeof(p_payload->'text') is distinct from 'string' or char_length(p_payload->>'text') not between 1 and 2000
    or jsonb_typeof(p_payload->'capture_ids') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_payload->'capture_ids') > 4 or pg_column_size(p_payload) > 8192
    or octet_length(p_payload::text) > 8192 then return false; end if;
  if p_payload ? 'tabs' and not lemma_life.cobrowse_valid_tabs(p_payload->'tabs') then return false; end if;
  if p_payload ? 'answer_to' and (jsonb_typeof(p_payload->'answer_to') is distinct from 'string'
    or pg_input_is_valid(p_payload->>'answer_to','uuid') is not true
    or (p_payload->>'answer_to') <> ((p_payload->>'answer_to')::uuid)::text) then return false; end if;

  select r.upload_sha256 into previous_digest from lemma_life.cobrowse_owner_message_receipts r
    where (r.user_id,r.session_id,r.event_id) = (p_owner,p_session,p_id);
  if found then return previous_digest = p_result_sha256; end if;
  if exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.id) = (p_owner,p_session,p_id))
    then return false; end if;

  for ref in select jsonb_array_elements_text(p_payload->'capture_ids') loop
    if pg_input_is_valid(ref,'uuid') is not true then return false; end if;
    if ref <> (ref::uuid)::text then return false; end if;
    perform 1 from public.life_owner_captures c where (c.owner_id,c.session_id,c.id) = (p_owner,p_session,ref::uuid)
      and (c.pinned or c.expires_at > clock_timestamp()) for share;
    if not found then return false; end if;
  end loop;

  if p_payload ? 'answer_to' then
    select * into question from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.id) = (p_owner,p_session,(p_payload->>'answer_to')::uuid) for update;
    -- The question must belong to this attachment, still be pending and unexpired, and the reply must be
    -- one of its choices or, when it allows, free text.
    if not found or question.attachment_version <> p_attachment_version or question.state <> 'pending'
      or question.expires_at <= clock_timestamp()
      or not (exists (select 1 from jsonb_array_elements(question.choices) c where c->>'label' = p_payload->>'text')
        or question.allow_text) then return false; end if;
  end if;

  insert into public.life_browser_events(user_id,session_id,id,kind,payload)
    values (p_owner,p_session,p_id,'owner_message',p_payload);
  insert into lemma_life.cobrowse_owner_message_receipts(user_id,session_id,event_id,upload_sha256)
    values (p_owner,p_session,p_id,p_result_sha256);
  if p_payload ? 'answer_to' then
    update lemma_life.cobrowse_owner_questions q set state = 'answered',answer_event_id = p_id
      where (q.user_id,q.session_id,q.id) = (p_owner,p_session,(p_payload->>'answer_to')::uuid);
  end if;
  return true;
end
$$;

-- Replaces function: public.life_browser_next (same signature). Owner messages now carry answer_to and tabs.
-- A question which expired or was ignored is reported once, to the audited next call, as
-- {kind:'owner_question',answer_to,answer:'no answer'}: it is never turned into an owner message.
create or replace function public.life_browser_next(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_session uuid,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  messages jsonb;
  final_seq bigint;
  unanswered lemma_life.cobrowse_owner_questions;
begin
  perform lemma_life.cobrowse_provenance('mcp','browser_read','Read browser owner messages');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_session is not null and p_request_key is not null and p_wait_ms between 1000 and 25000) is not true then
    raise exception 'Invalid owner message read' using errcode = '22023';
  end if;

  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session,true);
  end if;
  if binding.session_id is not null then
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',e.id,'seq',e.seq,'text',e.payload->'text',
      'capture_ids',e.payload->'capture_ids','answer_to',e.payload->'answer_to','tabs',e.payload->'tabs',
      'created_at',e.created_at)) order by e.seq),max(e.seq)
      into messages,final_seq
      from (
        select event.id,event.seq,event.payload,event.created_at from public.life_browser_events event
        where (event.user_id,event.session_id,event.kind) = (p_owner,p_session,'owner_message')
          and event.seq > coalesce((select c.last_seq from lemma_life.browser_owner_message_cursors c
            where (c.user_id,c.session_id,c.attachment_version) = (p_owner,p_session,binding.attachment_version)),0)
        order by event.seq limit 20
      ) e;
    if final_seq is not null then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','done',p_session);
      insert into lemma_life.browser_owner_message_cursors (user_id,session_id,attachment_version,last_seq)
        values (p_owner,p_session,binding.attachment_version,final_seq)
        on conflict (user_id,session_id,attachment_version) do update set last_seq = excluded.last_seq;
      return jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
        'payload',jsonb_build_object('kind','owner_messages','messages',messages)));
    end if;
    -- No owner message is waiting. Report one unanswered question, once.
    select * into unanswered from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.attachment_version) = (p_owner,p_session,binding.attachment_version)
        and q.state = 'pending' and q.expires_at <= clock_timestamp()
      order by q.created_at,q.id limit 1 for update;
    if found then
      update lemma_life.cobrowse_owner_questions q set state = 'no_answer'
        where (q.user_id,q.session_id,q.id) = (p_owner,p_session,unanswered.id);
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','done',p_session);
      return jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
        'payload',jsonb_build_object('kind','owner_question','answer_to',unanswered.id,'answer','no answer')));
    end if;
  end if;
  return public.life_browser_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
    'browser_read','next',p_session,'{}'::jsonb,p_wait_ms);
end
$$;
