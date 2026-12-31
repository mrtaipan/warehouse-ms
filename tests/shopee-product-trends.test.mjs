import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { buildTopProductSeries } from '../lib/shopee/product-trend-utils.mjs'

test('product trend query aggregates top SKU by WIB day and size', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.arkline_dir_products (sku_induk text, nama_produk text, is_active boolean);
      insert into public.arkline_dir_products values ('ARK001', 'BLUE HOODIE', true);
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz, status text, items jsonb
      );
      create function public.shopee_order_product_ranking(text, text, date, date)
      returns jsonb language sql as $$
        select '{"products":[{"sku":"ARK001","name":"BLUE HOODIE"}]}'::jsonb
      $$;
      insert into public.shopee_order_cache values
        ('live','shop','one','2026-12-10T00:00:00Z','COMPLETED',
          '[{"itemSku":"ALT","name":"ARKLINE BLUE HOODIE","size":"M","quantity":2},
            {"itemSku":"ARK001","name":"BLUE HOODIE","size":"L","quantity":1}]'),
        ('live','shop','two','2026-12-11T00:00:00Z','COMPLETED',
          '[{"itemSku":"ARK001","name":"BLUE HOODIE","size":"M","quantity":3}]'),
        ('live','shop','cancelled','2026-12-10T00:00:00Z','CANCELLED',
          '[{"itemSku":"ARK001","name":"BLUE HOODIE","size":"M","quantity":100}]');
    `)
    await db.exec(await readFile(new URL('../supabase/20261222035734_shopee_top_product_trends.sql', import.meta.url), 'utf8'))
    const data = (await db.query("select public.shopee_top_product_trends('live','shop','2026-12-10','2026-12-11') as trend")).rows[0].trend
    assert.deepEqual(data.products.map(product => product.sku), ['ARK001'])
    assert.deepEqual(data.points.map(point => [point.date, point.size, point.quantity]), [
      ['2026-12-10', 'L', 1], ['2026-12-10', 'M', 2], ['2026-12-11', 'M', 3]
    ])
    const total = buildTopProductSeries(data, { from: '2026-12-10', to: '2026-12-11', period: 'daily' })
    assert.equal(total.series[0].label, 'BLUE HOODIE')
    assert.deepEqual(total.series[0].values, [3, 3])
    const sizes = buildTopProductSeries(data, { from: '2026-12-10', to: '2026-12-11', period: 'daily', showSizes: true, selectedSku: 'ARK001' })
    assert.deepEqual(sizes.series.map(series => [series.label, series.values]), [
      ['L', [1, 0]], ['M', [2, 3]]
    ])
    assert.deepEqual(sizes.series.map(series => Math.round(series.sharePercent * 10) / 10), [16.7, 83.3])
  } finally { await db.close() }
})

test('monthly trend includes every SKU that reached a monthly top five, with its other months retained', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.shopee_order_cache (
        environment text, shop_id text, order_sn text, created_at timestamptz, status text, items jsonb
      );
      create function public.shopee_canonical_item_sku(text, text, text, text)
      returns text language sql as $$ select $1 $$;
    `)
    const addOrder = async (month, quantities, status = 'COMPLETED') => {
      const items = Object.entries(quantities).map(([sku, quantity]) =>
        ({ itemSku: sku, name: `Product ${sku}`, size: 'M', quantity }))
      await db.query(`insert into public.shopee_order_cache values
        ('live', 'shop', $1, $2::timestamptz, $3, $4::jsonb)`,
      [`${month}-${status}`, `2026-${month}-10T00:00:00Z`, status, JSON.stringify(items)])
    }
    await addOrder('10', { A: 10, B: 9, C: 8, D: 7, E: 6, F: 1 })
    await addOrder('11', { A: 10, B: 9, C: 8, D: 7, E: 1, F: 6 })
    await addOrder('12', { A: 10, B: 9, C: 8, D: 7, E: 2, F: 1, G: 6 })
    await addOrder('12', { Z: 1000 }, 'CANCELLED')
    await db.exec(await readFile(new URL('../supabase/20270118090000_shopee_top_product_trends_per_bucket.sql', import.meta.url), 'utf8'))
    const monthly = (await db.query(`select public.shopee_top_product_trends(
      'live', 'shop', '2026-10-01', '2026-12-31', 'monthly') as trend`)).rows[0].trend
    assert.deepEqual(monthly.products.map(product => product.sku).sort(), ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    assert.deepEqual(monthly.points.filter(point => point.sku === 'E').map(point => point.quantity), [6, 1, 2])
    assert.deepEqual(monthly.points.filter(point => point.sku === 'F').map(point => point.quantity), [1, 6, 1])
    assert.ok(monthly.points.every(point => point.sku !== 'Z'))
    const series = buildTopProductSeries(monthly, {
      from: '2026-10-01', to: '2026-12-31', period: 'monthly'
    }).series
    assert.equal(series.length, 7)
    assert.deepEqual(series.find(entry => entry.sku === 'E').values, [6, 1, 2])
    assert.deepEqual(series.find(entry => entry.sku === 'G').values, [0, 0, 6])
    const annual = (await db.query(`select public.shopee_top_product_trends(
      'live', 'shop', '2026-10-01', '2026-12-31', 'annually') as trend`)).rows[0].trend
    assert.deepEqual(annual.products.map(product => product.sku), ['A', 'B', 'C', 'D', 'E'])
  } finally { await db.close() }
})
