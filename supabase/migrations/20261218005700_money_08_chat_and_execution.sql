create table public.money_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  token_hash text unique check (token_hash ~ '^[a-f0-9]{64}$'),
  oauth_client_id text check (char_length(oauth_client_id) between 1 and 128),
  scopes text[] not null check (
    cardinality(scopes) between 1 and 8 and scopes <@ array['money.context.basic','money.context.balances',
      'money.context.supplies','money.context.investments','money.query.entries','money.evaluate','money.record','money.propose']),
  purposes text[] not null check (
    cardinality(purposes) between 1 and 6 and purposes <@ array['purchase','meal','transport','investment','review','general']),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  check ((token_hash is null) <> (oauth_client_id is null)),
  check (expires_at between created_at and created_at+interval '30 days')
);
create index money_grants_oauth_client on public.money_grants(user_id,oauth_client_id,expires_at) where revoked_at is null;
alter table public.money_grants enable row level security;
revoke all on public.money_grants from public, anon, authenticated;

create table public.money_grant_uses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid not null,
  tool text not null,
  purpose text,
  arguments_sha256 text not null check (arguments_sha256 ~ '^[a-f0-9]{64}$'),
  result_sha256 text not null check (result_sha256 ~ '^[a-f0-9]{64}$'),
  summary text not null check (char_length(summary)<=200),
  row_count integer not null default 0 check (row_count between 0 and 50),
  elapsed_ms integer not null default 0 check (elapsed_ms>=0),
  created_at timestamptz not null default now(),
  foreign key(user_id,grant_id) references public.money_grants(user_id,id) deferrable
);
create index money_grant_uses_recent on public.money_grant_uses(user_id,grant_id,created_at desc,id desc);
alter table public.money_grant_uses enable row level security;
revoke all on public.money_grant_uses from public, anon, authenticated;

create table public.money_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  proposal_no bigint generated always as identity,
  kind text not null check (kind in ('categorise','rule','envelope','series_confirm','merge_counterparty',
    'goal','targets','plan','supply_item','reconcile_explain')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  patch jsonb not null check (jsonb_typeof(patch)='object'),
  reason text not null check (char_length(reason)<=600),
  citations jsonb not null default '[]' check (jsonb_typeof(citations)='array' and jsonb_array_length(citations)<=12),
  effects text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','accepted','rejected','withdrawn','superseded','expired')),
  snapshot_hash text not null,
  grant_id uuid,
  created_by_client text check (created_by_client in ('chatgpt','claude','other')),
  expires_at timestamptz not null,
  decided_at timestamptz,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,proposal_no),
  foreign key(user_id,grant_id) references public.money_grants(user_id,id) deferrable
);
create index money_proposals_inbox on public.money_proposals(user_id,created_at desc,id desc) where status='pending';
alter table public.money_proposals enable row level security;
revoke insert, update, delete, truncate on public.money_proposals from anon, authenticated;

create table public.money_payees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  vpa text not null check (vpa ~ '^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,60}$'),
  source text not null check (source in ('saved','scanned_qr')),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id)
);
create unique index money_payees_owner_vpa on public.money_payees(user_id,lower(vpa));
alter table public.money_payees enable row level security;
revoke insert, update, delete, truncate on public.money_payees from anon, authenticated;

create table public.money_mandates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decision_id uuid not null,
  snapshot_watermark text not null,
  intent jsonb not null check (jsonb_typeof(intent)='object'),
  cart jsonb not null check (jsonb_typeof(cart)='object'),
  cart_hash text not null check (cart_hash ~ '^[a-f0-9]{64}$'),
  approved_at timestamptz not null default now(),
  approval_method text not null check (approval_method in ('in_app_confirm','app_lock')),
  valid_until timestamptz not null,
  status text not null default 'active' check (status in ('active','used','expired','cancelled')),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key(user_id,decision_id) references public.money_decisions(user_id,id) deferrable
);
alter table public.money_mandates enable row level security;
revoke insert, update, delete, truncate on public.money_mandates from anon, authenticated;

create table public.money_executions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mandate_id uuid not null,
  leg_index integer not null default 0 check (leg_index>=0),
  channel text not null check (channel in ('upi_intent','kite_basket','manual')),
  reference text not null check (char_length(reference) between 1 and 32),
  status text not null default 'prepared' check (status in ('prepared','handed_off','observed','reconciled','mismatch','expired','cancelled')),
  handed_off_at timestamptz,
  observed_at timestamptz,
  reconciled_at timestamptz,
  evidence_link_ids uuid[] not null default '{}',
  mismatch jsonb,
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,mandate_id,leg_index),
  unique(user_id,reference),
  foreign key(user_id,mandate_id) references public.money_mandates(user_id,id) deferrable
);
alter table public.money_executions enable row level security;
revoke insert, update, delete, truncate on public.money_executions from anon, authenticated;
alter table public.money_snapshots add foreign key(user_id,grant_id)
  references public.money_grants(user_id,id) deferrable;

do $policies$
declare t text;
begin
  foreach t in array array['money_proposals','money_payees','money_mandates','money_executions'] loop
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy money_owner_select on public.%I for select to authenticated using
      (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()))',t);
  end loop;
end
$policies$;

insert into public.money_command_resources(resource,operations) values
  ('money_grants',array['create','revoke','revoke_all']),
  ('money_proposals',array['create','approve','accept','reject','withdraw']),
  ('money_payees',array['create']),
  ('money_executions',array['prepare','handoff','cancel','observe','reconcile']);

create function lemma_money.connections(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',g.id,'version',g.version,'label',g.label,'scopes',g.scopes,'purposes',g.purposes,
    'expiresAt',g.expires_at,'revokedAt',g.revoked_at,'lastUsedAt',g.last_used_at)
    order by g.created_at desc,g.id desc),'[]'::jsonb)
  from (select * from public.money_grants where user_id=p_owner order by created_at desc,id desc limit 50) g;
$$;
revoke all on function lemma_money.connections(uuid) from public, anon, authenticated, service_role;

create function public.money_grant_audit(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid:=lemma_money.owner();
begin
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'at',u.created_at,'tool',u.tool,'purpose',coalesce(u.purpose,'general'),'summary',u.summary)
    order by u.created_at desc,u.id desc) from (
      select * from public.money_grant_uses where user_id=owner_id and grant_id=p_id
      order by created_at desc,id desc limit 50
    ) u),'[]'::jsonb);
end;
$$;
revoke all on function public.money_grant_audit(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_grant_audit(uuid) to authenticated;

create view public.inbox_items_v with (security_invoker=true) as
  select p.id,p.user_id,'study'::text as domain,p.kind,p.status,p.created_at,pg_catalog.to_jsonb(p)-'user_id' as item
    from public.proposals p
  union all
  select p.id,p.user_id,'money'::text,p.kind,p.status,p.created_at,pg_catalog.to_jsonb(p)-'user_id'
    from public.money_proposals p;
grant select on public.inbox_items_v to authenticated;
