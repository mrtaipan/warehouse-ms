begin;

create or replace function public.shopee_product_directory_info(p_products jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with directory as materialized (
    select upper(btrim(sku_induk)) as sku, nama_produk, kategori_pengadaan, category_id,
      regexp_replace(regexp_replace(lower(btrim(coalesce(nama_produk, ''))),
        '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g') as name_key
    from public.arkline_dir_products
    where nullif(btrim(sku_induk), '') is not null
  ), unique_names as (
    select name_key, min(sku) as sku from directory
    where name_key <> '' group by name_key having count(distinct sku) = 1
  ), requested as (
    select item->>'sku' as sku, item->>'name' as name
    from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) as entry(item)
  ), matched as (
    select r.sku, coalesce(d.nama_produk, named.nama_produk) as directory_name,
      coalesce(d.category_id, named.category_id) as category_id,
      coalesce(d.kategori_pengadaan, named.kategori_pengadaan) as procurement_category
    from requested r
    left join directory d on d.sku = upper(btrim(r.sku))
    left join unique_names n on n.name_key = regexp_replace(regexp_replace(
      lower(btrim(coalesce(r.name, ''))), '^arkline[[:space:]]+', ''), '[^a-z0-9]', '', 'g')
      and d.sku is null
    left join directory named on named.sku = n.sku
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sku', m.sku,
    'directoryName', nullif(btrim(m.directory_name), ''),
    'category', coalesce(c.category_name, 'Uncategorized'),
    'procurementCategory', coalesce(nullif(btrim(m.procurement_category), ''), 'Uncategorized')
  ) order by m.sku), '[]'::jsonb)
  from matched m
  left join public.dir_categories c on c.id = m.category_id;
$$;

revoke all on function public.shopee_product_directory_info(jsonb)
  from public, anon, authenticated;
grant execute on function public.shopee_product_directory_info(jsonb)
  to service_role;

commit;
