alter table auth.oauth_clients add column client_name text;
alter table auth.sessions add column created_at timestamptz not null default clock_timestamp();
