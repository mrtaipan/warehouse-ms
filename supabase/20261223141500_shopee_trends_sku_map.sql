begin;

create or replace function public.shopee_top_product_trends(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with top_products as (
    select entry.value->>'sku' as sku, entry.value->>'name' as name, entry.rank
    from jsonb_array_elements(public.shopee_order_product_ranking(
      p_environment, p_shop_id, p_from, p_to)->'products')
      with ordinality as entry(value, rank)
    where entry.rank <= 5
  ), raw_lines as materialized (
    select (o.created_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(nullif(btrim(i.value->>'itemSku'), ''),
        nullif(btrim(i.value->>'modelSku'), ''),
        'Item ' || coalesce(nullif(i.value->>'itemId', ''), 'unknown')) as raw_sku,
      coalesce(nullif(btrim(i.value->>'name'), ''), 'Unnamed product') as name,
      coalesce(nullif(btrim(i.value->>'size'), ''), 'Size unavailable') as size,
      greatest(0, coalesce((i.value->>'quantity')::integer, 0)) as quantity
    from public.shopee_order_cache o
    cross join lateral jsonb_array_elements(o.items) as i(value)
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
  ), sku_map as materialized (
    select keys.raw_sku, keys.name,
      public.shopee_canonical_item_sku(keys.raw_sku, null, keys.name, null) as sku
    from (select distinct raw_sku, name from raw_lines) keys
  ), daily_size as (
    select l.day, t.sku, t.rank, l.size, sum(l.quantity)::bigint as quantity
    from raw_lines l join sku_map m
      on m.raw_sku = l.raw_sku and m.name = l.name
    join top_products t on t.sku = m.sku
    group by l.day, t.sku, t.rank, l.size
  )
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name)
      order by rank) from top_products), '[]'::jsonb),
    'points', coalesce((select jsonb_agg(jsonb_build_object('date', day, 'sku', sku,
      'size', size, 'quantity', quantity) order by day, rank, size)
      from daily_size), '[]'::jsonb)
  );
$$;

revoke all on function public.shopee_top_product_trends(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_top_product_trends(text, text, date, date)
  to service_role;

commit;
