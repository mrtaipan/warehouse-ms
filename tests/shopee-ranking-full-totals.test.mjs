import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('sales ranking includes all units and keeps the legacy top 20 response', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz, status text, items jsonb
      );
      insert into public.shopee_order_cache
      select 'live', 'shop', 'order-' || n, '2026-12-10T00:00:00Z', 'COMPLETED',
        jsonb_build_array(jsonb_build_object('itemSku', 'SKU' || n, 'name', 'Product ' || n,
          'size', 'M', 'quantity', n))
      from generate_series(1, 25) n;
      insert into public.shopee_order_cache values
        ('live', 'shop', 'cancelled', '2026-12-10T00:00:00Z', 'CANCELLED',
          '[{"itemSku":"excluded","quantity":1000}]');
    `)
    await db.exec(await readFile(new URL('../supabase/shopee_ranking_full_totals.sql', import.meta.url), 'utf8'))
    const result = (await db.query("select public.shopee_order_product_ranking('live','shop','2026-12-01','2026-12-31') as ranking")).rows[0].ranking
    assert.equal(result.totalUnits, 325)
    assert.equal(result.totalProducts, 25)
    assert.equal(result.products.length, 20)
    assert.equal(result.allProducts.length, 25)
    assert.equal(result.allProducts.slice(0, 5).reduce((sum, item) => sum + item.quantity, 0), 115)
    assert.equal(result.allProducts.slice(5).reduce((sum, item) => sum + item.quantity, 0), 210)
  } finally { await db.close() }
})
