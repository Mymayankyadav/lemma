alter table public.memories add column source_label text not null default 'Saved in Lemma';
grant select (source_label) on public.memories to authenticated;

-- One owner decision records both the saved memory and the proposal disposition.
create function public.life_decide_memory_proposal(p_id uuid,p_keep boolean,p_title text default null,p_body text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  proposal public.life_proposals;
  decision text := case when p_keep then 'approved' else 'rejected' end;
begin
  if owner_id is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if p_keep is null then raise exception 'Memory decision required' using errcode = '22023'; end if;
  select * into proposal from public.life_proposals
    where (user_id,id,kind) = (owner_id,p_id,'memory') for update;
  if not found then raise exception 'Memory proposal not found' using errcode = 'P0002'; end if;
  if proposal.status = decision then return true; end if;
  if proposal.status <> 'pending' then
    raise exception 'Memory proposal already decided' using errcode = '22023';
  end if;
  if p_keep then
    insert into public.memories(user_id,title,body,source_label)
    values (owner_id,
      btrim(coalesce(p_title,left(proposal.title,160))),
      btrim(coalesce(p_body,case when jsonb_typeof(proposal.payload->'body') = 'string'
        then nullif(left(btrim(proposal.payload->>'body'),8000),'') end,proposal.title)),
      case when proposal.payload->>'source' = 'From browsing' then 'From browsing' else 'Saved from a proposal' end);
  end if;
  update public.life_proposals set status = decision, decided_at = statement_timestamp()
    where (user_id,id) = (owner_id,p_id);
  return true;
end
$$;

revoke all on function public.life_decide_memory_proposal(uuid,boolean,text,text) from public, anon, authenticated, service_role;
grant execute on function public.life_decide_memory_proposal(uuid,boolean,text,text) to authenticated;
