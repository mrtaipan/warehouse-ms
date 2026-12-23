begin;

create or replace function public.shopee_order_cache_snapshot(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with daily as (
    select (o.created_at at time zone 'Asia/Jakarta')::date as day,
      count(*)::integer as orders,
      coalesce(sum(o.quantity), 0)::bigint as quantity,
      count(*) filter (where o.items is null)::bigint as missing_item_orders,
      count(*) filter (where o.items is not null and exists (
        select 1 from jsonb_array_elements(o.items) as i(value)
        where not (i.value ? 'originalPrice' and i.value ? 'discountedPrice')
      ))::bigint as missing_price_orders,
      case when bool_or(o.items is null or exists (
        select 1 from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as i(value)
        where greatest(0, coalesce((i.value->>'quantity')::integer, 0)) > 0
          and case when jsonb_typeof(i.value->'discountedPrice') = 'number'
            then (i.value->>'discountedPrice')::numeric <= 0 else true end
      )) then null
      else coalesce(sum((
        select coalesce(sum(
          greatest(0, coalesce((i.value->>'quantity')::integer, 0)) *
          case when jsonb_typeof(i.value->'discountedPrice') = 'number'
            then (i.value->>'discountedPrice')::numeric else 0 end
        ), 0)
        from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as i(value)
      )), 0)::numeric end as gmv
    from public.shopee_order_cache o
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
    group by 1
  )
  select jsonb_build_object(
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', d.day::date::text,
        'orders', coalesce(a.orders, 0),
        'quantity', coalesce(a.quantity, 0),
        'gmv', case when a.day is null then 0 else a.gmv end,
        'covered', c.day is not null
      ) order by d.day)
      from generate_series(p_from, p_to, interval '1 day') as d(day)
      left join daily a on a.day = d.day::date
      left join public.shopee_order_cache_coverage c
        on c.environment = p_environment and c.shop_id = p_shop_id and c.day = d.day::date
    ), '[]'::jsonb),
    'missingItemOrders', coalesce((select sum(missing_item_orders) from daily), 0),
    'missingPriceOrders', coalesce((select sum(missing_price_orders) from daily), 0),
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

commit;
