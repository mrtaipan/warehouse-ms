import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeEnvironment } from '@/lib/shopee/client'
import { getShopeeAccessToken } from '@/lib/shopee/tokens'
import { readOrderDetails, readOrders } from '@/lib/shopee/read'
import { dateStartWib, isReadOriginAllowed, orderWindow, wibDate } from '@/lib/shopee/read-utils.mjs'
import { dateRangeDays } from '@/lib/shopee/order-cache-utils.mjs'
import { createAdminClient } from '@/utils/supabase/admin'

export const runtime = 'nodejs'
export const maxDuration = 60

const reply = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'no-store' }
})
const cacheError = error => error?.code === '57014'
  ? reply({ status: 'cache_timeout' }, 504)
  : reply({ status: 'cache_unavailable' }, 502)
const validShopId = value => typeof value === 'string' && /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value))
const validRange = (from, to) => dateStartWib(from) !== null &&
  dateStartWib(to) !== null && from <= to && to <= wibDate()

async function allowed() { return Boolean(await shopeeAdmin()) }

async function connectedShop(db, environment, shopId) {
  const { data, error } = await db.from('shopee_connections').select('shop_id')
    .eq('environment', environment).eq('shop_id', shopId).maybeSingle()
  return !error && !!data
}

function orderItems(order) {
  return order.items.map(item => ({
    itemId: item.itemId, name: item.name, itemSku: item.itemSku,
    modelSku: item.modelSku, modelName: item.modelName, size: item.size,
    originalPrice: item.originalPrice, discountedPrice: item.discountedPrice,
    quantity: Number.isFinite(item.quantity) && item.quantity > 0
      ? Math.min(2147483647, Math.floor(item.quantity)) : 0
  }))
}

function orderCacheRow(order, environment, shopId, now) {
  const items = orderItems(order)
  return {
    environment, shop_id: shopId, order_sn: order.orderSn,
    created_at: Number.isFinite(order.createdAt)
      ? new Date(order.createdAt * 1000).toISOString() : null,
    status: order.status,
    quantity: Math.min(2147483647, items.reduce((sum, item) => sum + item.quantity, 0)),
    items, cached_at: now
  }
}

function directoryProducts(products, metadata) {
  const names = new Map(metadata.map(row => [row.sku, row.directoryName]))
  return products.map(product => ({ ...product,
    name: String(names.get(product.sku) || product.name || 'Unnamed product').trim().toUpperCase()
  }))
}

