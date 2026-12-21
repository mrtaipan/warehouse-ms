begin;

alter table public.shopee_connections
  add column environment text not null default 'sandbox'
    check (environment in ('sandbox', 'live'));

alter table public.shopee_connections
  drop constraint shopee_connections_pkey,
  add constraint shopee_connections_pkey primary key (environment, shop_id);

commit;
