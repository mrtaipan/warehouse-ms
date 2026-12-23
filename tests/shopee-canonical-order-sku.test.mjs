import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('legacy variant SKUs use Directory parent SKU in ranking, trends, and categories', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz,
        status text, items jsonb
      );
      create table public.dir_categories (id bigint primary key, category_name text);
      create table public.arkline_dir_products (
        sku_induk text, nama_produk text, kategori_pengadaan text,
        category_id bigint, is_active boolean
      );
      insert into public.dir_categories values (1, 'HOODIE PULLOVER'), (2, 'SHORT SLEEVE POLO');
      insert into public.arkline_dir_products values
        ('ARK01HDO042','SOVEREIGN BOXY HOODIE BLACK','HOODIE BOXY',1,true),
        ('ARK01SSP025','CERNIERA POLO SHIRT SS SOPHISTO GREY','CERNIERA POLO',2,true),
        ('ARK01SSP026','CERNIERA POLO SHIRT SS MAASTRICHT NAVY','CERNIERA POLO',2,true);
      insert into public.shopee_order_cache values
        ('live','shop','one','2026-12-20T00:00:00Z','COMPLETED',
          '[{"itemSku":"ARK01HDO042SBLACK","name":"Arkline Boxy Hoodie Obsidian Black","size":"S","quantity":2,"discountedPrice":100},
            {"itemSku":"ARK01SSP025XSSGREY","name":"Arkline Cerniera Polo SS Shirt Sophisto Grey","size":"XS","quantity":1,"discountedPrice":80},
            {"itemSku":"ARK01SSP026XSMNAVY","name":"Arkline Cerniera Polo SS Shirt Maastricht Navy","size":"XS","quantity":1,"discountedPrice":80}]'),
        ('live','shop','two','2026-12-21T00:00:00Z','COMPLETED',
          '[{"itemSku":"ARK01HDO042","name":"Arkline Sovereign Boxy Hoodie Obsidian Black","size":"M","quantity":3,"discountedPrice":100}]');
    `)
    await db.exec(await readFile(new URL('../supabase/20261223090000_shopee_product_gmv.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223120000_shopee_canonical_order_sku.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223140000_shopee_ranking_sku_map.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223141500_shopee_trends_sku_map.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223103000_shopee_product_directory_info.sql', import.meta.url), 'utf8'))

    const ranking = (await db.query("select public.shopee_order_product_ranking('live','shop','2026-12-20','2026-12-21') as result")).rows[0].result
    assert.equal(ranking.totalProducts, 3)
    assert.equal(ranking.totalUnits, 7)
    assert.deepEqual(ranking.allProducts.map(product => product.sku).sort(),
      ['ARK01HDO042', 'ARK01SSP025', 'ARK01SSP026'])
    assert.equal(ranking.allProducts.find(product => product.sku === 'ARK01HDO042').quantity, 5)
    assert.equal(ranking.allProducts.find(product => product.sku === 'ARK01HDO042').gmv, 500)
    assert.equal(ranking.allProducts.find(product => product.sku === 'ARK01HDO042').orders, 2)

    const trends = (await db.query("select public.shopee_top_product_trends('live','shop','2026-12-20','2026-12-21') as result")).rows[0].result
    assert.equal(trends.points.filter(point => point.sku === 'ARK01HDO042').reduce((sum, point) => sum + point.quantity, 0), 5)
    const metadata = (await db.query('select public.shopee_product_directory_info($1::jsonb) as result',
      [JSON.stringify(ranking.allProducts)])).rows[0].result
    assert.equal(metadata.find(row => row.sku === 'ARK01HDO042').category, 'HOODIE PULLOVER')
    assert.equal(metadata.find(row => row.sku === 'ARK01SSP025').category, 'SHORT SLEEVE POLO')
    assert.equal(metadata.find(row => row.sku === 'ARK01SSP026').category, 'SHORT SLEEVE POLO')
  } finally { await db.close() }
})