export async function GET(request) {
  if (!await allowed()) return reply({ status: 'unauthorized' }, 403)
  let config
  try { config = shopeeConfig() } catch { return reply({ status: 'configuration_error' }, 503) }
  const params = new URL(request.url).searchParams
  const shopId = params.get('shopId') || ''
  const from = params.get('from') || ''
  const to = params.get('to') || ''
  if (!validShopId(shopId) || !validRange(from, to)) return reply({ status: 'invalid_period' }, 400)
  const db = createAdminClient()
  const environment = shopeeEnvironment(config)
  if (!await connectedShop(db, environment, shopId)) return reply({ status: 'shop_unavailable' }, 404)
  const args = { p_environment: environment, p_shop_id: shopId, p_from: from, p_to: to }
  if (params.get('mode') === 'orders') {
    const { data, error } = await db.rpc('shopee_order_cache_snapshot', args)
    if (error) return cacheError(error)
    return !Array.isArray(data?.days) ? reply({ status: 'cache_unavailable' }, 502)
      : reply({ status: 'ok', ...data })
  }
  if (params.get('mode') === 'product-trends') {
    const period = params.get('period')
    if (!['daily', 'monthly', 'annually'].includes(period)) return reply({ status: 'invalid_period' }, 400)
    const { data, error } = await db.rpc('shopee_top_product_trends', { ...args, p_period: period })
    if (error) return cacheError(error)
    if (!Array.isArray(data?.products) || !Array.isArray(data?.points)) {
      return reply({ status: 'cache_unavailable' }, 502)
    }
    const metadata = await db.rpc('shopee_product_directory_info', { p_products: data.products })
    if (metadata.error) return cacheError(metadata.error)
    return !Array.isArray(metadata.data)
      ? reply({ status: 'cache_unavailable' }, 502)
      : reply({ status: 'ok', ...data, products: directoryProducts(data.products, metadata.data) })
  }
  if (params.get('mode') === 'product-categories') {
    const { data, error } = await db.rpc('shopee_order_product_categories', args)
    if (error) return cacheError(error)
    return !Array.isArray(data)
      ? reply({ status: 'cache_unavailable' }, 502)
      : reply({ status: 'ok', categories: data })
  }
  const [snapshot, ranking] = await Promise.all([
    db.rpc('shopee_order_cache_snapshot', args),
    db.rpc('shopee_order_product_ranking', args)
  ])
  if (snapshot.error) return cacheError(snapshot.error)
  if (ranking.error) return cacheError(ranking.error)
  if (!Array.isArray(snapshot.data?.days) ||
    !Array.isArray(ranking.data?.products)) return reply({ status: 'cache_unavailable' }, 502)
  const products = ranking.data.allProducts || ranking.data.products
  const metadata = await db.rpc('shopee_product_directory_info', { p_products: products })
  if (metadata.error) return cacheError(metadata.error)
  if (!Array.isArray(metadata.data)) return reply({ status: 'cache_unavailable' }, 502)
  return reply({ status: 'ok', days: snapshot.data.days,
    lastSyncedAt: snapshot.data.lastSyncedAt, ...ranking.data,
    products: directoryProducts(ranking.data.products, metadata.data),
    allProducts: directoryProducts(products, metadata.data), categories: metadata.data })
}

