begin;

create or replace function public.shopee_order_product_categories(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with directory as materialized (
    select upper(btrim(sku_induk)) as sku, kategori_pengadaan, category_id,
      regexp_replace(regexp_replace(lower(btrim(coalesce(nama_produk, ''))),
        '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g') as name_key
    from public.arkline_dir_products
    where nullif(btrim(sku_induk), '') is not null
  ), unique_names as (
    select name_key, min(sku) as sku from directory
    where name_key <> '' group by name_key having count(distinct sku) = 1
  ), ranked as (
    select product->>'sku' as sku, product->>'name' as name
    from jsonb_array_elements(public.shopee_order_product_ranking(
      p_environment, p_shop_id, p_from, p_to)->'allProducts') as entry(product)
  ), matched as (
    select r.sku, coalesce(d.category_id, named.category_id) as category_id,
      coalesce(d.kategori_pengadaan, named.kategori_pengadaan) as procurement_category
    from ranked r
    left join directory d on d.sku = upper(btrim(r.sku))
    left join unique_names n on n.name_key = regexp_replace(regexp_replace(
      lower(btrim(coalesce(r.name, ''))), '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g')
      and d.sku is null
    left join directory named on named.sku = n.sku
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sku', m.sku,
    'category', coalesce(c.category_name, 'Uncategorized'),
    'procurementCategory', coalesce(nullif(btrim(m.procurement_category), ''), 'Uncategorized')
  ) order by m.sku), '[]'::jsonb)
  from matched m
  left join public.dir_categories c on c.id = m.category_id;
$$;

revoke all on function public.shopee_order_product_categories(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_order_product_categories(text, text, date, date)
  to service_role;

commit;
