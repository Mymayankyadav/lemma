-- Keep old capture keys replayable while new text keys compare the exact submitted text.
create or replace function lemma_life.submit_capture(p_hash text,p_id uuid,p_kind text,p_content text,p_filename text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  credential public.life_capture_tokens;
  previous public.life_proposals;
  file_data bytea;
  capture_title text;
  capture_payload jsonb;
  legacy_text text;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into credential from public.life_capture_tokens
    where token_hash = pg_catalog.decode(p_hash,'hex') for update;
  if not found or credential.revoked_at is not null or credential.expires_at <= pg_catalog.clock_timestamp() then
    return null;
  end if;
  if p_id is null or p_content is null or p_kind is null or p_kind not in ('text','text_verbatim','url','file')
     or (p_filename is not null) <> (p_kind = 'file') then
    raise exception 'Invalid capture' using errcode = '22023';
  end if;
  case p_kind
    when 'text','text_verbatim' then
      if p_kind = 'text_verbatim' then
        -- ECMAScript String.trim() was the old Edge writer's comparison rule.
        legacy_text := pg_catalog.btrim(p_content,
          U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
        if legacy_text = '' then raise exception 'Capture text is empty' using errcode = '22023'; end if;
        capture_title := pg_catalog.left(legacy_text,120);
      else
        if pg_catalog.char_length(pg_catalog.btrim(p_content)) not between 1 and 8000 then
          raise exception 'Capture text is empty or too long' using errcode = '22023';
        end if;
        capture_title := pg_catalog.left(pg_catalog.btrim(p_content),120);
      end if;
      capture_payload := pg_catalog.jsonb_build_object('type','text','text',p_content);
    when 'url' then
      if pg_catalog.char_length(p_content) > 2048
         or p_content !~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' then
        raise exception 'Invalid capture URL' using errcode = '22023';
      end if;
      capture_title := pg_catalog.left(p_content,120);
      capture_payload := pg_catalog.jsonb_build_object('type','url','url',p_content);
    when 'file' then
      if pg_catalog.char_length(pg_catalog.btrim(p_filename)) not between 1 and 200
         or p_filename ~ '[[:cntrl:]/\\]' or octet_length(p_content) > 1398104 then
        raise exception 'Invalid capture file' using errcode = '22023';
      end if;
      file_data := pg_catalog.decode(p_content,'base64');
      if octet_length(file_data) not between 1 and 1048576 then
        raise exception 'Capture file exceeds the size limit' using errcode = '22023';
      end if;
      capture_title := p_filename;
      capture_payload := pg_catalog.jsonb_build_object('type','file','name',p_filename,'bytes',octet_length(file_data));
  end case;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(credential.user_id::text || ':capture-inbox',0));
  select * into previous from public.life_proposals where (user_id,id) = (credential.user_id,p_id);
  -- Only unversioned captures used the old writer's trimmed payload.
  if p_kind = 'text_verbatim' and previous.kind = 'capture'
     and previous.payload = pg_catalog.jsonb_build_object('type','text','text',legacy_text) then
    capture_payload := previous.payload;
  elsif p_kind = 'text_verbatim' and pg_catalog.char_length(p_content) > 8000 then
    raise exception 'Text exceeds 8,000 characters' using errcode = '22001';
  end if;
  if found then
    if p_kind in ('text','text_verbatim') and previous.payload @> '{"verbatim":true}'::jsonb then
      capture_payload := capture_payload || '{"verbatim":true}'::jsonb;
    end if;
    if previous.kind <> 'capture' or previous.payload <> capture_payload
        or (p_kind = 'file' and not exists (select 1 from lemma_life.capture_files
          where (user_id,proposal_id) = (credential.user_id,p_id) and file_bytes = file_data)) then
      raise exception 'Capture request id was already used' using errcode = '23505';
    end if;
  else
    if (select count(*) from public.life_proposals where user_id = credential.user_id
        and kind = 'capture' and status = 'pending') >= 100 then
      raise exception 'Clear pending captures before sending more' using errcode = '54000';
    end if;
    if p_kind = 'text_verbatim' then
      capture_payload := capture_payload || '{"verbatim":true}'::jsonb;
    end if;
    insert into public.life_proposals(user_id,id,kind,title,payload)
      values (credential.user_id,p_id,'capture',capture_title,capture_payload);
    if file_data is not null then
      insert into lemma_life.capture_files(user_id,proposal_id,file_bytes)
        values (credential.user_id,p_id,file_data);
    end if;
  end if;
  update public.life_capture_tokens set last_used_at = pg_catalog.clock_timestamp()
    where (user_id,id) = (credential.user_id,credential.id);
  return pg_catalog.jsonb_build_object('id',p_id);
end
$$;
