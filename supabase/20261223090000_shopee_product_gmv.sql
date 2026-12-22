begin;

create or replace function public.shopee_order_missing_prices(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns table(order_sn text) language sql stable security invoker set search_path = '' as $$
  select o.order_sn
  from public.shopee_order_cache o
  where o.environment = p_environment and o.shop_id = p_shop_id
    and o.status not in ('CANCELLED', 'UNPAID')
    and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
    and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
    and o.items is not null
    and exists (
      select 1 from jsonb_array_elements(o.items) as i(value)
      where not (i.value ? 'originalPrice' and i.value ? 'discountedPrice')
    )
  order by o.created_at, o.order_sn
  limit 50;
$$;

revoke all on function public.shopee_order_missing_prices(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_order_missing_prices(text, text, date, date)
  to service_role;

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
      greatest(0, coalesce((i.value->>'quantity')::integer, 0)) as quantity,
      case when jsonb_typeof(i.value->'discountedPrice') = 'number'
        and (i.value->>'discountedPrice')::numeric > 0
        then (i.value->>'discountedPrice')::numeric
        else null end as unit_price
    from public.shopee_order_cache o
    cross join lateral jsonb_array_elements(o.items) as i(value)
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
  ), products as (
    select sku, min(name) as name, sum(quantity)::bigint as quantity,
      count(distinct order_sn)::integer as orders,
      case when count(*) filter (where quantity > 0 and unit_price is null) = 0
        then coalesce(sum(quantity * unit_price), 0)::numeric else null end as gmv
    from lines group by sku
  ), sizes as (
    select sku, size, sum(quantity)::bigint as quantity from lines group by sku, size
  ), size_lists as (
    select sku, jsonb_agg(jsonb_build_object('size', size, 'quantity', quantity)
      order by quantity desc, size) as sizes from sizes group by sku
  ), ranked as (
    select p.quantity, p.sku, row_number() over (order by p.quantity desc, p.sku) as rank,
      jsonb_build_object('sku', p.sku, 'name', p.name, 'quantity', p.quantity,
        'gmv', p.gmv, 'orders', p.orders, 'sizes', coalesce(s.sizes, '[]'::jsonb)) as product
    from products p left join size_lists s on s.sku = p.sku
  )
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(product order by rank) from ranked where rank <= 20), '[]'::jsonb),
    'allProducts', coalesce((select jsonb_agg(product order by rank) from ranked), '[]'::jsonb),
    'totalProducts', (select count(*) from products),
    'totalUnits', coalesce((select sum(quantity) from products), 0),
    'totalGmv', case when exists (select 1 from products where gmv is null)
      then null else coalesce((select sum(gmv) from products), 0) end,
    'missingItemOrders', (select count(*) from public.shopee_order_cache o
      where o.environment = p_environment and o.shop_id = p_shop_id
        and o.status not in ('CANCELLED', 'UNPAID') and o.items is null
        and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
        and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')),
    'missingPriceOrders', (select count(distinct o.order_sn) from public.shopee_order_cache o
      cross join lateral jsonb_array_elements(o.items) as i(value)
      where o.environment = p_environment and o.shop_id = p_shop_id
        and o.status not in ('CANCELLED', 'UNPAID')
        and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
        and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
        and not (i.value ? 'originalPrice' and i.value ? 'discountedPrice'))
  );
$$;

revoke all on function public.shopee_order_product_ranking(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_order_product_ranking(text, text, date, date)
  to service_role;

commit;
