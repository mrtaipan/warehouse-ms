import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateOrderTrend, orderItemSize, orderWindow, wibDate, dateStartWib, orderView, orderTrend, stockView, stockMatrix, isReadOriginAllowed } from '../lib/shopee/read-utils.mjs'
import { isSandbox, readOrderDetails, readOrders, readStock } from '../lib/shopee/read.js'
import { dateChunks, dateRangeDays, updateStartDate } from '../lib/shopee/order-cache-utils.mjs'

const config = { partnerId: '123', partnerKey: 'test-key', baseUrl: 'https://openplatform.sandbox.test-stable.shopee.sg' }
const shop = { shopId: '456', accessToken: 'test-token' }
const response = data => new Response(JSON.stringify({ error: '', response: data }), {
  headers: { 'Content-Type': 'application/json' }
})
const daysBefore = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') - count * 86400000).toISOString().slice(0, 10)

test('local read requests require a matching loopback origin in development only', () => {
  const redirect = 'https://mobwms.vercel.app/api/shopee/callback'
  const local = 'http://localhost:3000/api/shopee/read'
  assert.equal(isReadOriginAllowed('http://localhost:3000', redirect, local, 'development'), true)
  assert.equal(isReadOriginAllowed('http://localhost:3001', redirect, local, 'development'), false)
  assert.equal(isReadOriginAllowed('http://localhost:3000', redirect, local, 'production'), false)
  assert.equal(isReadOriginAllowed('https://evil.example', redirect, 'https://evil.example/api/shopee/read', 'development'), false)
  assert.equal(isReadOriginAllowed('https://mobwms.vercel.app', redirect, 'https://mobwms.vercel.app/api/shopee/read', 'production'), true)
  assert.equal(isReadOriginAllowed(null, redirect, local, 'development'), false)
})

test('WIB windows cover the selected period without overlap and cap today at now', () => {
  const now = Date.parse('2026-12-18T04:00:00Z')
  assert.equal(wibDate(now), '2026-12-18')
  assert.equal(dateStartWib('2026-12-18'), Date.parse('2026-12-17T17:00:00Z') / 1000)
  const first = orderWindow('2026-11-18', '2026-12-18', 0, now)
  const second = orderWindow('2026-11-18', '2026-12-18', 1, now)
  const third = orderWindow('2026-11-18', '2026-12-18', 2, now)
  assert.equal(first.timeTo - first.timeFrom, 15 * 86400 - 1)
  assert.equal(second.timeFrom, first.timeTo + 1)
  assert.equal(third.timeFrom, second.timeTo + 1)
  assert.equal(third.timeTo, now / 1000)
  assert.equal(third.hasNextWindow, false)
  assert.equal(orderWindow('2026-02-30', '2026-12-18', 0, now), null)
  assert.equal(orderWindow('2026-12-19', '2026-12-19', 0, now), null)
  assert.equal(orderWindow('2026-12-18', '2026-12-17', 0, now), null)
  assert.equal(orderWindow('2026-12-18', '2026-12-18', 1, now), null)
})

test('views retain only order and stock fields needed for preview', () => {
  const view = orderView({ order_sn: 'A', buyer_username: 'private', recipient_address: { phone: 'private' },
    item_list: [{ item_name: 'Bag', model_sku: 'B1', model_quantity_purchased: 2 }] })
  assert.equal(view.items[0].quantity, 2)
  assert.ok(!JSON.stringify(view).includes('private'))
  assert.equal(stockView({ item_id: 1, stock_info_v2: {} }).available, null)
  assert.equal(stockView({ item_id: 1 }, { model_id: 2, stock_info_v2: {
    summary_info: { total_available_stock: 0, total_reserved_stock: 3 }
  } }).available, 0)
  assert.equal(isSandbox(config), true)
  assert.equal(isSandbox({ baseUrl: 'https://partner.shopeemobile.com' }), false)
})

test('order size uses a known size token and keeps unfamiliar variations visible', () => {
  assert.equal(orderItemSize('Black / XL'), 'XL')
  assert.equal(orderItemSize('Dark Grey, 3XL'), '3XL')
  assert.equal(orderItemSize('Black'), 'Black')
  assert.equal(orderItemSize(''), 'Size unavailable')
})

test('order trend counts orders and purchased units by WIB day, including zero days', () => {
  const orders = [
    { createdAt: Date.parse('2026-12-17T16:59:00Z') / 1000, items: [{ quantity: 2 }] },
    { createdAt: Date.parse('2026-12-17T17:01:00Z') / 1000, items: [{ quantity: 3 }, { quantity: 1 }] },
    { createdAt: Date.parse('2026-12-17T18:00:00Z') / 1000, items: [{ quantity: 2 }] }
  ]
  assert.deepEqual(orderTrend(orders, '2026-12-18', '2026-12-19'), [
    { date: '2026-12-18', orders: 2, quantity: 6 },
    { date: '2026-12-19', orders: 0, quantity: 0 }
  ])
})

