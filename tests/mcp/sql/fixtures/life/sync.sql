-- A Vault-shaped test double. The worker's role still goes through the production RPC.
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, created_at timestamptz default now());
create view vault.decrypted_secrets as select id,name,secret as decrypted_secret,created_at from vault.secrets;
create function vault.create_secret(value text,label text,description text)
returns uuid language sql as $$
  insert into vault.secrets(name,secret) values (label,value) returning id
$$;
create function vault.update_secret(secret_id uuid,value text)
returns void language sql as $$
  update vault.secrets set secret=value where id=secret_id
$$;
