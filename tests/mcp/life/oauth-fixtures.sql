-- Disposable stand-ins for the pre-Life Inbox tables and trusted command ledger.
grant service_role to authenticator;
grant usage on schema auth to anon, authenticated, service_role;
create table public.proposals (
  id uuid primary key, user_id uuid not null, kind text not null, status text not null, created_at timestamptz not null
);
create table public.money_proposals (like public.proposals including all);
create table public.app_devices (
  user_id uuid not null references auth.users(id), id uuid not null, label text not null, device_key text not null,
  platform text not null default 'web', last_seen_at timestamptz not null default now(),
  primary key (user_id,id)
);
create schema lemma_receipt_dispatch;
create table public.command_receipts (
  user_id uuid not null references auth.users(id), operation_id uuid not null, resource text not null,
  result jsonb not null, trusted_writer_version smallint, primary key (user_id,operation_id)
);
