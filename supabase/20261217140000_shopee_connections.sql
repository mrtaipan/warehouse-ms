begin;
create table public.shopee_connections (
  shop_id text primary key,
  shop_name text,
  access_token_encrypted text not null,
  refresh_token_encrypted text not null,
  expires_at timestamptz not null,
  connected_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.shopee_connections enable row level security;
revoke all on public.shopee_connections from anon, authenticated;
grant select, insert, update on public.shopee_connections to service_role;
commit;
