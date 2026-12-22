begin;

create or replace function public.shopee_canonical_item_sku(
  p_item_sku text, p_model_sku text, p_item_name text, p_item_id text
) returns text language sql stable security invoker set search_path = '' as $$
  with raw as (
    select coalesce(nullif(btrim(p_item_sku), ''),
      nullif(btrim(p_model_sku), ''),
      'Item ' || coalesce(nullif(p_item_id, ''), 'unknown')) as sku
  ), directory as materialized (
    select upper(btrim(sku_induk)) as sku,
      regexp_replace(regexp_replace(lower(btrim(coalesce(nama_produk, ''))),
        '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g') as name_key
    from public.arkline_dir_products
    where nullif(btrim(sku_induk), '') is not null
  ), by_sku as (
    select d.sku from directory d cross join raw r
    where left(upper(r.sku), length(d.sku)) = d.sku
    order by length(d.sku) desc limit 1
  ), by_name as (
    select min(d.sku) as sku from directory d
    where d.name_key = regexp_replace(regexp_replace(
      lower(btrim(coalesce(p_item_name, ''))),
      '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g')
      and d.name_key <> ''
    group by d.name_key having count(distinct d.sku) = 1
  )
  select coalesce((select sku from by_sku),
    (select sku from by_name), (select sku from raw));
$$;

revoke all on function public.shopee_canonical_item_sku(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.shopee_canonical_item_sku(text, text, text, text)
  to service_role;

create or replace function public.shopee_order_product_ranking(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with lines as (
    select o.order_sn,
      public.shopee_canonical_item_sku(
        i.value->>'itemSku', i.value->>'modelSku',
        i.value->>'name', i.value->>'itemId') as sku,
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

create or replace function public.shopee_top_product_trends(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with directory as materialized (
    select upper(btrim(sku_induk)) as sku, nama_produk, is_active,
      regexp_replace(regexp_replace(lower(btrim(coalesce(nama_produk, ''))),
        '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g') as name_key
    from public.arkline_dir_products where nullif(btrim(sku_induk), '') is not null
  ), unique_names as materialized (
    select name_key, min(sku) as sku, min(nama_produk) as name
    from directory where name_key <> '' and is_active is true
    group by name_key having count(distinct sku) = 1
  ), top_products as (
    select (entry.value->>'sku') as sku, (entry.value->>'name') as name,
      entry.rank
    from jsonb_array_elements(public.shopee_order_product_ranking(
      p_environment, p_shop_id, p_from, p_to)->'products')
      with ordinality as entry(value, rank)
    where entry.rank <= 5
  ), raw_lines as (
    select (o.created_at at time zone 'Asia/Jakarta')::date as day,
      public.shopee_canonical_item_sku(
        i.value->>'itemSku', i.value->>'modelSku',
        i.value->>'name', i.value->>'itemId') as sku,
      coalesce(nullif(btrim(i.value->>'name'), ''), 'Unnamed product') as name,
      coalesce(nullif(btrim(i.value->>'size'), ''), 'Size unavailable') as size,
      greatest(0, coalesce((i.value->>'quantity')::integer, 0)) as quantity
    from public.shopee_order_cache o
    cross join lateral jsonb_array_elements(o.items) as i(value)
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
  ), lines as (
    select l.day, coalesce(n.sku, l.sku) as sku, l.size, l.quantity
    from raw_lines l
    left join unique_names n on n.name_key = regexp_replace(regexp_replace(
      lower(btrim(coalesce(l.name, ''))), '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g')
      and not exists (select 1 from directory d where d.sku = upper(btrim(l.sku)))
  ), daily_size as (
    select l.day, t.sku, t.rank, l.size, sum(l.quantity)::bigint as quantity
    from lines l join top_products t on t.sku = l.sku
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
