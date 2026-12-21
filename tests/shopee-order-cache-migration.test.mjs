import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('order cache returns covered daily totals and excludes cancelled and unpaid', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.shopee_connections (
        environment text not null, shop_id text not null,
        primary key (environment, shop_id)
      );
      insert into public.shopee_connections values ('live', '123');`)
    const migration = await readFile(new URL('../supabase/20261221074518_shopee_order_cache.sql', import.meta.url), 'utf8')
    await db.exec(migration)
    await db.exec(`insert into public.shopee_order_cache
      (environment, shop_id, order_sn, created_at, status, quantity) values
      ('live','123','A','2026-12-17 17:15:00+00','COMPLETED',3),
      ('live','123','B','2026-12-17 18:00:00+00','CANCELLED',2),
      ('live','123','C','2026-12-17 19:00:00+00','UNPAID',1);
      insert into public.shopee_order_cache_coverage (environment, shop_id, day)
        values ('live', '123', '2026-12-18');`)
    const { rows } = await db.query(`select public.shopee_order_cache_snapshot(
      'live', '123', '2026-12-18', '2026-12-19') as snapshot`)
    assert.deepEqual(rows[0].snapshot.days, [
      { date: '2026-12-18', orders: 1, quantity: 3, covered: true },
      { date: '2026-12-19', orders: 0, quantity: 0, covered: false }
    ])
    await db.exec(`select public.shopee_mark_orders_synced('live','123','2026-12-18 00:00:00+00');
      select public.shopee_mark_orders_synced('live','123','2026-12-17 00:00:00+00');`)
    const synced = await db.query(`select orders_synced_until from public.shopee_connections`)
    assert.equal(synced.rows[0].orders_synced_until.toISOString(), '2026-12-18T00:00:00.000Z')

    const itemMigration = await readFile(new URL('../supabase/20261221083323_shopee_order_items.sql', import.meta.url), 'utf8')
    await db.exec(itemMigration)
    const skuMigration = await readFile(new URL('../supabase/20261221084400_shopee_ranking_by_sku.sql', import.meta.url), 'utf8')
    await db.exec(skuMigration)
    await db.exec(`update public.shopee_order_cache set items =
      '[{"itemSku":"HOODIE","name":"Hoodie","size":"L","quantity":2},
        {"itemSku":"HOODIE","name":"Hoodie","size":"XL","quantity":1}]'::jsonb
      where order_sn = 'A';
      insert into public.shopee_order_cache
        (environment, shop_id, order_sn, created_at, status, quantity, items)
      values ('live','123','D','2026-12-18 02:00:00+00','COMPLETED',1,
        '[{"itemSku":"HOODIE","name":"Hoodie renamed","size":"XL","quantity":1}]'::jsonb);`)
    const ranking = await db.query(`select public.shopee_order_product_ranking(
      'live','123','2026-12-18','2026-12-19') as result`)
    assert.equal(ranking.rows[0].result.totalProducts, 1)
    assert.equal(ranking.rows[0].result.missingItemOrders, 0)
    assert.deepEqual(ranking.rows[0].result.products[0].sizes, [
      { size: 'L', quantity: 2 }, { size: 'XL', quantity: 2 }
    ])
    assert.equal(ranking.rows[0].result.products[0].quantity, 4)

    const financeMigration = await readFile(new URL('../supabase/20261221094500_shopee_finance_cache.sql', import.meta.url), 'utf8')
    await db.exec(financeMigration)
    await db.exec(`select public.shopee_finance_store_details('live','123',
      '[{"orderSn":"A","gross":100,"fees":15,"estimated":85},
        {"orderSn":"D","gross":50,"fees":5,"estimated":45}]'::jsonb);
      insert into public.shopee_finance_releases
        (environment, shop_id, order_sn, released_amount, released_at)
      values ('live','123','A',80,'2026-12-20 00:00:00+00');`)
    const finance = await db.query(`select public.shopee_finance_snapshot(
      'live','123','2026-12-18','2026-12-19') as result`)
    assert.deepEqual(finance.rows[0].result.totals, {
      gross: 150, fees: 20, released: 80, potential: 45
    })
    assert.equal(finance.rows[0].result.awaitingDetails, 0)
  } finally {
    await db.close()
  }
})
