import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('ranking uses discounted item price, excludes cancelled orders, and flags missing prices', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz,
        status text, items jsonb
      );
      insert into public.shopee_order_cache values
        ('live', 'shop', 'a', '2026-12-10T00:00:00Z', 'COMPLETED',
          '[{"itemSku":"A","name":"Alpha","size":"M","quantity":2,"originalPrice":100,"discountedPrice":80}]'),
        ('live', 'shop', 'b', '2026-12-10T00:00:00Z', 'READY_TO_SHIP',
          '[{"itemSku":"B","name":"Beta","size":"L","quantity":1}]'),
        ('live', 'shop', 'c', '2026-12-10T00:00:00Z', 'CANCELLED',
          '[{"itemSku":"C","name":"Cancelled","size":"S","quantity":5,"discountedPrice":100}]');
    `)
    await db.exec(await readFile(new URL('../supabase/20261223090000_shopee_product_gmv.sql', import.meta.url), 'utf8'))
    const run = async () => (await db.query("select public.shopee_order_product_ranking('live','shop','2026-12-01','2026-12-31') as result")).rows[0].result
    const initial = await run()
    assert.equal(initial.totalUnits, 3)
    assert.equal(initial.totalGmv, null)
    assert.equal(initial.missingPriceOrders, 1)
    assert.equal(initial.allProducts.find(item => item.sku === 'A').gmv, 160)
    assert.equal(initial.allProducts.find(item => item.sku === 'B').gmv, null)
    assert.deepEqual((await db.query("select order_sn from public.shopee_order_missing_prices('live','shop','2026-12-01','2026-12-31')")).rows, [{ order_sn: 'b' }])

    await db.exec(`update public.shopee_order_cache set items =
      '[{"itemSku":"B","name":"Beta","size":"L","quantity":1,"originalPrice":100,"discountedPrice":90}]'
      where order_sn = 'b'`)
    const completed = await run()
    assert.equal(completed.totalGmv, 250)
    assert.equal(completed.missingPriceOrders, 0)
    assert.equal(completed.allProducts.find(item => item.sku === 'B').gmv, 90)

    await db.exec(`update public.shopee_order_cache set items =
      '[{"itemSku":"B","name":"Beta","size":"L","quantity":1,"originalPrice":100,"discountedPrice":0}]'
      where order_sn = 'b'`)
    const bundle = await run()
    assert.equal(bundle.totalGmv, null)
    assert.equal(bundle.allProducts.find(item => item.sku === 'B').gmv, null)
    assert.equal(bundle.missingPriceOrders, 0)
  } finally { await db.close() }
})
