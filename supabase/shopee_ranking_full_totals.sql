-- Run before using Top 5 + Other in the sales snapshot.
begin;

create or replace function public.shopee_order_product_ranking(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with lines as (
    select o.order_sn,
      coalesce(nullif(btrim(i.value->>'itemSku'), ''),
        nullif(btrim(i.value->>'modelSku'), ''),
        'Item ' || coalesce(nullif(i.value->>'itemId', ''), 'unknown')) as sku,
      coalesce(nullif(btrim(i.value->>'name'), ''), 'Unnamed product') as name,
      coalesce(nullif(btrim(i.value->>'size'), ''), 'Size unavailable') as size,
      greatest(0, coalesce((i.value->>'quantity')::integer, 0)) as quantity
    from public.shopee_order_cache o
    cross join lateral jsonb_array_elements(o.items) as i(value)
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
  ), products as (
    select sku, min(name) as name, sum(quantity)::bigint as quantity,
      count(distinct order_sn)::integer as orders
    from lines group by sku
  ), sizes as (
    select sku, size, sum(quantity)::bigint as quantity from lines group by sku, size
  ), size_lists as (
    select sku, jsonb_agg(jsonb_build_object('size', size, 'quantity', quantity)
      order by quantity desc, size) as sizes from sizes group by sku
  ), ranked as (
    select p.quantity, p.sku, row_number() over (order by p.quantity desc, p.sku) as rank,
      jsonb_build_object('sku', p.sku, 'name', p.name, 'quantity', p.quantity,
        'orders', p.orders, 'sizes', coalesce(s.sizes, '[]'::jsonb)) as product
    from products p left join size_lists s on s.sku = p.sku
  )
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(product order by rank) from ranked where rank <= 20), '[]'::jsonb),
    'allProducts', coalesce((select jsonb_agg(product order by rank) from ranked), '[]'::jsonb),
    'totalProducts', (select count(*) from products),
    'totalUnits', coalesce((select sum(quantity) from products), 0),
    'missingItemOrders', (select count(*) from public.shopee_order_cache o
      where o.environment = p_environment and o.shop_id = p_shop_id
        and o.status not in ('CANCELLED', 'UNPAID') and o.items is null
        and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
        and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta'))
  );
$$;

revoke all on function public.shopee_order_product_ranking(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_order_product_ranking(text, text, date, date)
  to service_role;
commit;
