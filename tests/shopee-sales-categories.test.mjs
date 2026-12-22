import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { groupSalesProducts } from '../lib/shopee/sales-category-utils.mjs'

test('Shopee ranking maps Arkline category and procurement category by SKU or unique name', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz, status text, items jsonb
      );
      create table public.dir_categories (id bigint primary key, category_name text);
      create table public.arkline_dir_products (
        sku_induk text, nama_produk text, kategori_pengadaan text, category_id bigint
      );
      insert into public.dir_categories values (1, 'HOODIE');
      insert into public.arkline_dir_products values
        ('ARK01', 'Alpha Hoodie', 'PULLOVER', 1),
        ('ARK02', 'Beta Hoodie', 'ZIPPER', 1);
      insert into public.shopee_order_cache values
        ('live', 'shop', 'a', '2026-12-10T00:00:00Z', 'COMPLETED',
          '[{"itemSku":"ARK01","name":"Alpha Hoodie","size":"M","quantity":2,"discountedPrice":80}]'),
        ('live', 'shop', 'b', '2026-12-10T00:00:00Z', 'COMPLETED',
          '[{"itemSku":"SHOPEE02","name":"Arkline Beta Hoodie","size":"L","quantity":1,"discountedPrice":90}]'),
        ('live', 'shop', 'c', '2026-12-10T00:00:00Z', 'COMPLETED',
          '[{"itemSku":"OTHER","name":"Other","size":"S","quantity":1,"discountedPrice":20}]');
    `)
    await db.exec(await readFile(new URL('../supabase/20261223090000_shopee_product_gmv.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223091500_shopee_ranking_categories.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223103000_shopee_product_directory_info.sql', import.meta.url), 'utf8'))
    const ranking = (await db.query("select public.shopee_order_product_ranking('live','shop','2026-12-01','2026-12-31') as result")).rows[0].result
    const categories = (await db.query("select public.shopee_order_product_categories('live','shop','2026-12-01','2026-12-31') as result")).rows[0].result
    assert.deepEqual(categories.find(row => row.sku === 'ARK01'), {
      sku: 'ARK01', category: 'HOODIE', procurementCategory: 'PULLOVER'
    })
    assert.deepEqual(categories.find(row => row.sku === 'SHOPEE02'), {
      sku: 'SHOPEE02', category: 'HOODIE', procurementCategory: 'ZIPPER'
    })
    assert.equal(categories.find(row => row.sku === 'OTHER').category, 'Uncategorized')
    const groups = groupSalesProducts(ranking.allProducts, categories)
    assert.equal(groups.find(group => group.name === 'HOODIE').quantity, 3)
    assert.equal(groups.find(group => group.name === 'HOODIE').gmv, 250)
    assert.equal(groups.find(group => group.name === 'HOODIE').procurement.length, 2)
    const metadata = (await db.query(`select public.shopee_product_directory_info($1::jsonb) as result`,
      [JSON.stringify(ranking.allProducts)])).rows[0].result
    assert.equal(metadata.find(row => row.sku === 'ARK01').directoryName, 'Alpha Hoodie')
    assert.equal(metadata.find(row => row.sku === 'SHOPEE02').directoryName, 'Beta Hoodie')
    assert.equal(metadata.find(row => row.sku === 'OTHER').directoryName, null)
  } finally { await db.close() }
})