export async function POST(request) {
  if (!await allowed()) return reply({ status: 'unauthorized' }, 403)
  let config
  try { config = shopeeConfig() } catch { return reply({ status: 'configuration_error' }, 503) }
  if (!isReadOriginAllowed(request.headers.get('origin'), config.redirectUrl, request.url, process.env.NODE_ENV)) {
    return reply({ status: 'unauthorized' }, 403)
  }
  const body = await request.json().catch(() => null)
  const shopId = String(body?.shopId || '')
  if (!validShopId(shopId)) return reply({ status: 'invalid_request' }, 400)
  const environment = shopeeEnvironment(config)
  const db = createAdminClient()
  if (!await connectedShop(db, environment, shopId)) return reply({ status: 'shop_unavailable' }, 404)

  if (body.action === 'enrich-items' || body.action === 'enrich-prices') {
    if (!validRange(body.from, body.to)) return reply({ status: 'invalid_period' }, 400)
    let missing, queryError
    if (body.action === 'enrich-prices') {
      const response = await db.rpc('shopee_order_missing_prices', {
        p_environment: environment, p_shop_id: shopId, p_from: body.from, p_to: body.to
      })
      missing = response.data
      queryError = response.error
    } else {
      const from = new Date(dateStartWib(body.from) * 1000).toISOString()
      const to = new Date((dateStartWib(body.to) + 86400) * 1000).toISOString()
      const response = await db.from('shopee_order_cache')
        .select('order_sn').eq('environment', environment).eq('shop_id', shopId)
        .is('items', null).neq('status', 'CANCELLED').neq('status', 'UNPAID')
        .gte('created_at', from).lt('created_at', to)
        .order('created_at', { ascending: true }).limit(50)
      missing = response.data
      queryError = response.error
    }
    if (queryError) return reply({ status: 'cache_unavailable' }, 502)
    if (!missing?.length) return reply({ status: 'ok', processed: 0, hasMore: false })
    try {
      const accessToken = await getShopeeAccessToken(shopId)
      const ids = missing.map(row => row.order_sn)
      const details = await readOrderDetails(config, { shopId, accessToken }, ids)
      const now = new Date().toISOString()
      const rows = details.map(order => ['CANCELLED', 'UNPAID'].includes(order.status)
        ? { environment, shop_id: shopId, order_sn: order.orderSn,
          created_at: null, status: order.status, quantity: 0, items: [], cached_at: now }
        : orderCacheRow(order, environment, shopId, now))
      if (rows.some(row => !row.created_at && !['CANCELLED', 'UNPAID'].includes(row.status))) {
        return reply({ status: 'incomplete_orders' }, 502)
      }
      const { error } = await db.from('shopee_order_cache').upsert(rows, {
        onConflict: 'environment,shop_id,order_sn'
      })
      return error ? reply({ status: 'cache_unavailable' }, 502)
        : reply({ status: 'ok', processed: rows.length, hasMore: missing.length === 50 })
    } catch (error) {
      if (error?.message === 'Shopee reauthorization required') return reply({ status: 'reauthorize' }, 409)
      return reply({ status: 'read_failed', ...(error?.shopeeCode ? { code: error.shopeeCode } : {}) }, 502)
    }
  }

  if (body.action === 'finish-update') {
    const asOf = body.asOf
    if (!Number.isSafeInteger(asOf) || asOf < 0 || asOf > Math.floor(Date.now() / 1000)) {
      return reply({ status: 'invalid_request' }, 400)
    }
    const { error } = await db.rpc('shopee_mark_orders_synced', {
      p_environment: environment, p_shop_id: shopId, p_as_of: new Date(asOf * 1000).toISOString()
    })
    return error ? reply({ status: 'cache_unavailable' }, 502) : reply({ status: 'ok' })
  }

  if (body.action !== 'page' || !validRange(body.from, body.to) ||
    dateStartWib(body.to) - dateStartWib(body.from) >= 15 * 86400 ||
    !['create_time', 'update_time'].includes(body.timeRangeField) ||
    !body.page || body.page.window !== 0 ||
    typeof body.page.cursor !== 'string' || body.page.cursor.length > 2048 ||
    (body.page.asOf !== undefined && (!Number.isSafeInteger(body.page.asOf) ||
      body.page.asOf < 0 || body.page.asOf > Math.floor(Date.now() / 1000))) ||
    !orderWindow(body.from, body.to, 0, (body.page.asOf ?? Math.floor(Date.now() / 1000)) * 1000)) {
    return reply({ status: 'invalid_request' }, 400)
  }
  try {
    const accessToken = await getShopeeAccessToken(shopId)
    const data = await readOrders(config, { shopId, accessToken }, body)
    if (data.incomplete || data.orders.some(order => !Number.isFinite(order.createdAt) || !order.status)) {
      return reply({ status: 'incomplete_orders' }, 502)
    }
    const now = new Date().toISOString()
    const rows = [
      ...data.orders.filter(order => Number.isFinite(order.createdAt) && order.status)
        .map(order => orderCacheRow(order, environment, shopId, now)),
      ...data.excluded.filter(order => order.orderSn && order.status).map(order => ({
        environment, shop_id: shopId, order_sn: order.orderSn,
        created_at: null, status: order.status, quantity: 0, items: [], cached_at: now
      }))
    ]
    if (rows.length) {
      const { error } = await db.from('shopee_order_cache').upsert(rows, {
        onConflict: 'environment,shop_id,order_sn'
      })
      if (error) return reply({ status: 'cache_unavailable' }, 502)
    }
    if (body.timeRangeField === 'create_time' && !data.next) {
      const coverage = dateRangeDays(body.from, body.to).map(day => ({
        environment, shop_id: shopId, day: day.date, completed_at: now
      }))
      const { error } = await db.from('shopee_order_cache_coverage').upsert(coverage, {
        onConflict: 'environment,shop_id,day'
      })
      if (error) return reply({ status: 'cache_unavailable' }, 502)
    }
    return reply({ status: 'ok', next: data.next, asOf: data.asOf })
  } catch (error) {
    if (error?.message === 'Shopee reauthorization required') return reply({ status: 'reauthorize' }, 409)
    return reply({ status: 'read_failed', ...(error?.shopeeCode ? { code: error.shopeeCode } : {}) }, 502)
  }
}