test('sales trend groups daily values into months and years while preserving totals', () => {
  const days = [
    { date: '2025-12-31', orders: 2, quantity: 4 },
    { date: '2026-01-01', orders: 1, quantity: 3 },
    { date: '2026-01-02', orders: 0, quantity: 0 },
    { date: '2026-02-01', orders: 3, quantity: 5 }
  ]
  assert.equal(aggregateOrderTrend(days, 'daily'), days)
  assert.deepEqual(aggregateOrderTrend(days, 'monthly'), [
    { date: '2025-12', orders: 2, quantity: 4 },
    { date: '2026-01', orders: 1, quantity: 3 },
    { date: '2026-02', orders: 3, quantity: 5 }
  ])
  assert.deepEqual(aggregateOrderTrend(days, 'annually'), [
    { date: '2025', orders: 2, quantity: 4 },
    { date: '2026', orders: 4, quantity: 8 }
  ])
})

test('order cache splits only missing days into bounded sync ranges', () => {
  const days = dateRangeDays('2026-12-01', '2026-12-06')
    .map((day, index) => ({ ...day, covered: index === 2 }))
  assert.deepEqual(dateChunks(days, day => !day.covered, 2), [
    { from: '2026-12-01', to: '2026-12-02' },
    { from: '2026-12-04', to: '2026-12-05' },
    { from: '2026-12-06', to: '2026-12-06' }
  ])
  assert.equal(updateStartDate('2026-12-18T07:00:00Z'), '2026-12-17')
})

test('order cache splits the full Shopee history into small sync windows', () => {
  const chunks = dateChunks(dateRangeDays('2015-01-01', '2026-12-23'), () => true)
  assert.equal(chunks[0].from, '2015-01-01')
  assert.equal(chunks.at(-1).to, '2026-12-23')
  assert.ok(chunks.length > 200)
  assert.ok(chunks.every(chunk => dateRangeDays(chunk.from, chunk.to).length <= 15))
})

test('orders use only signed GETs, fetch details, and return the next cursor', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    calls.push(parsed)
    assert.equal(options.method, 'GET')
    assert.ok(parsed.searchParams.get('sign'))
    assert.equal(parsed.searchParams.get('access_token'), shop.accessToken)
    if (parsed.pathname.endsWith('/get_order_list')) {
      return response({ order_list: [{ order_sn: 'A' }], more: true, next_cursor: 'next' })
    }
    assert.equal(parsed.searchParams.get('order_sn_list'), 'A')
    return response({ order_list: [{ order_sn: 'A', order_status: 'COMPLETED', total_amount: 50,
      currency: 'IDR', buyer_username: 'private', item_list: [] }] })
  })
  const today = wibDate()
  const result = await readOrders(config, shop, { from: daysBefore(today, 20), to: today, page: { window: 0, cursor: '' } })
  assert.equal(calls.length, 2)
  assert.deepEqual(result.next, { window: 0, cursor: 'next', asOf: result.asOf })
  assert.equal(result.orders[0].total, 50)
  assert.ok(!JSON.stringify(result).includes('private'))
  assert.equal(Number(calls[0].searchParams.get('time_to')) - Number(calls[0].searchParams.get('time_from')), 15 * 86400 - 1)
})

test('cached order enrichment reads SKU, variation size and units in one detail batch', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    assert.equal(options.method, 'GET')
    assert.equal(parsed.pathname, '/api/v2/order/get_order_detail')
    assert.equal(parsed.searchParams.get('order_sn_list'), 'A,B')
    assert.equal(parsed.searchParams.get('response_optional_fields'), 'item_list')
    return response({ order_list: ['A', 'B'].map(order_sn => ({
      order_sn, order_status: 'COMPLETED', create_time: Math.floor(Date.now() / 1000),
      item_list: [{ item_id: 123, item_name: 'Hoodie', item_sku: 'ARK-1',
        model_sku: 'ARK-1-XL', model_name: 'Black / XL', model_quantity_purchased: 2,
        model_original_price: 100000, model_discounted_price: 85000 }]
    })) })
  })
  const orders = await readOrderDetails(config, shop, ['A', 'B'])
  assert.equal(orders.length, 2)
  assert.deepEqual(orders[0].items[0], {
    name: 'Hoodie', itemSku: 'ARK-1', itemId: 123, modelId: null,
    modelSku: 'ARK-1-XL', modelName: 'Black / XL', size: 'XL', quantity: 2,
    originalPrice: 100000, discountedPrice: 85000
  })
})

