begin;

alter table public.shopee_connections
  add column orders_synced_until timestamptz;

create table public.shopee_order_cache (
  environment text not null,
  shop_id text not null,
  order_sn text not null,
  created_at timestamptz,
  status text not null,
  quantity integer not null default 0 check (quantity >= 0),
  cached_at timestamptz not null default now(),
  primary key (environment, shop_id, order_sn),
  foreign key (environment, shop_id)
    references public.shopee_connections (environment, shop_id) on delete cascade
);

create index shopee_order_cache_created_idx
  on public.shopee_order_cache (environment, shop_id, created_at);

alter table public.shopee_order_cache enable row level security;
revoke all on public.shopee_order_cache from anon, authenticated;
grant select, insert, update on public.shopee_order_cache to service_role;

create table public.shopee_order_cache_coverage (
  environment text not null,
  shop_id text not null,
  day date not null,
  completed_at timestamptz not null default now(),
  primary key (environment, shop_id, day),
  foreign key (environment, shop_id)
    references public.shopee_connections (environment, shop_id) on delete cascade
);

alter table public.shopee_order_cache_coverage enable row level security;
revoke all on public.shopee_order_cache_coverage from anon, authenticated;
grant select, insert, update on public.shopee_order_cache_coverage to service_role;

create function public.shopee_order_cache_snapshot(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with daily as (
    select (created_at at time zone 'Asia/Jakarta')::date as day,
      count(*)::integer as orders, coalesce(sum(quantity), 0)::bigint as quantity
    from public.shopee_order_cache
    where environment = p_environment and shop_id = p_shop_id
      and status not in ('CANCELLED', 'UNPAID')
      and created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
    group by 1
  )
  select jsonb_build_object(
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', d.day::date::text,
        'orders', coalesce(a.orders, 0),
        'quantity', coalesce(a.quantity, 0),
        'covered', c.day is not null
      ) order by d.day)
      from generate_series(p_from, p_to, interval '1 day') as d(day)
      left join daily a on a.day = d.day::date
      left join public.shopee_order_cache_coverage c
        on c.environment = p_environment and c.shop_id = p_shop_id and c.day = d.day::date
    ), '[]'::jsonb),
    'lastSyncedAt', (
      select orders_synced_until from public.shopee_connections
      where environment = p_environment and shop_id = p_shop_id
    )
  );
$$;

revoke all on function public.shopee_order_cache_snapshot(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_order_cache_snapshot(text, text, date, date)
  to service_role;

create function public.shopee_mark_orders_synced(
  p_environment text, p_shop_id text, p_as_of timestamptz
) returns void language sql security invoker set search_path = '' as $$
  update public.shopee_connections
  set orders_synced_until = greatest(coalesce(orders_synced_until, p_as_of), p_as_of)
  where environment = p_environment and shop_id = p_shop_id;
$$;

revoke all on function public.shopee_mark_orders_synced(text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.shopee_mark_orders_synced(text, text, timestamptz)
  to service_role;

commit;
