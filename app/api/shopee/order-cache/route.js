import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeEnvironment } from '@/lib/shopee/client'
import { getShopeeAccessToken } from '@/lib/shopee/tokens'
import { readOrders } from '@/lib/shopee/read'
import { dateStartWib, isReadOriginAllowed, orderWindow, wibDate } from '@/lib/shopee/read-utils.mjs'
import { dateRangeDays } from '@/lib/shopee/order-cache-utils.mjs'
import { createAdminClient } from '@/utils/supabase/admin'
import { reviewerSessionValid, REVIEWER_COOKIE } from '@/lib/shopee/reviewer'

export const runtime = 'nodejs'
export const maxDuration = 60

const reply = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'no-store' }
})
const validShopId = value => typeof value === 'string' && /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value))
const validRange = (from, to) => dateStartWib(from) !== null &&
  dateStartWib(to) !== null && from <= to && to <= wibDate() &&
  (dateStartWib(to) - dateStartWib(from)) / 86400 <= 1095

async function allowed(request) {
  if (reviewerSessionValid(request.cookies.get(REVIEWER_COOKIE)?.value)) return true
  return Boolean(await shopeeAdmin())
}

async function connectedShop(db, environment, shopId) {
  const { data, error } = await db.from('shopee_connections').select('shop_id')
    .eq('environment', environment).eq('shop_id', shopId).maybeSingle()
  return !error && !!data
}

export async function GET(request) {
  if (!await allowed(request)) return reply({ status: 'unauthorized' }, 403)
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
  const { data, error } = await db.rpc('shopee_order_cache_snapshot', {
    p_environment: environment, p_shop_id: shopId, p_from: from, p_to: to
  })
  if (error || !data || !Array.isArray(data.days)) return reply({ status: 'cache_unavailable' }, 502)
  return reply({ status: 'ok', days: data.days, lastSyncedAt: data.lastSyncedAt })
}

export async function POST(request) {
  if (!await allowed(request)) return reply({ status: 'unauthorized' }, 403)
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
        .map(order => ({
          environment, shop_id: shopId, order_sn: order.orderSn,
          created_at: new Date(order.createdAt * 1000).toISOString(), status: order.status,
          quantity: Math.min(2147483647, order.items.reduce((sum, item) =>
            sum + (Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0), 0)),
          cached_at: now
        })),
      ...data.excluded.filter(order => order.orderSn && order.status).map(order => ({
        environment, shop_id: shopId, order_sn: order.orderSn,
        created_at: null, status: order.status, quantity: 0, cached_at: now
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
