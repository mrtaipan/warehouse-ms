begin;

alter table public.shopee_connections
  add column refresh_state text check (refresh_state in ('refreshing', 'reauthorize')),
  add column refresh_attempt_id uuid,
  add column refresh_started_at timestamptz;

commit;