test('order read skips cancelled and unpaid entries and batches detail requests', async t => {
  const detailBatches = []
  const entries = Array.from({ length: 100 }, (_, index) => ({
    order_sn: `ORDER-${index}`,
    order_status: index === 0 ? 'CANCELLED' : index === 1 ? 'UNPAID' : 'COMPLETED'
  }))
  t.mock.method(globalThis, 'fetch', async url => {
    const parsed = new URL(url)
    if (parsed.pathname.endsWith('/get_order_list')) {
      assert.equal(parsed.searchParams.get('page_size'), '100')
      assert.equal(parsed.searchParams.get('response_optional_fields'), 'order_status')
      return response({ order_list: entries, more: false })
    }
    const ids = parsed.searchParams.get('order_sn_list').split(',')
    detailBatches.push(ids)
    assert.ok(ids.length <= 50)
    assert.ok(!ids.includes('ORDER-0') && !ids.includes('ORDER-1'))
    return response({ order_list: ids.map(id => ({
      order_sn: id, order_status: id === 'ORDER-2' ? 'CANCELLED' : 'COMPLETED',
      create_time: Math.floor(Date.now() / 1000), item_list: [{ model_quantity_purchased: 1 }]
    })) })
  })
  const today = wibDate()
  const result = await readOrders(config, shop, { from: today, to: today })
  assert.equal(detailBatches.length, 2)
  assert.equal(detailBatches.flat().length, 98)
  assert.equal(result.orders.length, 97)
  assert.ok(result.orders.every(order => order.status === 'COMPLETED'))
})

test('order update sync queries changed orders by update time', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const parsed = new URL(url)
    assert.equal(parsed.searchParams.get('time_range_field'), 'update_time')
    return response({ order_list: [{ order_sn: 'C', order_status: 'CANCELLED' }], more: false })
  })
  const today = wibDate()
  const result = await readOrders(config, shop, {
    from: today, to: today, timeRangeField: 'update_time'
  })
  assert.deepEqual(result.orders, [])
  assert.deepEqual(result.excluded, [{ orderSn: 'C', status: 'CANCELLED' }])
})

test('stock reads item and variant stock without any write endpoint', async t => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    paths.push(parsed.pathname)
    assert.equal(options.method, 'GET')
    if (parsed.pathname.endsWith('/get_item_list')) {
      assert.deepEqual(parsed.searchParams.getAll('item_status'), ['NORMAL', 'UNLIST', 'BANNED', 'REVIEWING'])
      return response({ item: [{ item_id: 1 }, { item_id: 2 }], has_next_page: true, next_offset: 12 })
    }
    if (parsed.pathname.endsWith('/get_item_base_info')) {
      return response({ item_list: [
        { item_id: 1, item_name: 'Simple', item_sku: 'S', has_model: false,
          stock_info_v2: { summary_info: { total_available_stock: 4 } } },
        { item_id: 2, item_name: 'Variant', item_sku: 'P', has_model: true }
      ] })
    }
    assert.ok(parsed.pathname.endsWith('/get_model_list'))
    return response({ model: [{ model_id: 3, model_sku: 'V', stock_info_v2: {
      summary_info: { total_available_stock: 7, total_reserved_stock: 1 }
    } }] })
  })
  const result = await readStock(config, shop)
  assert.equal(paths.length, 3)
  assert.deepEqual(result.rows.map(row => row.available), [4, 7])
  assert.equal(result.rows[1].modelSku, 'V')
  assert.equal(result.next, 12)
  assert.equal(result.incomplete, 0)
})

test('stock matrix uses Shopee variation options and combines the same SKU and name', () => {
  const item = { item_id: 1, item_name: 'Hoodie', item_sku: 'HD-1' }
  const tiers = [
    { name: 'Warna', option_list: [{ option: 'Hitam' }, { option: 'Putih' }] },
    { name: 'Ukuran', option_list: [{ option: 'M' }, { option: 'L' }] }
  ]
  const rows = [
    stockView(item, { model_id: 11, tier_index: [0, 0], stock_info_v2: { summary_info: { total_available_stock: 4 } } }, tiers),
    stockView(item, { model_id: 12, tier_index: [1, 0], stock_info_v2: { summary_info: { total_available_stock: 3 } } }, tiers),
    stockView(item, { model_id: 13, tier_index: [0, 1], stock_info_v2: { summary_info: { total_available_stock: 2 } } }, tiers)
  ]
  const matrix = stockMatrix(rows)
  assert.deepEqual(matrix.sizes, ['M', 'L'])
  assert.equal(matrix.products.length, 1)
  assert.equal(matrix.products[0].sizeQty.get('M').qty, 7)
  assert.equal(matrix.products[0].sizeQty.get('L').qty, 2)
  assert.equal(matrix.products[0].total, 9)
})

test('missing variant data is reported without inventing stock', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname
    if (path.endsWith('/get_item_list')) return response({ item: [{ item_id: 1 }], has_next_page: false })
    if (path.endsWith('/get_item_base_info')) return response({ item_list: [{ item_id: 1, has_model: true }] })
    return new Response(JSON.stringify({ error: 'error_rate_limit' }))
  })
  const result = await readStock(config, shop)
  assert.deepEqual(result.rows, [])
  assert.equal(result.incomplete, 1)
})
