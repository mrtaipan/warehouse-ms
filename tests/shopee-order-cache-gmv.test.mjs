import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { aggregateOrderTrend } from '../lib/shopee/read-utils.mjs'

test('daily GMV uses discounted item prices and marks incomplete days', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz,
        status text, quantity integer, items jsonb
      );
      create table public.shopee_order_cache_coverage (
        environment text, shop_id text, day date
      );
      create table public.shopee_connections (
        environment text, shop_id text, orders_synced_until timestamptz
      );
      insert into public.shopee_connections values ('live','shop',null);
      insert into public.shopee_order_cache values
        ('live','shop','paid','2026-12-10T00:00:00Z','COMPLETED',2,
          '[{"quantity":2,"originalPrice":100,"discountedPrice":80}]'),
        ('live','shop','cancelled','2026-12-10T00:00:00Z','CANCELLED',5,
          '[{"quantity":5,"discountedPrice":100}]'),
        ('live','shop','incomplete','2026-12-11T00:00:00Z','READY_TO_SHIP',1,
          '[{"quantity":1}]');
    `)
    await db.exec(await readFile(new URL('../supabase/20261223130000_shopee_order_cache_daily_gmv.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/20261223133000_shopee_order_snapshot_counts.sql', import.meta.url), 'utf8'))
    const snapshot = async () => (await db.query(
      "select public.shopee_order_cache_snapshot('live','shop','2026-12-10','2026-12-12') as result"
    )).rows[0].result
    const initial = await snapshot()
    const days = initial.days
    assert.deepEqual(days.map(day => [day.date, day.orders, day.quantity, day.gmv]), [
      ['2026-12-10', 1, 2, 160],
      ['2026-12-11', 1, 1, null],
      ['2026-12-12', 0, 0, 0]
    ])
    assert.equal(initial.missingItemOrders, 0)
    assert.equal(initial.missingPriceOrders, 1)
    assert.equal(aggregateOrderTrend(days, 'monthly')[0].gmv, null)

    await db.exec(`update public.shopee_order_cache set items =
      '[{"quantity":1,"originalPrice":100,"discountedPrice":90}]' where order_sn = 'incomplete'`)
    const completed = await snapshot()
    assert.equal(completed.missingPriceOrders, 0)
    assert.equal(aggregateOrderTrend(completed.days, 'monthly')[0].gmv, 250)
  } finally { await db.close() }
})
