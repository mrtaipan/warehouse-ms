begin;

-- Select the union of each period's top five SKUs, then retain their sales in
-- every period of the requested range, including periods outside their top five.
create function public.shopee_top_product_trends(
  p_environment text, p_shop_id text, p_from date, p_to date, p_period text
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with raw_lines as materialized (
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
  ), daily_size as materialized (
    select l.day, m.sku, min(l.name) as name, l.size, sum(l.quantity)::bigint as quantity
    from raw_lines l join sku_map m on m.raw_sku = l.raw_sku and m.name = l.name
    group by l.day, m.sku, l.size
  ), period_size as materialized (
    select case when p_period = 'annually' then to_char(day, 'YYYY')
      when p_period = 'monthly' then to_char(day, 'YYYY-MM')
      else day::text end as bucket,
      sku, min(day) as day, min(name) as name, size, sum(quantity)::bigint as quantity
    from daily_size
    group by 1, sku, size
  ), ranked as (
    select bucket, sku, sum(quantity) as quantity,
      row_number() over (partition by bucket order by sum(quantity) desc, sku) as rank
    from period_size group by bucket, sku
  ), selected as (
    select distinct sku from ranked where rank <= 5
  ), selected_products as (
    select p.sku, min(p.name) as name, sum(p.quantity) as quantity
    from period_size p join selected s on s.sku = p.sku
    group by p.sku
  )
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'name', name)
      order by quantity desc, sku) from selected_products), '[]'::jsonb),
    'points', coalesce((select jsonb_agg(jsonb_build_object('date', p.day,
      'sku', p.sku, 'size', p.size, 'quantity', p.quantity)
      order by p.day, p.sku, p.size)
      from period_size p join selected s on s.sku = p.sku), '[]'::jsonb)
  );
$$;

revoke all on function public.shopee_top_product_trends(text, text, date, date, text)
  from public, anon, authenticated;
grant execute on function public.shopee_top_product_trends(text, text, date, date, text)
  to service_role;

commit;
