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
  } finally {
    await db.close()
  }
})
